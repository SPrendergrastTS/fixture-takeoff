/**
 * Enrich phase — manufacturer spec-sheet-first lookup for every eligible row.
 *
 * Composes the existing manufacturer-enrichment pipeline (which already does
 * spec-sheet capture, model resolution, proof, and progress emission). This
 * wrapper keeps the existing UI contract (mfr:* step prefixes + mfrEnrich
 * snapshot in traceJson) intact.
 */

import {
  enrichFixtureLinesFromManufacturerWeb,
  reEnrichUnconfirmedOemLines,
  type MfrEnrichProgressCallback,
} from "@/lib/services/fixtureScheduleAgent/tools";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import type { DocumentExtractionPlan } from "@/schemas/fixtureScheduleAgent";

export type EnrichPhaseInput = {
  runId: string;
  lines: FixtureScheduleLineDraft[];
  plan: DocumentExtractionPlan;
  organizationId?: string | null;
  shouldAbort?: () => boolean | Promise<boolean>;
  onProgress?: MfrEnrichProgressCallback;
  onRowCheckpoint?: (tag: string) => Promise<void>;
  onPreviewLines?: (lines: FixtureScheduleLineDraft[]) => Promise<void>;
};

export type EnrichPhaseOutput = {
  lines: FixtureScheduleLineDraft[];
  warnings: string[];
};

export async function runEnrichPhase(
  input: EnrichPhaseInput
): Promise<EnrichPhaseOutput> {
  // The underlying enricher emits `mfr:*` step keys via onProgress; the
  // orchestrator passes those straight through to the run row + traceJson so
  // the existing UI (ManufacturerEnrichmentProgressPanel) keeps working.
  const result = await enrichFixtureLinesFromManufacturerWeb(input.lines, {
    organizationId: input.organizationId,
    onProgress: input.onProgress,
    shouldAbort: input.shouldAbort,
    onRowCheckpoint: input.onRowCheckpoint,
    onPreviewLines: input.onPreviewLines,
  });

  return { lines: result.lines, warnings: result.warnings };
}

export async function runTargetedOemReEnrichPhase(
  input: EnrichPhaseInput
): Promise<EnrichPhaseOutput> {
  const result = await reEnrichUnconfirmedOemLines(input.lines, {
    organizationId: input.organizationId,
    onProgress: input.onProgress,
    shouldAbort: input.shouldAbort,
    onRowCheckpoint: input.onRowCheckpoint,
    onPreviewLines: input.onPreviewLines,
  });
  return { lines: result.lines, warnings: result.warnings };
}
