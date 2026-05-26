/**
 * Lean fixture pipeline — Document Intake Agent → Spec Searcher Agent.
 *
 * Replaces the legacy Discover→…→Enrich orchestrator when lean mode is on.
 * Preserves extraction run status / step / traceJson / previewJson for the UI.
 */

import { readFile } from "node:fs/promises";

import { getDrawingUploadById } from "@/lib/repos/drawing-upload.repo";
import {
  getFixtureScheduleExtractionRunById,
  markFixtureScheduleExtractionRunRunning,
  updateFixtureScheduleExtractionRun,
} from "@/lib/repos/fixture-schedule-extraction-run.repo";
import { findStoredFileById } from "@/lib/repos/stored-file.repo";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import {
  fixtureSchedulePipelineTraceV1Schema,
  LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING,
  type FixtureScheduleLeanSpecSearchProgress,
  type FixtureScheduleLineDraft,
  type FixtureSchedulePipelineStepReport,
  type FixtureSchedulePreviewV1,
} from "@/schemas/fixtureSchedule";
import { LEAN_FIXTURE_PIPELINE_ACTIVE_WARNING } from "@/lib/services/fixturePipelineMode.service";
import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import type {
  FixtureCandidate,
  FixtureHandoffPackage,
  TechnicalAttributes,
} from "@/lib/services/fixture-intake/types";
import {
  assertExtractionNotCancelled,
  ExtractionCancelledError,
  isExtractionRunCancelled,
} from "@/lib/services/fixtureScheduleExtractionCancel.service";
import { runSpecSearcher } from "@/lib/services/spec-searcher/searcher-agent";
import { createDeterministicWebSearchProvider } from "@/lib/services/spec-searcher/deterministic-web-search-provider";
import type {
  ResolvedFixture,
  ResolvedFixtureStatus,
  SpecSearchBatchResult,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";
import { absolutePathForStoredFile } from "@/lib/services/stored-file.service";
import { toPdfUint8Array } from "@/lib/services/fixtureSchedulePdf.service";

function report(
  step: string,
  started: number,
  ok: boolean,
  errorMessage?: string,
  detail?: Record<string, unknown>
): FixtureSchedulePipelineStepReport {
  return {
    step,
    durationMs: Date.now() - started,
    ok,
    errorMessage,
    at: new Date().toISOString(),
    detail,
  };
}

function formatRunError(e: unknown): string {
  if (e instanceof Error && e.message.trim()) return e.message;
  if (typeof e === "string" && e.trim()) return e;
  try {
    return JSON.stringify(e);
  } catch {
    return "Lean fixture pipeline failed.";
  }
}

function candidateTag(candidate: FixtureCandidate, index: number): string {
  const tag = candidate.tag?.trim();
  if (tag) return tag;
  return `ROW-${index + 1}`;
}

function applyTechnicalAttributes(
  line: FixtureScheduleLineDraft,
  attrs: TechnicalAttributes
): FixtureScheduleLineDraft {
  return {
    ...line,
    wattage: line.wattage ?? attrs.wattage ?? null,
    lumens: line.lumens ?? attrs.lumens ?? null,
    voltage: line.voltage ?? attrs.voltage ?? null,
    driver: line.driver ?? attrs.driver ?? null,
    dimming: line.dimming ?? attrs.dimming ?? null,
    colorTemp: line.colorTemp ?? attrs.colorTemp ?? null,
    mounting: line.mounting ?? attrs.mounting ?? null,
  };
}

function enrichmentStatusFromResolved(
  status: ResolvedFixtureStatus
): FixtureManufacturerEnrichment["status"] {
  switch (status) {
    case "resolved":
      return "verified";
    case "resolved_partial":
      return "incomplete";
    case "not_found":
      return "not_found";
    default:
      return "low_confidence";
  }
}

function applyResolvedAttributes(
  line: FixtureScheduleLineDraft,
  resolved?: ResolvedFixture
): FixtureScheduleLineDraft {
  if (!resolved) return line;
  const attrs = resolved.resolvedAttributes ?? {};
  return {
    ...line,
    productName: line.productName ?? resolved.productFamily ?? null,
    catalogNumber:
      line.catalogNumber ??
      (resolved.finalModelNumber && resolved.finalModelNumber !== line.model
        ? resolved.finalModelNumber
        : null),
    voltage: line.voltage ?? attrs.voltage ?? null,
    wattage: line.wattage ?? attrs.wattage ?? null,
    lumens: line.lumens ?? attrs.lumens ?? null,
    colorTemp: line.colorTemp ?? attrs.colorTemp ?? attrs["color temperature"] ?? null,
    driver: line.driver ?? attrs.driver ?? null,
    dimming: line.dimming ?? attrs.dimming ?? null,
    mounting: line.mounting ?? attrs.mounting ?? null,
  };
}

function toManufacturerEnrichment(
  candidate: FixtureCandidate,
  resolved?: ResolvedFixture
): FixtureManufacturerEnrichment | undefined {
  if (!resolved) return undefined;

  const specSheetUrl = resolved.specSheetUrl ?? null;
  const productPageUrl = resolved.productPageUrl ?? null;
  const primaryDocumentUrl = specSheetUrl ?? productPageUrl;

  return {
    status: enrichmentStatusFromResolved(resolved.status),
    confidence: resolved.confidenceScore,
    officialManufacturerDomain: resolved.manufacturerDomain ?? null,
    productPageUrl,
    specSheetUrl,
    primaryDocumentUrl,
    scheduleModel: candidate.modelNumberRaw ?? null,
    resolvedModel: resolved.finalModelNumber ?? null,
    unknownConfigurationItems: resolved.unresolvedPlaceholders.map((p) => p.segment),
    modelResolutionNotes: resolved.nextActions.join("; ").slice(0, 500) || null,
    filledFields: {
      model: resolved.finalModelNumber ?? null,
      description: candidate.description ?? null,
    },
    oemAdditionalFields: Object.fromEntries(
      Object.entries(resolved.resolvedAttributes).slice(0, 12)
    ),
    notes: [
      `Lean spec-searcher: ${resolved.status} (${resolved.confidenceLabel}).`,
      ...resolved.nextActions.slice(0, 3),
    ]
      .join(" ")
      .slice(0, 500),
    searchedAt: new Date().toISOString(),
  };
}

export function mapCandidateToLineDraft(
  candidate: FixtureCandidate,
  index: number,
  resolved?: ResolvedFixture
): FixtureScheduleLineDraft {
  const tag = candidateTag(candidate, index);
  const attrs = candidate.technicalAttributes ?? {};
  let line: FixtureScheduleLineDraft = {
    tag,
    quantity: candidate.quantity ?? 1,
    scheduleDescription: candidate.description ?? null,
    manufacturer: candidate.manufacturerNormalized ?? candidate.manufacturerRaw ?? null,
    model: resolved?.finalModelNumber ?? candidate.modelNumberRaw ?? null,
    confidence: resolved?.confidenceScore ?? candidate.confidence,
    scheduleRowIndex: index,
    manufacturerEnrichment: toManufacturerEnrichment(candidate, resolved),
  };
  line = applyTechnicalAttributes(line, attrs);
  line = applyResolvedAttributes(line, resolved);
  return line;
}

export function buildIntakeOnlyPreview(handoff: FixtureHandoffPackage): FixtureSchedulePreviewV1 {
  const lines = handoff.fixtures.map((candidate, index) =>
    mapCandidateToLineDraft(candidate, index)
  );
  return {
    version: 1,
    lines,
    warnings: [
      LEAN_FIXTURE_PIPELINE_ACTIVE_WARNING,
      LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING,
      ...handoff.warnings,
    ].slice(0, 40),
  };
}

export function buildSpecSearchInputs(handoff: FixtureHandoffPackage): SpecSearchInput[] {
  return handoff.fixtures.map((candidate) => ({
    fixtureId: candidate.id,
    tag: candidate.tag,
    manufacturerRaw: candidate.manufacturerRaw,
    manufacturerNormalized: candidate.manufacturerNormalized,
    modelNumberRaw: candidate.modelNumberRaw,
    modelNumberCleanGuess: candidate.modelNumberCleanGuess,
    description: candidate.description,
    technicalAttributes: candidate.technicalAttributes,
    contacts: candidate.contacts,
    manufacturerDomainHints: handoff.manufacturerDomainHints,
    intakeEvidence: candidate.evidence,
    searchHints: candidate.searchHints,
  }));
}

export function buildLeanFixturePreview(input: {
  handoff: FixtureHandoffPackage;
  search: SpecSearchBatchResult;
  extraWarnings?: string[];
}): FixtureSchedulePreviewV1 {
  const resolvedById = new Map<string, ResolvedFixture>();
  for (const bucket of [
    input.search.resolved,
    input.search.resolvedPartial,
    input.search.needsReview,
    input.search.notFound,
  ]) {
    for (const fixture of bucket) {
      resolvedById.set(fixture.fixtureId, fixture);
    }
  }

  const lines = input.handoff.fixtures.map((candidate, index) =>
    mapCandidateToLineDraft(candidate, index, resolvedById.get(candidate.id))
  );

  const warnings = [
    LEAN_FIXTURE_PIPELINE_ACTIVE_WARNING,
    ...input.handoff.warnings,
    ...(input.extraWarnings ?? []),
  ].slice(0, 40);

  return {
    version: 1,
    lines,
    warnings,
  };
}

export async function runLeanFixturePipeline(runId: string): Promise<void> {
  const run = await getFixtureScheduleExtractionRunById(runId);
  if (!run) return;
  if (run.status === "succeeded" || run.status === "failed" || run.status === "cancelled") {
    return;
  }
  if (run.status === "running") return;

  const claimed = await markFixtureScheduleExtractionRunRunning(runId);
  if (!claimed) return;

  const steps: FixtureSchedulePipelineStepReport[] = [];
  const extraWarnings: string[] = [];
  let leanSpecSearch: FixtureScheduleLeanSpecSearchProgress | null = null;

  async function setStep(step: string) {
    await assertExtractionNotCancelled(runId);
    await updateFixtureScheduleExtractionRun(runId, { step });
  }

  async function persistTrace() {
    const trace = fixtureSchedulePipelineTraceV1Schema.parse({
      version: 1,
      steps: steps.slice(-40),
      ...(leanSpecSearch?.tags.length ? { leanSpecSearch } : {}),
    });
    await updateFixtureScheduleExtractionRun(runId, {
      traceJson: JSON.stringify(trace),
    });
  }

  async function persistPreview(preview: FixtureSchedulePreviewV1) {
    await updateFixtureScheduleExtractionRun(runId, {
      previewJson: JSON.stringify(preview),
    });
  }

  try {
    const upload = await getDrawingUploadById(run.drawingUploadId);
    if (!upload) throw new Error("Drawing upload not found.");

    const stored = await findStoredFileById(upload.storedFileId);
    if (!stored) throw new Error("Stored file not found.");

    const absolutePath = absolutePathForStoredFile(stored.storedPath);
    const bytes = toPdfUint8Array(await readFile(absolutePath));
    const mimeType = stored.mimeType?.trim() || "application/pdf";

    let t = Date.now();
    await setStep("intake:classify");
    await persistTrace();
    await setStep("intake:extract");
    const handoff = await runFixtureDocumentIntake({
      projectId: runId,
      files: [
        {
          id: stored.id,
          filename: upload.originalFileName,
          mimeType,
          localPath: absolutePath,
          uploadedAt: stored.createdAt.toISOString(),
          content: Uint8Array.from(bytes),
        },
      ],
    });
    await setStep("intake:detect");
    await setStep("intake:validate");
    steps.push(
      report("intake", t, true, undefined, {
        fixtureCount: handoff.extractionSummary.fixtureCount,
        readyCount: handoff.extractionSummary.readyCount,
        needsReviewCount: handoff.extractionSummary.needsReviewCount,
      })
    );
    await persistTrace();
    await assertExtractionNotCancelled(runId);

    await persistPreview(buildIntakeOnlyPreview(handoff));

    if (handoff.fixtures.length === 0) {
      extraWarnings.push("No fixture rows detected in the uploaded document.");
    }

    const searchInputs = buildSpecSearchInputs(handoff);
    const tags = searchInputs.map((input) => input.tag?.trim() || input.fixtureId);
    leanSpecSearch = {
      tags,
      total: tags.length,
      fixturePhases: Object.fromEntries(tags.map((tag) => [tag, "pending" as const])),
      fixtureDetails: {},
    };
    await persistTrace();

    t = Date.now();
    await setStep("spec-search:plan");
    await setStep("spec-search:resolve");
    const resolvedById = new Map<string, ResolvedFixture>();

    const search = await runSpecSearcher({
      projectId: runId,
      fixtures: searchInputs,
      options: {
        requireOfficialSource: false,
        maxSearchAttemptsPerFixture: 14,
        maxFetchedSourcesPerFixture: 14,
        maxOfficialDomainSearches: 8,
        maxHeadlessPdfAttempts: 12,
        useOpenAiWebSearchFallback: true,
      },
      runtime: {
        searchProvider: createDeterministicWebSearchProvider(searchInputs),
        onProgress: async (event) => {
          if (!leanSpecSearch) return;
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
          await setStep(`spec-search:resolve:${tag}`);
          await persistTrace();
          if (event.resolved) {
            resolvedById.set(event.fixtureId, event.resolved);
            const partialPreview = buildLeanFixturePreview({
              handoff,
              search: {
                projectId: runId,
                resolved: [...resolvedById.values()].filter((r) => r.status === "resolved"),
                resolvedPartial: [...resolvedById.values()].filter(
                  (r) => r.status === "resolved_partial"
                ),
                needsReview: [...resolvedById.values()].filter(
                  (r) => r.status === "needs_review" || r.status === "conflicting_sources"
                ),
                notFound: [...resolvedById.values()].filter((r) => r.status === "not_found"),
                summary: {
                  total: tags.length,
                  resolved: 0,
                  resolvedPartial: 0,
                  needsReview: 0,
                  notFound: 0,
                  averageConfidence: 0,
                },
              },
              extraWarnings,
            });
            partialPreview.warnings = [
              LEAN_FIXTURE_PIPELINE_ACTIVE_WARNING,
              LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING,
              ...handoff.warnings,
              ...(extraWarnings ?? []),
            ].slice(0, 40);
            await persistPreview(partialPreview);
          }
        },
      },
    });
    steps.push(
      report("spec-search", t, true, undefined, {
        total: search.summary.total,
        resolved: search.summary.resolved,
        resolvedPartial: search.summary.resolvedPartial,
        needsReview: search.summary.needsReview,
        notFound: search.summary.notFound,
        averageConfidence: search.summary.averageConfidence,
      })
    );
    if (leanSpecSearch) {
      leanSpecSearch = {
        ...leanSpecSearch,
        activeTag: undefined,
        fixturePhases: Object.fromEntries(
          leanSpecSearch.tags.map((tag) => [
            tag,
            search.notFound.some((r) => (r.tag ?? r.fixtureId) === tag) ? "error" : "done",
          ])
        ) as FixtureScheduleLeanSpecSearchProgress["fixturePhases"],
      };
    }
    await persistTrace();
    await assertExtractionNotCancelled(runId);

    const preview = buildLeanFixturePreview({ handoff, search, extraWarnings });

    await updateFixtureScheduleExtractionRun(runId, {
      previewJson: JSON.stringify(preview),
    });
    await setStep("done:ready");
    await updateFixtureScheduleExtractionRun(runId, {
      status: "succeeded",
      finishedAt: new Date(),
    });
  } catch (e) {
    if (e instanceof ExtractionCancelledError || (await isExtractionRunCancelled(runId))) {
      return;
    }
    const msg = formatRunError(e);
    steps.push(report("failed", Date.now(), false, msg.slice(0, 800)));
    try {
      await persistTrace();
    } catch {
      /* ignore */
    }
    await updateFixtureScheduleExtractionRun(runId, {
      status: "failed",
      finishedAt: new Date(),
      errorCode: "lean_pipeline_failed",
      errorMessage: msg.slice(0, 2000),
    });
  }
}
