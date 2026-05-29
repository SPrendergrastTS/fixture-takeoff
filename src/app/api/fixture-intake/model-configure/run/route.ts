import { z } from "zod";

import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  getLocalIntakeFixture,
  getLocalSpecFindResult,
  LocalIntakeError,
  setLocalModelConfigureResults,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import {
  flattenModelConfigureResults,
  runFixtureIntakeModelConfigure,
} from "@/lib/services/fixture-intake/model-configure.service";
import type { SpecFindResult } from "@/lib/services/spec-searcher/types";
import type { FixtureScheduleLeanSpecSearchProgress } from "@/schemas/fixtureSchedule";

const runModelConfigureRequestSchema = z.object({
  fixtureIds: z.array(z.string().trim().min(1)).min(1).max(50),
  fixtureSeeds: z.array(z.record(z.string(), z.unknown())).optional(),
  specFindResults: z.array(z.record(z.string(), z.unknown())).optional(),
});

type ProgressEvent = {
  type: "progress";
  step: string;
  status: "running";
  completedPhases: string[];
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress;
};

type CompleteEvent = {
  type: "complete";
  search: unknown;
  results: unknown[];
};

type ErrorEvent = {
  type: "error";
  message: string;
};

type StreamEvent = ProgressEvent | CompleteEvent | ErrorEvent;

async function fetchRemoteFixtureSeed(fixtureId: string): Promise<FixtureSeed> {
  const response = await fetchFixtureIntake(`/fixtures/${encodeURIComponent(fixtureId)}`);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Fixture ${fixtureId} could not be loaded (${response.status}): ${text.slice(0, 200)}`
    );
  }
  return (await response.json()) as FixtureSeed;
}

function buildInitialProgress(seeds: FixtureSeed[]): FixtureScheduleLeanSpecSearchProgress {
  const tags = seeds.map((seed) => seed.tag?.trim() || seed.fixtureId);
  return {
    tags,
    total: tags.length,
    fixturePhases: Object.fromEntries(tags.map((tag) => [tag, "pending" as const])),
    fixtureDetails: {},
  };
}

async function resolveSpecFindResult(
  fixtureId: string,
  local: boolean,
  fromBody?: Array<Record<string, unknown>>
): Promise<SpecFindResult> {
  const fromClient = fromBody?.find((item) => String(item.fixtureId ?? "") === fixtureId);
  if (fromClient) return fromClient as SpecFindResult;
  if (local) {
    const stored = await getLocalSpecFindResult(fixtureId);
    if (stored) return stored;
  }
  throw new LocalIntakeError(
    `Fixture ${fixtureId} has no spec-find result. Run Find spec sheets first.`,
    409
  );
}

export async function POST(req: Request) {
  const parsed = runModelConfigureRequestSchema.safeParse(await req.json());
  if (!parsed.success) {
    return Response.json(
      { error: "fixtureIds must be a non-empty array of fixture ids." },
      { status: 400 }
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: StreamEvent) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      void (async () => {
        try {
          const local = !isRemoteFixtureIntakeConfigured();
          const resolvedItems = await Promise.all(
            parsed.data.fixtureIds.map(async (fixtureId) => {
              const fromBody = parsed.data.fixtureSeeds?.find(
                (seed) => String(seed.fixtureId ?? "") === fixtureId
              );
              const seed = local
                ? ((fromBody as FixtureSeed | undefined) ?? (await getLocalIntakeFixture(fixtureId)))
                : ((fromBody as FixtureSeed | undefined) ??
                  (await fetchRemoteFixtureSeed(fixtureId)));
              const specFind = await resolveSpecFindResult(
                fixtureId,
                local,
                parsed.data.specFindResults
              );
              return { seed, specFind };
            })
          );

          let leanSpecSearch = buildInitialProgress(resolvedItems.map((item) => item.seed));
          send({
            type: "progress",
            step: "model-configure:parse",
            status: "running",
            completedPhases: ["intake", "spec-find"],
            leanSpecSearch,
          });

          const search = await runFixtureIntakeModelConfigure(resolvedItems, {
            onProgress: async (event) => {
              const tag = event.tag?.trim() || event.fixtureId;
              const fixturePhase =
                event.phase === "parsing"
                  ? "searching"
                  : event.phase === "validating"
                    ? "validating"
                    : event.phase === "error"
                      ? "error"
                      : "done";
              leanSpecSearch = {
                ...leanSpecSearch,
                activeTag: tag,
                fixturePhases: {
                  ...leanSpecSearch.fixturePhases,
                  [tag]: fixturePhase,
                },
                fixtureDetails: {
                  ...leanSpecSearch.fixtureDetails,
                  ...(event.detail ? { [tag]: event.detail } : {}),
                },
              };
              send({
                type: "progress",
                step: `model-configure:resolve:${tag}`,
                status: "running",
                completedPhases: ["intake", "spec-find"],
                leanSpecSearch,
              });
            },
          });

          const results = flattenModelConfigureResults(search);
          if (local) {
            await setLocalModelConfigureResults(results);
          }

          const doneTags = leanSpecSearch.tags.map((tag) => {
            const phase = leanSpecSearch.fixturePhases[tag];
            if (phase === "done" || phase === "error") return [tag, phase] as const;
            return [tag, "done" as const];
          });
          leanSpecSearch = {
            ...leanSpecSearch,
            activeTag: undefined,
            fixturePhases: Object.fromEntries(doneTags),
          };

          send({
            type: "progress",
            step: "done:ready",
            status: "running",
            completedPhases: ["intake", "spec-find", "model-configure"],
            leanSpecSearch,
          });

          send({
            type: "complete",
            search,
            results,
          });
          controller.close();
        } catch (error) {
          if (error instanceof LocalIntakeError) {
            send({ type: "error", message: error.message });
          } else {
            const message =
              error instanceof Error ? error.message : "Model configure failed.";
            send({ type: "error", message });
          }
          controller.close();
        }
      })();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
