/**
 * Quality scorer for the Evaluate phase.
 *
 * Computes a scorecard from the finalized preview and decides whether to
 * trigger a bounded retry (Synthesize + Reconcile). When retrying, generates a
 * `PlanRevision` describing what to change.
 */

import { lineEligibleForManufacturerEnrich } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { canonicalExtraFieldKey } from "@/schemas/fixtureScheduleColumns";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import {
  EVALUATION_THRESHOLDS,
  type DocumentExtractionPlan,
  type DocumentOptionalColumn,
  type PlanRevision,
  type QualityScorecard,
  type ZoneReading,
} from "@/schemas/fixtureScheduleAgent";

/** True when OEM enrichment reached verified or incomplete for an eligible row. */
export function lineOemConfirmed(line: FixtureScheduleLineDraft): boolean {
  if (!lineEligibleForManufacturerEnrich(line)) return true;
  const status = line.manufacturerEnrichment?.status;
  return status === "verified" || status === "incomplete";
}

export function computeOemConfirmedRate(
  lines: readonly FixtureScheduleLineDraft[]
): number {
  const eligible = lines.filter((line) => lineEligibleForManufacturerEnrich(line));
  if (eligible.length === 0) return 1;
  let score = 0;
  for (const line of eligible) {
    const status = line.manufacturerEnrichment?.status;
    if (status === "verified") {
      score += 1;
    } else if (status === "incomplete") {
      const completeness = line.manufacturerEnrichment?.modelConfigurationCompleteness;
      score += typeof completeness === "number" ? completeness : 0.5;
    }
  }
  return score / eligible.length;
}

export function oemConfirmationGateFailed(scorecard: QualityScorecard): boolean {
  return scorecard.oemConfirmedRate < EVALUATION_THRESHOLDS.oemConfirmedRate;
}

export function computeQualityScorecard(input: {
  plan: DocumentExtractionPlan;
  lines: readonly FixtureScheduleLineDraft[];
  readings: readonly ZoneReading[];
}): QualityScorecard {
  const total = input.lines.length;
  const requiredCoverage = computeRequiredCoverage(input.lines);
  const conflictRate = computeConflictRate(input.readings, total);
  const schemaFitness = computeSchemaFitness(input.plan, input.lines);
  const oemConfirmedRate = computeOemConfirmedRate(input.lines);
  const oemEligibleCount = input.lines.filter((l) => lineEligibleForManufacturerEnrich(l)).length;
  const manufacturerCoverage = computeManufacturerCoverage(input.lines);

  const notes: string[] = [];
  if (total === 0) {
    notes.push("No rows extracted.");
  }
  if (requiredCoverage < EVALUATION_THRESHOLDS.requiredCoverage) {
    notes.push(
      `Required field coverage ${Math.round(requiredCoverage * 100)}% < ${Math.round(EVALUATION_THRESHOLDS.requiredCoverage * 100)}%.`
    );
  }
  if (conflictRate > EVALUATION_THRESHOLDS.conflictRate) {
    notes.push(
      `Conflict rate ${Math.round(conflictRate * 100)}% > ${Math.round(EVALUATION_THRESHOLDS.conflictRate * 100)}%.`
    );
  }
  if (schemaFitness < EVALUATION_THRESHOLDS.schemaFitness) {
    notes.push(
      `Schema fitness ${Math.round(schemaFitness * 100)}% < ${Math.round(EVALUATION_THRESHOLDS.schemaFitness * 100)}%.`
    );
  }
  if (oemEligibleCount > 0 && oemConfirmedRate < EVALUATION_THRESHOLDS.oemConfirmedRate) {
    notes.push(
      `OEM confirmed rate ${Math.round(oemConfirmedRate * 100)}% on ${oemEligibleCount} eligible row(s) < ${Math.round(EVALUATION_THRESHOLDS.oemConfirmedRate * 100)}%.`
    );
  }
  if (total > 0 && manufacturerCoverage < 0.6) {
    const missing = input.lines
      .filter((l) => !l.manufacturer?.trim())
      .map((l) => l.tag)
      .slice(0, 10);
    notes.push(
      `Manufacturer is empty on ${Math.round((1 - manufacturerCoverage) * 100)}% of rows${missing.length ? ` (${missing.join(", ")}${input.lines.filter((l) => !l.manufacturer?.trim()).length > missing.length ? "…" : ""})` : ""}. Re-run extraction if the schedule includes a MANUFACTURER / COMPANY column.`
    );
  }

  const oemGateOk =
    oemEligibleCount === 0 ||
    oemConfirmedRate >= EVALUATION_THRESHOLDS.oemConfirmedRate;

  const passed =
    total > 0 &&
    requiredCoverage >= EVALUATION_THRESHOLDS.requiredCoverage &&
    conflictRate <= EVALUATION_THRESHOLDS.conflictRate &&
    schemaFitness >= EVALUATION_THRESHOLDS.schemaFitness &&
    oemGateOk;

  return {
    requiredCoverage: round3(requiredCoverage),
    conflictRate: round3(conflictRate),
    schemaFitness: round3(schemaFitness),
    oemConfirmedRate: round3(oemConfirmedRate),
    passed,
    notes,
  };
}

