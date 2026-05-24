/**
 * Synthesize phase — review every ZoneReading.observations across the document
 * and:
 *   1. Cluster freeform labels into one column per concept (`clusterReadings`).
 *   2. Decide which clusters become declared optional columns based on fill rate.
 *   3. Pick `enrichmentPriority` per column.
 *   4. Normalize every reading into a `FixtureScheduleLineDraft` that follows
 *      the declared schema.
 *
 * Soft-degrades: when evidence is too sparse for any optional column to clear
 * `OPTIONAL_COLUMN_MIN_FILL_RATE`, the schema is required-only.
 *
 * Hard-fails: when required-field coverage is under `REQUIRED_COVERAGE_HARD_FLOOR`.
 */

import {
  applyLuminaireTypeOrderIfApplicable,
  filterLightingFixtureLines,
  normalizeFixtureScheduleLines,
} from "@/lib/services/fixtureScheduleAgent/tools";
import {
  classifyObservation,
  clusterReadings,
  formatColumnLabel,
} from "@/lib/services/fixtureScheduleAgent/clusterLabels";
import type { LabelCluster } from "@/lib/services/fixtureScheduleAgent/clusterLabels";
import {
  normalizeExtraFieldValue,
  type FixtureScheduleCanonicalField,
} from "@/schemas/fixtureScheduleColumns";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import {
  documentExtractionPlanSchema,
  OPTIONAL_COLUMN_MIN_FILL_RATE,
  REQUIRED_COVERAGE_HARD_FLOOR,
  type DocumentEnrichmentPriority,
  type DocumentExtractionPlan,
  type DocumentOptionalColumn,
  type PlanRevision,
  type ScheduleLayoutFamily,
  type ScheduleSurveyReport,
  type ZoneReading,
} from "@/schemas/fixtureScheduleAgent";

export class SynthesizePhaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SynthesizePhaseError";
  }
}

export type SynthesizePhaseInput = {
  survey: ScheduleSurveyReport;
  readings: ZoneReading[];
  /** Manufacturer hints surfaced by survey (used to seed manufacturer column). */
  manufacturerByTag?: Map<string, string>;
  /** Optional prior-document plan hints from memory. */
  priorHints?: Array<{ key: string; priority?: DocumentEnrichmentPriority }>;
  /** Plan revision from Evaluate, if this is a re-run. */
  revision?: PlanRevision;
  /** Standing rules from org/global fixture memory. */
  standingRulesPrompt?: string | null;
  onStep?: (step: string) => Promise<void>;
};

export type SynthesizePhaseOutput = {
  plan: DocumentExtractionPlan;
  lines: FixtureScheduleLineDraft[];
  warnings: string[];
};

const CANONICAL_FIELDS_WITH_PRIORITY: Record<
  string,
  DocumentEnrichmentPriority
> = {
  scheduleDescription: "schedule_only",
  lampType: "fill_only_if_missing",
  wattage: "prefer_schedule",
  load: "prefer_schedule",
  wattsPerFoot: "prefer_schedule",
  voltage: "prefer_schedule",
  mounting: "fill_only_if_missing",
  dimming: "fill_only_if_missing",
  colorTemp: "prefer_schedule",
  lumens: "fill_only_if_missing",
  driver: "fill_only_if_missing",
  roomOrArea: "schedule_only",
  sheetReference: "schedule_only",
  remarks: "schedule_only",
};

const EXTRA_FIELDS_DEFAULT_PRIORITY: DocumentEnrichmentPriority = "fill_only_if_missing";

const REQUIRED_LABEL = {
  tag: "Type",
  productName: "Model name",
  model: "Model #",
} as const;

export async function runSynthesizePhase(
  input: SynthesizePhaseInput
): Promise<SynthesizePhaseOutput> {
  await input.onStep?.("synthesize:cluster_labels");
  const clusters = clusterReadings(input.readings);

  await input.onStep?.("synthesize:declare_schema");
  const totalRows = input.readings.length;
  const plan = buildExtractionPlan(
    clusters,
    totalRows,
    input.survey.layoutFamily,
    input.priorHints,
    input.revision,
    input.standingRulesPrompt
  );

  await input.onStep?.("synthesize:normalize_rows");
  const lines = readingsToLines(input.readings, plan, input.manufacturerByTag);

  // Run the existing canonical normalize/filter pipeline so downstream code
  // (manufacturer enrichment, commit, review) sees the same row shape it
  // always has.
  const filtered = filterLightingFixtureLines(lines);
  const normalized = normalizeFixtureScheduleLines(filtered.lines);
  const orderedLines = applyLuminaireTypeOrderIfApplicable(normalized.lines);

  const warnings = [...filtered.warnings, ...normalized.warnings];

  // Hard-fail when required-field coverage is too low.
  const requiredCoverage = computeRequiredCoverage(orderedLines);
  if (totalRows > 0 && requiredCoverage < REQUIRED_COVERAGE_HARD_FLOOR) {
    throw new SynthesizePhaseError(
      `Required-field coverage is only ${Math.round(requiredCoverage * 100)}% across ${totalRows} fixture(s); cannot commit a schedule.`
    );
  }

  return { plan, lines: orderedLines, warnings };
}

