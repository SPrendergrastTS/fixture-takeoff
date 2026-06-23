import { z } from "zod";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { pdfExtractedValuesForOrderCode } from "@/lib/fixture-intake/order-code-extracted-values";
import { productFamilyFallbacksForSeed } from "@/lib/fixture-intake/product-family-fallbacks";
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
import { normalizeFixtureSeedFromEvidence } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { syncResolvedFixtureWithConfiguratorMirror } from "@/lib/services/spec-searcher/order-code-builder";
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

function isAbortError(error: unknown) {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function throwIfRequestAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw new DOMException("Model configure request was stopped.", "AbortError");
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

async function resolveSpecFindResult(
  fixtureId: string,
  fromBody?: Array<Record<string, unknown>>
): Promise<SpecFindResult> {
  const fromClient = fromBody?.find((item) => String(item.fixtureId ?? "") === fixtureId);
  if (fromClient) return fromClient as SpecFindResult;
  const stored = await getLocalSpecFindResult(fixtureId);
  if (stored) return stored;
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

  await ensureOpenAiApiKeyAvailable();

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
          const resolvedItems = await Promise.all(
            parsed.data.fixtureIds.map(async (fixtureId) => {
              const fromBody = parsed.data.fixtureSeeds?.find(
                (seed) => String(seed.fixtureId ?? "") === fixtureId
              );
              const seed = fromBody
                ? normalizeFixtureSeedFromEvidence(fromBody as FixtureSeed)
                : await getLocalIntakeFixture(fixtureId);
              const specFind = await resolveSpecFindResult(
                fixtureId,
                parsed.data.specFindResults
              );
              return { seed, specFind };
            })
          );

          throwIfRequestAborted(req.signal);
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
              throwIfRequestAborted(req.signal);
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

          throwIfRequestAborted(req.signal);
          const sourceTextByFixtureId = new Map(
            resolvedItems.map(({ seed, specFind }) => [
              seed.fixtureId,
              specFind.fetchedSource?.pdfText ?? specFind.fetchedSource?.text ?? null,
            ])
          );
          const extractedValuesByFixtureId = new Map(
            resolvedItems.map(({ seed }) => [
              seed.fixtureId,
              pdfExtractedValuesForOrderCode(seed),
            ])
          );
          const productFamilyFallbacksByFixtureId = new Map(
            resolvedItems.map(({ seed }) => [
              seed.fixtureId,
              productFamilyFallbacksForSeed(seed),
            ])
          );
          const results = flattenModelConfigureResults(search).map((result) =>
            syncResolvedFixtureWithConfiguratorMirror(result, {
              extractedValues: extractedValuesByFixtureId.get(result.fixtureId),
              productFamilyFallbacks: productFamilyFallbacksByFixtureId.get(result.fixtureId),
              sourceText: sourceTextByFixtureId.get(result.fixtureId),
            })
          );
          await setLocalModelConfigureResults(results);

          throwIfRequestAborted(req.signal);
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
        } catch (error) {
          if (isAbortError(error) || req.signal.aborted) return;
          if (error instanceof LocalIntakeError) {
            send({ type: "error", message: error.message });
          } else {
            const message =
                error instanceof Error ? error.message : "Model configure failed.";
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
