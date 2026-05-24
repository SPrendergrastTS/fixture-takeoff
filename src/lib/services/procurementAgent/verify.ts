/**
 * Verify — trust decision for schedule vs OEM evidence.
 */

import {
  crossValidateScheduleWithOemEvidence,
  synthesizeFixtureRowWithOemEvidence,
} from "@/lib/services/fixtureManufacturerCrossValidation.service";
import {
  enrichmentAllowsGapFill,
  manufacturerEnrichmentLookupFailed,
} from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import {
  listScheduleSpecGaps,
  listScheduleSpecGapsAfterFill,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import type { CrossValidationReport } from "@/schemas/fixtureScheduleExtractionAgent";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

export type ProcurementVerifyResult = {
  line: FixtureScheduleLineDraft;
  enrichment: FixtureManufacturerEnrichment;
  validation: CrossValidationReport;
  verified: boolean;
  failed: boolean;
  filledGaps: number;
};

export function runProcurementVerify(input: {
  line: FixtureScheduleLineDraft;
  enrichment: FixtureManufacturerEnrichment;
}): ProcurementVerifyResult {
  const validation = crossValidateScheduleWithOemEvidence(input.line, input.enrichment);
  const synthesized = synthesizeFixtureRowWithOemEvidence(
    input.line,
    input.enrichment,
    validation
  );
  const enrichment = synthesized.manufacturerEnrichment ?? input.enrichment;

  const gapsBefore = listScheduleSpecGaps(input.line).length;
  const gapsAfter = listScheduleSpecGapsAfterFill(
    synthesized,
    enrichment.filledFields
  ).length;

  const verified =
    enrichment.status === "verified" && enrichmentAllowsGapFill(enrichment);
  const failed = manufacturerEnrichmentLookupFailed(enrichment);

  return {
    line: synthesized,
    enrichment,
    validation,
    verified,
    failed,
    filledGaps: gapsBefore - gapsAfter,
  };
}
