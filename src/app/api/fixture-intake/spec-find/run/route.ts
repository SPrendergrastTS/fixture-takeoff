import { z } from "zod";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  getLocalIntakeFixture,
  getLocalIntakeDocumentIdForFixture,
  getLocalFixtureFileBytes,
  LocalIntakeError,
  saveLocalSpecSheetForSpecFindResult,
  setLocalSpecFindResults,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import type { SpecFindResult } from "@/lib/services/spec-searcher/types";
import {
  flattenSpecFindResults,
  runFixtureIntakeSpecFind,
} from "@/lib/services/fixture-intake/spec-find.service";
import { normalizeFixtureSeedFromEvidence } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { buildLocalProjectContextLines } from "@/lib/services/fixture-intake-local/project-context.service";
import type { FixtureScheduleLeanSpecSearchProgress } from "@/schemas/fixtureSchedule";

const runSpecFindRequestSchema = z.object({
  fixtureIds: z.array(z.string().trim().min(1)).min(1).max(50),
  fixtureSeeds: z.array(z.record(z.string(), z.unknown())).optional(),
  deepSearch: z.boolean().optional(),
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

function isAbortError(error: unknown) {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function throwIfRequestAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw new DOMException("Spec find request was stopped.", "AbortError");
  }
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "Unknown error.");
}

