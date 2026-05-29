import { z } from "zod";

import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  getLocalIntakeFixture,
  getLocalIntakeDocumentBytesForFixture,
  getLocalFixtureFileBytes,
  LocalIntakeError,
  setLocalSpecFindResults,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import type { SpecFindResult } from "@/lib/services/spec-searcher/types";
import {
  flattenSpecFindResults,
  runFixtureIntakeSpecFind,
} from "@/lib/services/fixture-intake/spec-find.service";
import type { FixtureScheduleLeanSpecSearchProgress } from "@/schemas/fixtureSchedule";

const runSpecFindRequestSchema = z.object({
  fixtureIds: z.array(z.string().trim().min(1)).min(1).max(50),
  fixtureSeeds: z.array(z.record(z.string(), z.unknown())).optional(),
});

type ProgressEvent = {
  type: "progress";
  step: string;
  status: "running";
  completedPhases: string[];
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress;
  result?: SpecFindResult;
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

export async function POST(req: Request) {
  const parsed = runSpecFindRequestSchema.safeParse(await req.json());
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
          const seeds = local
            ? await Promise.all(
                parsed.data.fixtureIds.map(async (fixtureId) => {
                  const fromBody = parsed.data.fixtureSeeds?.find(
                    (seed) => String(seed.fixtureId ?? "") === fixtureId
                  );
                  if (fromBody) return fromBody as FixtureSeed;
                  return getLocalIntakeFixture(fixtureId);
                })
              )
            : await Promise.all(
                parsed.data.fixtureIds.map((fixtureId) => fetchRemoteFixtureSeed(fixtureId))
              );

          let leanSpecSearch = buildInitialProgress(seeds);

          let pdfBytes: Uint8Array | undefined;
          if (local && seeds[0]?.fixtureId) {
            const bytes = await getLocalIntakeDocumentBytesForFixture(seeds[0].fixtureId);
            if (bytes) pdfBytes = new Uint8Array(bytes);
          }

          send({
            type: "progress",
            step: "spec-find:plan",
            status: "running",
            completedPhases: ["intake"],
            leanSpecSearch,
          });

          const search = await runFixtureIntakeSpecFind(seeds, {
            pdfBytes,
            loadFileBytes: local
              ? async (fixtureId, fileId) => {
                  try {
                    return (await getLocalFixtureFileBytes(fixtureId, fileId)).bytes;
                  } catch {
                    return null;
                  }
                }
              : undefined,
            onProgress: async (event) => {
              const tag = event.tag?.trim() || event.fixtureId;
              leanSpecSearch = {
                ...leanSpecSearch,
                activeTag: tag,
                fixturePhases: {
                  ...leanSpecSearch.fixturePhases,
                  [tag]: event.phase,
                },
                fixtureDetails: {
                  ...leanSpecSearch.fixtureDetails,
                  ...(event.detail ? { [tag]: event.detail } : {}),
                },
              };
              send({
                type: "progress",
                step: `spec-find:resolve:${tag}`,
                status: "running",
                completedPhases: ["intake"],
                leanSpecSearch,
                ...(event.result ? { result: event.result } : {}),
              });
              if (local && event.result) {
                await setLocalSpecFindResults([event.result]);
              }
            },
          });

          const results = flattenSpecFindResults(search);
          if (local) {
            await setLocalSpecFindResults(results);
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
            completedPhases: ["intake", "spec-find"],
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
            const message = error instanceof Error ? error.message : "Spec find failed.";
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