/* ---------------------------------------------------------------------------
 * Plan builder
 * ------------------------------------------------------------------------- */

function buildExtractionPlan(
  clusters: LabelCluster[],
  totalRows: number,
  layoutFamily: ScheduleLayoutFamily,
  priorHints?: SynthesizePhaseInput["priorHints"],
  revision?: PlanRevision,
  standingRulesPrompt?: string | null
): DocumentExtractionPlan {
  const requiredColumns = [
    { key: "tag" as const, label: REQUIRED_LABEL.tag },
    { key: "productName" as const, label: REQUIRED_LABEL.productName },
    { key: "model" as const, label: REQUIRED_LABEL.model },
  ];

  const droppedKeys = new Set(
    (revision?.droppedColumnKeys ?? []).map((k) => k.toLowerCase())
  );
  const priorityChanges = new Map<string, DocumentEnrichmentPriority>();
  for (const change of revision?.priorityChanges ?? []) {
    priorityChanges.set(change.columnKey.toLowerCase(), change.to);
  }
  const hintByKey = new Map<string, DocumentEnrichmentPriority>();
  for (const hint of priorHints ?? []) {
    if (hint.priority) hintByKey.set(hint.key.toLowerCase(), hint.priority);
  }

  const optionalColumns: DocumentOptionalColumn[] = [];

  for (const cluster of clusters) {
    if (droppedKeys.has(cluster.key.toLowerCase())) continue;
    const fillRate = totalRows === 0 ? 0 : cluster.valueByTag.size / totalRows;

    // Always keep canonical fields if they appeared at all (≥1 row).
    const isCanonical = cluster.kind === "canonical";
    const canonicalAlwaysKeep = isCanonical && cluster.valueByTag.size > 0;
    const meetsThreshold = fillRate >= OPTIONAL_COLUMN_MIN_FILL_RATE;
    if (!canonicalAlwaysKeep && !meetsThreshold) continue;

    const defaultPriority = isCanonical
      ? CANONICAL_FIELDS_WITH_PRIORITY[cluster.key] ?? "prefer_schedule"
      : EXTRA_FIELDS_DEFAULT_PRIORITY;
    const priority =
      priorityChanges.get(cluster.key.toLowerCase()) ??
      hintByKey.get(cluster.key.toLowerCase()) ??
      defaultPriority;

    optionalColumns.push({
      key: cluster.key,
      label: cluster.label || formatColumnLabel(cluster.key),
      kind: cluster.kind,
      fillRate: Number(fillRate.toFixed(3)),
      enrichmentPriority: priority,
      sourceLabels: cluster.rawLabels.slice(0, 12),
    });
  }

  // Sort optional columns: canonical first (by fill rate desc), then extras (by fill rate desc).
  optionalColumns.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "canonical" ? -1 : 1;
    if (b.fillRate !== a.fillRate) return b.fillRate - a.fillRate;
    return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
  });

  return documentExtractionPlanSchema.parse({
    layoutFamily,
    requiredColumns,
    optionalColumns,
    planRationale: [
      revision?.rationale ??
        buildPlanRationale(optionalColumns, totalRows, layoutFamily),
      standingRulesPrompt?.trim()
        ? "Applied org/global takeoff standing rules from fixture memory."
        : null,
    ]
      .filter(Boolean)
      .join(" "),
    revision: (revision ? 1 : 0),
  });
}