function specDownloadFailureReason(result: SpecFindResult, error: unknown): string {
  const tag = result.tag?.trim() || result.fixtureId;
  const url = result.specSheetUrl?.trim();
  const reason = errorMessage(error).trim() || "The URL did not return a valid PDF.";
  return [
    `Found a candidate spec sheet for ${tag}, but it could not be downloaded and saved.`,
    reason,
    url ? `URL: ${url}` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

function withSpecDownloadFailure(
  result: SpecFindResult,
  error: unknown
): SpecFindResult {
  const reason = specDownloadFailureReason(result, error);
  return {
    ...result,
    status: result.status === "found" ? "needs_review" : result.status,
    savedSpecSheetFileId: undefined,
    savedSpecSheetFilename: undefined,
    savedSpecSheetOriginalUrl: undefined,
    savedSpecSheetUrl: undefined,
    failureReason: reason,
    confidence: {
      score: Math.min(result.confidence.score, 0.49),
      label: "needs_review",
      factors: [...result.confidence.factors, reason],
    },
    searchAttempts: [
      ...result.searchAttempts,
      {
        query: result.specSheetUrl?.trim() || "Save spec sheet PDF",
        source: "local-spec-sheet-save",
        results: [],
        timestamp: new Date().toISOString(),
        success: false,
        notes: reason,
      },
    ],
  };
}

async function saveLocalSpecSheetSafely(result: SpecFindResult): Promise<SpecFindResult> {
  try {
    return await saveLocalSpecSheetForSpecFindResult(result);
  } catch (error) {
    return withSpecDownloadFailure(result, error);
  }
}

function phaseForSpecFindResult(
  phase: ProgressEvent["leanSpecSearch"]["fixturePhases"][string],
  result?: SpecFindResult
): ProgressEvent["leanSpecSearch"]["fixturePhases"][string] {
  if (!result) return phase;
  if (result.failureReason || result.status === "not_found") return "error";
  if (result.status === "needs_review") return "validating";
  return phase;
}

function detailForSpecFindResult(detail: string | undefined, result?: SpecFindResult): string | undefined {
  return result?.failureReason ?? detail;
}

export async function POST(req: Request) {
  const parsed = runSpecFindRequestSchema.safeParse(await req.json());
  if (!parsed.success) {
    return Response.json(
      { error: "fixtureIds must be a non-empty array of fixture ids." },
      { status: 400 }
    );
  }

  if (parsed.data.deepSearch) {
    await ensureOpenAiApiKeyAvailable();
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let stopped = false;
      let closed = false;
      const markStopped = () => {
        stopped = true;
      };
      const send = (event: StreamEvent) => {
        if (stopped || req.signal.aborted) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      const close = () => {
        if (closed) return;
        stopped = true;
        closed = true;
        try {
          controller.close();
        } catch {
          // The client may have already cancelled the stream.
        }
      };

      req.signal.addEventListener("abort", markStopped, { once: true });

      void (async () => {
        try {
          throwIfRequestAborted(req.signal);
          const seeds = await Promise.all(
            parsed.data.fixtureIds.map(async (fixtureId) => {
              const fromBody = parsed.data.fixtureSeeds?.find(
                (seed) => String(seed.fixtureId ?? "") === fixtureId
              );
              if (fromBody) return normalizeFixtureSeedFromEvidence(fromBody as FixtureSeed);
              return getLocalIntakeFixture(fixtureId);
            })
          );

          throwIfRequestAborted(req.signal);
          let leanSpecSearch = buildInitialProgress(seeds);

          let projectContextLines: string[] = [];
          if (seeds[0]?.fixtureId) {
            const documentId = await getLocalIntakeDocumentIdForFixture(seeds[0].fixtureId);
            projectContextLines = documentId
              ? await buildLocalProjectContextLines(documentId).catch(() => [])
              : [];
          }

          throwIfRequestAborted(req.signal);
          send({
            type: "progress",
            step: "spec-find:plan",
            status: "running",
            completedPhases: ["intake"],
            leanSpecSearch,
          });

          const search = await runFixtureIntakeSpecFind(seeds, {
            projectContextLines,
            deepSearch: parsed.data.deepSearch ?? false,
            loadFileBytes: async (fixtureId, fileId) => {
              try {
                return (await getLocalFixtureFileBytes(fixtureId, fileId)).bytes;
              } catch {
                return null;
              }
            },
            onProgress: async (event) => {
              throwIfRequestAborted(req.signal);
              const tag = event.tag?.trim() || event.fixtureId;
              let result = event.result;
              let phase = event.phase;
              let detail = event.detail;
              if (result) {
                throwIfRequestAborted(req.signal);
                result = await saveLocalSpecSheetSafely(result);
                throwIfRequestAborted(req.signal);
                await setLocalSpecFindResults([result]);
                phase = phaseForSpecFindResult(phase, result);
                detail = detailForSpecFindResult(detail, result);
              }
              leanSpecSearch = {
                ...leanSpecSearch,
                activeTag: tag,
                fixturePhases: {
                  ...leanSpecSearch.fixturePhases,
                  [tag]: phase,
                },
                fixtureDetails: {
                  ...leanSpecSearch.fixtureDetails,
                  ...(detail ? { [tag]: detail } : {}),
                },
              };
              send({
                type: "progress",
                step: `spec-find:resolve:${tag}`,
                status: "running",
                completedPhases: ["intake"],
                leanSpecSearch,
                ...(result ? { result } : {}),
              });
            },
          });

          throwIfRequestAborted(req.signal);
          const results = await Promise.all(
            flattenSpecFindResults(search).map((result) =>
              saveLocalSpecSheetSafely(result)
            )
          );
          await setLocalSpecFindResults(results);

          throwIfRequestAborted(req.signal);
          const resultsByTag = new Map(
            results.map((result) => [result.tag?.trim() || result.fixtureId, result])
          );
          const doneTags = leanSpecSearch.tags.map((tag) => {
            const phase = leanSpecSearch.fixturePhases[tag];
            if (phase === "done" || phase === "error") return [tag, phase] as const;
            const result = resultsByTag.get(tag);
            if (result?.failureReason || result?.status === "not_found") {
              return [tag, "error" as const];
            }
            return [tag, "done" as const];
          });
          leanSpecSearch = {
            ...leanSpecSearch,
            activeTag: undefined,
            fixturePhases: Object.fromEntries(doneTags),
            fixtureDetails: {
              ...leanSpecSearch.fixtureDetails,
              ...Object.fromEntries(
                results
                  .filter((result) => result.failureReason)
                  .map((result) => [
                    result.tag?.trim() || result.fixtureId,
                    result.failureReason!,
                  ])
              ),
            },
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
        } catch (error) {
          if (isAbortError(error) || req.signal.aborted) return;
          if (error instanceof LocalIntakeError) {
            send({ type: "error", message: error.message });
          } else {
            const message = error instanceof Error ? error.message : "Spec find failed.";
            send({ type: "error", message });
          }
        } finally {
          req.signal.removeEventListener("abort", markStopped);
          close();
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
