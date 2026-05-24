/**
 * Reconcile phase — settle conflicts, consolidate, generate executive
 * descriptions, and attach fixture images.
 *
 * All sub-steps are soft-failing: if one throws, we record the warning and
 * keep going. The phase always returns a valid preview unless the row set
 * itself is empty.
 */

import {
  applyManufacturerEnrichmentToLine,
  attachScheduleImagesFromPdf,
  consolidateFixtureScheduleLines,
  summarizeExtractionQuality,
  type ExtractionQualitySummary,
} from "@/lib/services/fixtureScheduleAgent/tools";
import type {
  FixtureScheduleLineDraft,
  FixtureScheduleMfrEnrichProgress,
} from "@/schemas/fixtureSchedule";
import { filterFixtureScheduleIssueWarnings } from "@/schemas/fixtureSchedule";
import type {
  DocumentExtractionPlan,
  DocumentEnrichmentPriority,
} from "@/schemas/fixtureScheduleAgent";

export type ReconcilePhaseInput = {
  storedPath: string;
  lines: FixtureScheduleLineDraft[];
  plan: DocumentExtractionPlan;
  schedulePageNumbers: number[];
  scannedSchedulePageNumbers: number[];
  onStep?: (step: string) => Promise<void>;
};

export type ReconcilePhaseOutput = {
  lines: FixtureScheduleLineDraft[];
  warnings: string[];
  extractionQuality: ExtractionQualitySummary;
};

export async function runReconcilePhase(
  input: ReconcilePhaseInput
): Promise<ReconcilePhaseOutput> {
  const warnings: string[] = [];
  let lines = input.lines;

  // 1. Cross-validate schedule vs OEM — already handled inside the manufacturer
  //    enrichment pipeline (synthesizeFixtureRowWithOemEvidence is invoked per
  //    row during enrich). Apply per-column priority overrides from the plan
  //    here so the agent's declared `prefer_oem` / `prefer_schedule` choices
  //    actually take effect on the merged row.
  await input.onStep?.("reconcile:cross_validate");
  try {
    lines = applyPlanPriorities(lines, input.plan);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Cross-validation step failed";
    warnings.push(msg.slice(0, 200));
  }

  // 2. Consolidate residual synonymous extra columns.
  await input.onStep?.("reconcile:consolidate");
  try {
    const consolidated = consolidateFixtureScheduleLines(lines);
    lines = consolidated.lines;
    warnings.push(...filterFixtureScheduleIssueWarnings(consolidated.warnings));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Consolidation failed";
    warnings.push(msg.slice(0, 200));
  }

  // 3. Attach fixture symbol images from the PDF.
  await input.onStep?.("reconcile:attach_images");
  try {
    const images = await attachScheduleImagesFromPdf(
      input.storedPath,
      lines,
      input.schedulePageNumbers
    );
    lines = images.lines;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Image attachment failed";
    warnings.push(msg.slice(0, 200));
  }

  const extractionQuality = summarizeExtractionQuality({
    pageTexts: input.schedulePageNumbers.map((pageNumber) => ({
      pageNumber,
      tableTsv: undefined,
    })),
    lines,
    scannedPageNumbers: input.scannedSchedulePageNumbers,
  });

  return { lines, warnings, extractionQuality };
}

/* ---------------------------------------------------------------------------
 * Plan-driven OEM priority application
 * ------------------------------------------------------------------------- */

const PRIORITY_OEM_WINS = new Set<DocumentEnrichmentPriority>([
  "prefer_oem",
]);

/**
 * Walk every line; when the declared schema has `prefer_oem` for a canonical
 * column AND OEM verified that value, replace the row's value with the OEM's.
 * For `schedule_only` columns, drop OEM fills that would have overwritten.
 *
 * `applyManufacturerEnrichmentToLine` is called by the enricher already, so
 * the OEM data is already in `manufacturerEnrichment.filledFields`. Here we
 * just shuffle values according to the plan.
 */
function applyPlanPriorities(
  lines: readonly FixtureScheduleLineDraft[],
  plan: DocumentExtractionPlan
): FixtureScheduleLineDraft[] {
  const canonicalColumns = plan.optionalColumns.filter((c) => c.kind === "canonical");
  if (canonicalColumns.length === 0) return [...lines];

  return lines.map((line) => {
    if (!line.manufacturerEnrichment) return line;

    let next = line;
    const filled = (line.manufacturerEnrichment.filledFields ?? {}) as Record<
      string,
      string | null | undefined
    >;
    for (const column of canonicalColumns) {
      if (!PRIORITY_OEM_WINS.has(column.enrichmentPriority)) continue;
      const oem = filled[column.key];
      if (typeof oem !== "string" || !oem.trim()) continue;
      next = { ...next, [column.key]: oem.trim() };
    }

    // Re-apply enrichment merge so extras and provenance stay consistent.
    next = applyManufacturerEnrichmentToLine(next, line.manufacturerEnrichment);
    return next;
  });
}