function buildPlanRationale(
  optionalColumns: DocumentOptionalColumn[],
  totalRows: number,
  layoutFamily: ScheduleLayoutFamily
): string {
  const canonicalCount = optionalColumns.filter((c) => c.kind === "canonical").length;
  const extraCount = optionalColumns.filter((c) => c.kind === "extra").length;
  return [
    `Synthesized schema for ${totalRows} fixture(s) on a ${layoutFamily.replace(/_/g, " ")} schedule.`,
    `${canonicalCount} canonical column(s) and ${extraCount} extras column(s) cleared the ${Math.round(OPTIONAL_COLUMN_MIN_FILL_RATE * 100)}% fill-rate threshold.`,
  ].join(" ");
}

/* ---------------------------------------------------------------------------
 * Reading → line normalization
 * ------------------------------------------------------------------------- */

function readingsToLines(
  readings: readonly ZoneReading[],
  plan: DocumentExtractionPlan,
  manufacturerByTag?: Map<string, string>
): FixtureScheduleLineDraft[] {
  const canonicalKeys = new Set(
    plan.optionalColumns.filter((c) => c.kind === "canonical").map((c) => c.key)
  );
  const extraKeys = new Set(
    plan.optionalColumns.filter((c) => c.kind === "extra").map((c) => c.key)
  );

  return readings.map((reading, index) => {
    const line: FixtureScheduleLineDraft = {
      tag: reading.tag,
      quantity: 1,
      productName: reading.productName ?? null,
      model: reading.model ?? null,
      scheduleRowIndex: index,
      sourcePageNumbers: [reading.pageNumber],
      manufacturer:
        reading.manufacturer ??
        manufacturerByTag?.get(reading.tag.toUpperCase()) ??
        undefined,
      // Carry the Read-phase zone rects through to the review UI so it can
      // render a crop of exactly what the agent saw as proof-of-work.
      agentZoneRects: reading.rects.length > 0 ? reading.rects : undefined,
    };

    const extras: Record<string, string> = {};

    for (const observation of reading.observations) {
      const classified = classifyForLine(observation, canonicalKeys, extraKeys);
      if (!classified) continue;

      if (classified.kind === "canonical") {
        const key = classified.key as keyof FixtureScheduleLineDraft;
        // Don't overwrite locked required fields.
        if (key === "tag" || key === "productName" || key === "model") continue;
        if ((line as Record<string, unknown>)[key]) continue;
        (line as Record<string, unknown>)[key] = classified.value;
      } else {
        if (extras[classified.key]) continue;
        const normalized = normalizeExtraFieldValue(classified.key, classified.value);
        if (normalized) extras[classified.key] = normalized;
      }
    }

    if (Object.keys(extras).length > 0) {
      line.extraFields = extras;
    }
    return line;
  });
}

function classifyForLine(
  observation: { label: string; value: string },
  canonicalKeys: Set<string>,
  extraKeys: Set<string>
): { kind: "canonical" | "extra"; key: string; value: string } | null {
  const rawLabel = observation.label.trim();
  const value = observation.value.trim();
  if (!rawLabel || !value || rawLabel.startsWith("_")) return null;

  // Look up against the declared schema directly first.
  const cluster = classifyObservationForExisting(rawLabel);
  if (cluster) {
    if (cluster.kind === "canonical" && canonicalKeys.has(cluster.key)) {
      return { kind: "canonical", key: cluster.key, value };
    }
    if (cluster.kind === "extra" && extraKeys.has(cluster.key)) {
      return { kind: "extra", key: cluster.key, value };
    }
    // Cluster exists but didn't make the schema cut — still record as an extra
    // when its key cleared the schema's column list (the agent only declared
    // high-fill columns; tail extras carry through to extraFields so review
    // doesn't lose them).
    if (cluster.kind === "extra") {
      return { kind: "extra", key: cluster.key, value };
    }
  }
  return null;
}

function classifyObservationForExisting(
  rawLabel: string
): { kind: "canonical" | "extra"; key: string } | null {
  const classified = classifyObservation(
    { label: rawLabel, value: "x" },
    "__row__"
  );
  if (!classified) return null;
  return { kind: classified.kind, key: classified.key };
}

function computeRequiredCoverage(
  lines: readonly FixtureScheduleLineDraft[]
): number {
  if (lines.length === 0) return 1;
  let total = 0;
  for (const line of lines) {
    const tag = line.tag.trim();
    const productName = line.productName?.trim() ?? "";
    const model = line.model?.trim() ?? line.catalogNumber?.trim() ?? "";
    let score = 0;
    if (tag) score += 1;
    if (productName) score += 1;
    if (model) score += 1;
    total += score / 3;
  }
  return total / lines.length;
}

/** Export so Evaluate can reuse the same metric. */
export { computeRequiredCoverage };
