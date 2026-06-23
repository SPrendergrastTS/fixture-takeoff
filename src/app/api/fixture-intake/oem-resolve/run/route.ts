import { z } from "zod";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  getLocalFixtureFileBytes,
  getLocalIntakeDocumentIdForFixture,
  getLocalIntakeFixture,
  getLocalModelConfigureResult,
  getLocalSpecFindResult,
  LocalIntakeError,
  saveLocalSpecSheetForSpecFindResult,
  setLocalModelConfigureResults,
  setLocalSpecFindResults,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import { isReusableOemResolution } from "@/lib/fixture-intake/oem-result-cache";
import { normalizeFixtureSeedFromEvidence } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { runFixtureIntakeOemResolution } from "@/lib/services/fixture-intake/oem-resolution.service";
import { buildLocalProjectContextLines } from "@/lib/services/fixture-intake-local/project-context.service";
import type {
  ConfiguratorMirror,
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";
import type { FixtureScheduleLeanSpecSearchProgress } from "@/schemas/fixtureSchedule";

const runOemResolveRequestSchema = z.object({
  fixtureIds: z.array(z.string().trim().min(1)).min(1).max(50),
  fixtureSeeds: z.array(z.record(z.string(), z.unknown())).optional(),
  force: z.boolean().optional(),
});

type ProgressEvent = {
  type: "progress";
  step: string;
  status: "running";
  completedPhases: string[];
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress;
  result?: SpecFindResult;
  resolved?: ResolvedFixture;
  configuratorMirror?: ConfiguratorMirror;
};

type CompleteEvent = {
  type: "complete";
  search: unknown;
  results: unknown[];
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  configuratorMirrors: ConfiguratorMirror[];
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
    throw new DOMException("OEM resolution request was stopped.", "AbortError");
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

function withSpecDownloadFailure(result: SpecFindResult, error: unknown): SpecFindResult {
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

function phaseForModelConfigureResult(
  phase: "pending" | "parsing" | "validating" | "done" | "error"
): ProgressEvent["leanSpecSearch"]["fixturePhases"][string] {
  if (phase === "parsing") return "searching";
  if (phase === "validating") return "validating";
  if (phase === "error") return "error";
  return "done";
}

function detailForSpecFindResult(detail: string | undefined, result?: SpecFindResult): string | undefined {
  return result?.failureReason ?? detail;
}

type ReusableOemResolution = {
  seed: FixtureSeed;
  specFind: SpecFindResult;
  modelConfigure: ResolvedFixture;
};

async function getReusableLocalOemResolution(
  seed: FixtureSeed
): Promise<ReusableOemResolution | null> {
  const [specFind, modelConfigure] = await Promise.all([
    getLocalSpecFindResult(seed.fixtureId),
    getLocalModelConfigureResult(seed.fixtureId),
  ]);
  if (!isReusableOemResolution({ fixture: seed, specFind, modelConfigure })) {
    return null;
  }
  return {
    seed,
    specFind: specFind!,
    modelConfigure: modelConfigure!,
  };
}

function cachedFixtureTag(seed: FixtureSeed): string {
  return seed.tag?.trim() || seed.fixtureId;
}

export async function POST(req: Request) {
  const parsed = runOemResolveRequestSchema.safeParse(await req.json());
  if (!parsed.success) {
    return Response.json(
      { error: "fixtureIds must be a non-empty array of fixture ids." },
      { status: 400 }
    );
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
          const cached = !parsed.data.force
            ? (
                await Promise.all(
                  seeds.map((seed) => getReusableLocalOemResolution(seed))
                )
              ).filter((item): item is ReusableOemResolution => item != null)
            : [];
          const cachedFixtureIds = new Set(cached.map((item) => item.seed.fixtureId));
          const seedsToResolve = seeds.filter((seed) => !cachedFixtureIds.has(seed.fixtureId));

          let projectContextLines: string[] = [];
          if (seedsToResolve[0]?.fixtureId) {
            const documentId = await getLocalIntakeDocumentIdForFixture(seedsToResolve[0].fixtureId);
            projectContextLines = documentId
              ? await buildLocalProjectContextLines(documentId).catch(() => [])
              : [];
          }

          send({
            type: "progress",
            step: "spec-find:plan",
            status: "running",
            completedPhases: ["intake"],
            leanSpecSearch,
          });

          for (const item of cached) {
            const tag = cachedFixtureTag(item.seed);
            leanSpecSearch = {
              ...leanSpecSearch,
              activeTag: tag,
              fixturePhases: {
                ...leanSpecSearch.fixturePhases,
                [tag]: "done",
              },
              fixtureDetails: {
                ...leanSpecSearch.fixtureDetails,
                [tag]: "Reused cached OEM resolution.",
              },
            };
            send({
              type: "progress",
              step: `oem-resolve:cached:${tag}`,
              status: "running",
              completedPhases: ["intake", "spec-find", "model-configure"],
              leanSpecSearch,
              result: item.specFind,
              resolved: item.modelConfigure,
              configuratorMirror: item.modelConfigure.configuratorMirror,
            });
          }

          throwIfRequestAborted(req.signal);
          if (seedsToResolve.length > 0) {
            await ensureOpenAiApiKeyAvailable();
          }

          const resolution =
            seedsToResolve.length > 0
              ? await runFixtureIntakeOemResolution(seedsToResolve, {
                  projectContextLines,
                  loadFileBytes: async (fixtureId, fileId) => {
                    try {
                      return (await getLocalFixtureFileBytes(fixtureId, fileId)).bytes;
                    } catch {
                      return null;
                    }
                  },
                  prepareSpecFindResult: saveLocalSpecSheetSafely,
                  deepSearch: parsed.data.force ?? false,
                  onProgress: async (progress) => {
                    throwIfRequestAborted(req.signal);
                    const event = progress.event;
                    const tag = event.tag?.trim() || event.fixtureId;
                    let detail: string | undefined;
                    let phase: ProgressEvent["leanSpecSearch"]["fixturePhases"][string];
                    let result: SpecFindResult | undefined;
                    let resolved: ResolvedFixture | undefined;

                    if (progress.stage === "spec-find") {
                      result = progress.event.result;
                      detail = detailForSpecFindResult(progress.event.detail, result);
                      phase = phaseForSpecFindResult(progress.event.phase, result);
                      if (result) {
                        await setLocalSpecFindResults([result]);
                      }
                    } else {
                      resolved = progress.event.resolved;
                      detail = progress.event.detail;
                      phase = phaseForModelConfigureResult(progress.event.phase);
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
                      step:
                        progress.stage === "spec-find"
                          ? `spec-find:resolve:${tag}`
                          : `model-configure:resolve:${tag}`,
                      status: "running",
                      completedPhases:
                        progress.stage === "spec-find"
                          ? ["intake"]
                          : ["intake", "spec-find"],
                      leanSpecSearch,
                      ...(result ? { result } : {}),
                      ...(resolved
                        ? {
                            resolved,
                            configuratorMirror: resolved.configuratorMirror,
                          }
                        : {}),
                    });
                  },
                })
              : null;

          throwIfRequestAborted(req.signal);
          const specFindResults = [
            ...cached.map((item) => item.specFind),
            ...(resolution?.specFindResults ?? []),
          ];
          const modelConfigureResults = [
            ...cached.map((item) => item.modelConfigure),
            ...(resolution?.modelConfigureResults ?? []),
          ];
          const configuratorMirrors = modelConfigureResults
            .map((result) => result.configuratorMirror)
            .filter((mirror): mirror is ConfiguratorMirror => mirror != null);

          if (resolution?.specFindResults.length) {
            await setLocalSpecFindResults(resolution.specFindResults);
          }
          if (resolution?.modelConfigureResults.length) {
            await setLocalModelConfigureResults(resolution.modelConfigureResults);
          }

          const specIssues = new Map(
            specFindResults
              .filter((result) => result.failureReason || result.status === "not_found")
              .map((result) => [result.tag?.trim() || result.fixtureId, result.failureReason])
          );
          leanSpecSearch = {
            ...leanSpecSearch,
            activeTag: undefined,
            fixturePhases: Object.fromEntries(
              leanSpecSearch.tags.map((tag) => [
                tag,
                specIssues.has(tag) ? "error" : "done",
              ])
            ),
            fixtureDetails: {
              ...leanSpecSearch.fixtureDetails,
              ...Object.fromEntries(
                [...specIssues.entries()]
                  .filter((entry): entry is [string, string] => Boolean(entry[1]))
                  .map(([tag, reason]) => [tag, reason])
              ),
            },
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
            search: resolution ?? {
              specFindResults,
              modelConfigureResults,
              configuratorMirrors,
              reusedCachedResults: cached.length,
            },
            results: modelConfigureResults,
            specFindResults,
            modelConfigureResults,
            configuratorMirrors,
          });
        } catch (error) {
          if (isAbortError(error) || req.signal.aborted) return;
          if (error instanceof LocalIntakeError) {
            send({ type: "error", message: error.message });
          } else {
            const message = error instanceof Error ? error.message : "OEM resolution failed.";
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
