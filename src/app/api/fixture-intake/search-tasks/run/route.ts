import { z } from "zod";

import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  createLocalIntakeSearchTasks,
  getLocalIntakeFixture,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import {
  flattenResolvedFixtures,
  runFixtureIntakeSpecSearch,
} from "@/lib/services/fixture-intake/spec-search.service";
import type { FixtureScheduleLeanSpecSearchProgress } from "@/schemas/fixtureSchedule";

const runSearchRequestSchema = z.object({
  fixtureIds: z.array(z.string().trim().min(1)).min(1).max(50),
  /** Client-side seeds — used when the in-memory fixture index is stale (e.g. dev reload). */
  fixtureSeeds: z.array(z.record(z.string(), z.unknown())).optional(),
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
  tasks: unknown[];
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

async function createRemoteSearchTasks(fixtureIds: string[]) {
  const taskResponse = await fetchFixtureIntake("/search-tasks/create-from-fixtures", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fixtureIds }),
  });

  if (!taskResponse.ok) {
    const text = await taskResponse.text();
    throw new Error(`Could not create search tasks: ${text.slice(0, 300)}`);
  }

  return (await taskResponse.json()) as unknown[];
}

function buildInitialSpecSearchProgress(seeds: FixtureSeed[]): FixtureScheduleLeanSpecSearchProgress {
  const tags = seeds.map((seed) => seed.tag?.trim() || seed.fixtureId);
  return {
    tags,
    total: tags.length,
    fixturePhases: Object.fromEntries(tags.map((tag) => [tag, "pending" as const])),
    fixtureDetails: {},
  };
}

export async function POST(req: Request) {
  const parsed = runSearchRequestSchema.safeParse(await req.json());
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

          let leanSpecSearch = buildInitialSpecSearchProgress(seeds);
          send({
            type: "progress",
            step: "spec-search:plan",
            status: "running",
            completedPhases: ["intake"],
            leanSpecSearch,
          });

          const searchPromise = runFixtureIntakeSpecSearch(seeds, {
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
                step: `spec-search:resolve:${tag}`,
                status: "running",
                completedPhases: ["intake"],
                leanSpecSearch,
              });
            },
          });

          const tasksPromise = local
            ? createLocalIntakeSearchTasks(parsed.data.fixtureIds)
            : createRemoteSearchTasks(parsed.data.fixtureIds);

          const [search, tasks] = await Promise.all([searchPromise, tasksPromise]);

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
            completedPhases: ["intake", "spec-search"],
            leanSpecSearch,
          });

          send({
            type: "complete",
            tasks,
            search,
            results: flattenResolvedFixtures(search),
          });
          controller.close();
        } catch (error) {
          if (error instanceof LocalIntakeError) {
            send({ type: "error", message: error.message });
          } else {
            const message = error instanceof Error ? error.message : "Spec search failed.";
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