/** Build a plan revision when the scorecard fails — drop sparse columns and merge tail extras. */
export function generatePlanRevision(input: {
  plan: DocumentExtractionPlan;
  scorecard: QualityScorecard;
  lines: readonly FixtureScheduleLineDraft[];
}): PlanRevision {
  const rationaleParts: string[] = [];
  const droppedColumnKeys: string[] = [];
  const priorityChanges: PlanRevision["priorityChanges"] = [];

  if (input.scorecard.schemaFitness < EVALUATION_THRESHOLDS.schemaFitness) {
    for (const column of input.plan.optionalColumns) {
      const fillRate = perColumnFillRate(column, input.lines);
      if (column.kind === "extra" && fillRate < 0.15) {
        droppedColumnKeys.push(column.key);
      }
    }
    if (droppedColumnKeys.length > 0) {
      rationaleParts.push(
        `Dropped ${droppedColumnKeys.length} sparse extras column(s) to tighten schema.`
      );
    }
  }

  if (input.scorecard.conflictRate > EVALUATION_THRESHOLDS.conflictRate) {
    for (const column of input.plan.optionalColumns) {
      if (
        column.kind === "canonical" &&
        column.enrichmentPriority === "prefer_schedule"
      ) {
        priorityChanges.push({
          columnKey: column.key,
          from: "prefer_schedule",
          to: "fill_only_if_missing",
        });
      }
    }
    if (priorityChanges.length > 0) {
      rationaleParts.push(
        `Lowered ${priorityChanges.length} canonical column(s) to "fill_only_if_missing" to reduce schedule/OEM conflicts.`
      );
    }
  }

  const rationale =
    rationaleParts.join(" ") ||
    "Scorecard below thresholds — keeping plan but flagging for human review.";

  return {
    droppedColumnKeys,
    mergedColumnGroups: [],
    priorityChanges,
    rationale,
  };
}

/* ---------------------------------------------------------------------------
 * Metric helpers
 * ------------------------------------------------------------------------- */

function computeRequiredCoverage(lines: readonly FixtureScheduleLineDraft[]): number {
  if (lines.length === 0) return 0;
  let total = 0;
  for (const line of lines) {
    let score = 0;
    if (line.tag.trim()) score++;
    if (line.productName?.trim()) score++;
    if (line.model?.trim() || line.catalogNumber?.trim()) score++;
    total += score / 3;
  }
  return total / lines.length;
}

function computeConflictRate(
  readings: readonly ZoneReading[],
  rowCount: number
): number {
  if (rowCount === 0) return 0;
  const conflicting = readings.filter(
    (r) => r.extractionConflicts && r.extractionConflicts.length > 0
  ).length;
  return conflicting / rowCount;
}

function computeSchemaFitness(
  plan: DocumentExtractionPlan,
  lines: readonly FixtureScheduleLineDraft[]
): number {
  if (plan.optionalColumns.length === 0 || lines.length === 0) return 1;
  const rates = plan.optionalColumns.map((column) =>
    perColumnFillRate(column, lines)
  );
  const sum = rates.reduce((acc, r) => acc + r, 0);
  return sum / rates.length;
}

function computeManufacturerCoverage(
  lines: readonly FixtureScheduleLineDraft[]
): number {
  if (lines.length === 0) return 1;
  const populated = lines.filter((line) => line.manufacturer?.trim()).length;
  return populated / lines.length;
}

function perColumnFillRate(
  column: DocumentOptionalColumn,
  lines: readonly FixtureScheduleLineDraft[]
): number {
  if (lines.length === 0) return 0;
  let n = 0;
  for (const line of lines) {
    if (column.kind === "canonical") {
      const v = (line as Record<string, unknown>)[column.key];
      if (typeof v === "string" && v.trim()) n++;
    } else {
      const v = extraColumnValue(line, column.key);
      if (typeof v === "string" && v.trim()) n++;
    }
  }
  return n / lines.length;
}

function extraColumnValue(line: FixtureScheduleLineDraft, columnKey: string): string {
  const canonical = canonicalExtraFieldKey(columnKey);
  for (const source of [
    line.extraFields,
    line.manufacturerEnrichment?.filledExtraFields,
    line.manufacturerEnrichment?.oemAdditionalFields,
  ]) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (canonicalExtraFieldKey(key) !== canonical) continue;
      if (typeof value === "string" && value.trim()) return value;
    }
  }
  return "";
}

function round3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}
