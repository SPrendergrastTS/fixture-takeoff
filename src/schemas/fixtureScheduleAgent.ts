/**
 * Schemas for the multi-phase fixture schedule agent (Discover → Survey → Read →
 * Synthesize → Enrich → Reconcile → Evaluate).
 *
 * All agent state that needs to round-trip through the DB (via `previewJson` /
 * `traceJson`) lives here. The runtime `FixtureScheduleLineDraft` shape lives in
 * `fixtureSchedule.ts` and is unchanged by the rewrite.
 */

import { z } from "zod";

const trimmed = z.string().trim();

/* ---------------------------------------------------------------------------
 * Discover
 * ------------------------------------------------------------------------- */

export const documentPageKindSchema = z.enum([
  "schedule",
  "rcp",
  "spec_section",
  "cut_sheet",
  "other",
]);

export type DocumentPageKind = z.infer<typeof documentPageKindSchema>;

export const discoveryConfidenceSchema = z.enum(["high", "medium", "low"]);

export const discoveryReportSchema = z.object({
  schedulePageNumbers: z.array(z.number().int().min(1)).max(60),
  rcpPageNumbers: z.array(z.number().int().min(1)).max(60).default([]),
  specSectionPageNumbers: z.array(z.number().int().min(1)).max(40).default([]),
  cutSheetPageNumbers: z.array(z.number().int().min(1)).max(60).default([]),
  discoveryRationale: trimmed.max(800),
  confidence: discoveryConfidenceSchema,
  /** Pages that triggered TOC scan (debugging). */
  tocPageNumbers: z.array(z.number().int().min(1)).max(20).optional(),
});

export type DiscoveryReport = z.infer<typeof discoveryReportSchema>;

/* ---------------------------------------------------------------------------
 * Survey
 * ------------------------------------------------------------------------- */

export const scheduleLayoutFamilySchema = z.enum([
  "vertical_table",
  "bpr_card",
  "hybrid",
  "multi_section",
  "card_grid",
  "scanned",
  "unknown",
]);

export type ScheduleLayoutFamily = z.infer<typeof scheduleLayoutFamilySchema>;

export const surveyConfidenceSchema = z.enum(["high", "medium", "low"]);

export const surveyTagSampleSchema = z.object({
  tag: trimmed.max(80),
  pageNumber: z.number().int().min(1),
});

export const scheduleSurveyReportSchema = z.object({
  layoutFamily: scheduleLayoutFamilySchema,
  layoutConfidence: surveyConfidenceSchema,
  tagPattern: trimmed.max(80).nullable(),
  tagSamples: z.array(surveyTagSampleSchema).max(80),
  manufacturerRoster: z.array(trimmed.max(120)).max(60).default([]),
  qualityFlags: z.array(trimmed.max(200)).max(20).default([]),
  /** Labels the schedule actually uses for its data fields (Description, Location, Control, IP rating, …). Read prompt hints the LLM with these. */
  observedLabels: z.array(trimmed.max(80)).max(40).default([]),
  /** Cross-doc index (mirrors DiscoveryReport but scoped to the survey). */
  crossDocArtifacts: z
    .object({
      rcpPageNumbers: z.array(z.number().int().min(1)).max(60).default([]),
      specSectionPageNumbers: z.array(z.number().int().min(1)).max(40).default([]),
      cutSheetPageNumbers: z.array(z.number().int().min(1)).max(60).default([]),
    })
    .default({
      rcpPageNumbers: [],
      specSectionPageNumbers: [],
      cutSheetPageNumbers: [],
    }),
});

export type ScheduleSurveyReport = z.infer<typeof scheduleSurveyReportSchema>;

/* ---------------------------------------------------------------------------
 * Zones (Read)
 * ------------------------------------------------------------------------- */

export const zoneRectSchema = z.object({
  pageNumber: z.number().int().min(1),
  /** PDF user-space coordinates (y increases upward). */
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

export type ZoneRect = z.infer<typeof zoneRectSchema>;

export const zoneObservationSchema = z.object({
  /** Verbatim label as it appears on the PDF (e.g. "IP rating", "Beam angle"). */
  label: trimmed.max(120),
  /** Verbatim cell value. */
  value: trimmed.max(400),
  /** Short surrounding context for the agent / debugging. */
  evidenceSnippet: trimmed.max(300).optional(),
});

export type ZoneObservation = z.infer<typeof zoneObservationSchema>;

export const zoneExtractionConflictSchema = z.object({
  field: z.enum(["tag", "productName", "model"]),
  fromZoneRead: trimmed.max(200).nullable(),
  fromTableParse: trimmed.max(200).nullable(),
});

export type ZoneExtractionConflict = z.infer<typeof zoneExtractionConflictSchema>;

export const zoneReadingSourceSchema = z.enum([
  "vision",
  "text",
  "table_parse",
]);

export type ZoneReadingSource = z.infer<typeof zoneReadingSourceSchema>;

export const zoneReadingSchema = z.object({
  tag: trimmed.min(1).max(80),
  manufacturer: trimmed.max(200).nullable(),
  productName: trimmed.max(200).nullable(),
  model: trimmed.max(200).nullable(),
  pageNumber: z.number().int().min(1),
  rects: z.array(zoneRectSchema).max(4),
  observations: z.array(zoneObservationSchema).max(40).default([]),
  extractionConflicts: z.array(zoneExtractionConflictSchema).max(6).default([]),
  source: zoneReadingSourceSchema,
  readError: z.boolean().optional(),
});

export type ZoneReading = z.infer<typeof zoneReadingSchema>;

/* ---------------------------------------------------------------------------
 * Synthesize — document extraction plan
 * ------------------------------------------------------------------------- */

export const documentColumnKindSchema = z.enum(["canonical", "extra"]);

export const documentEnrichmentPrioritySchema = z.enum([
  "schedule_only",
  "prefer_schedule",
  "prefer_oem",
  "fill_only_if_missing",
]);

export type DocumentEnrichmentPriority = z.infer<
  typeof documentEnrichmentPrioritySchema
>;

export const documentRequiredColumnSchema = z.object({
  key: z.enum(["tag", "productName", "model"]),
  label: trimmed.max(80),
});

export const documentOptionalColumnSchema = z.object({
  /** Canonical key (matches FixtureScheduleLineDraft field name) OR clean extras key (IP, CRI, Beam, …). */
  key: trimmed.min(1).max(80),
  label: trimmed.max(80),
  kind: documentColumnKindSchema,
  /** Fraction of rows that have a value for this column (0-1). */
  fillRate: z.number().min(0).max(1),
  expectedFormat: trimmed.max(40).optional(),
  enrichmentPriority: documentEnrichmentPrioritySchema,
  /** Raw observation labels clustered into this column (for trace + debugging). */
  sourceLabels: z.array(trimmed.max(120)).max(20).default([]),
});

export type DocumentOptionalColumn = z.infer<typeof documentOptionalColumnSchema>;

export const documentExtractionPlanSchema = z.object({
  layoutFamily: scheduleLayoutFamilySchema,
  requiredColumns: z.array(documentRequiredColumnSchema).max(3),
  optionalColumns: z.array(documentOptionalColumnSchema).max(40),
  /** Brief LLM rationale for the schema choices, for trace + memory. */
  planRationale: trimmed.max(800).optional(),
  /** Incremented on Evaluate-triggered revisions. */
  revision: z.number().int().min(0).default(0),
});

export type DocumentExtractionPlan = z.infer<typeof documentExtractionPlanSchema>;

/* ---------------------------------------------------------------------------
 * Evaluate — scorecard + revision
 * ------------------------------------------------------------------------- */

export const qualityScorecardSchema = z.object({
  requiredCoverage: z.number().min(0).max(1),
  conflictRate: z.number().min(0).max(1),
  schemaFitness: z.number().min(0).max(1),
  /** Fraction of eligible rows with verified or incomplete OEM enrichment. */
  oemConfirmedRate: z.number().min(0).max(1),
  passed: z.boolean(),
  notes: z.array(trimmed.max(200)).max(12).default([]),
});

export type QualityScorecard = z.infer<typeof qualityScorecardSchema>;

export const planRevisionSchema = z.object({
  droppedColumnKeys: z.array(trimmed.max(80)).max(20).default([]),
  mergedColumnGroups: z
    .array(
      z.object({
        canonical: trimmed.max(80),
        members: z.array(trimmed.max(80)).max(8),
      })
    )
    .max(10)
    .default([]),
  priorityChanges: z
    .array(
      z.object({
        columnKey: trimmed.max(80),
        from: documentEnrichmentPrioritySchema,
        to: documentEnrichmentPrioritySchema,
      })
    )
    .max(10)
    .default([]),
  rationale: trimmed.max(400),
});

export type PlanRevision = z.infer<typeof planRevisionSchema>;

/* ---------------------------------------------------------------------------
 * Agent trace (debug + future HITL)
 * ------------------------------------------------------------------------- */

export const phaseAgentTraceSchema = z.object({
  phase: z.enum([
    "discover",
    "survey",
    "read",
    "synthesize",
    "enrich",
    "reconcile",
    "evaluate",
  ]),
  rationale: trimmed.max(800).optional(),
  toolsCalled: z.array(trimmed.max(80)).max(20).default([]),
  retries: z.number().int().min(0).default(0),
  clarifyingQuestions: z.array(trimmed.max(200)).max(6).default([]),
});

export type PhaseAgentTrace = z.infer<typeof phaseAgentTraceSchema>;

export const fixtureScheduleAgentTraceSchema = z.object({
  phases: z.array(phaseAgentTraceSchema).max(16),
  evaluateRevision: planRevisionSchema.optional(),
});

export type FixtureScheduleAgentTrace = z.infer<
  typeof fixtureScheduleAgentTraceSchema
>;

/* ---------------------------------------------------------------------------
 * Evaluation thresholds (configurable; defaults are reasonable for most schedules)
 * ------------------------------------------------------------------------- */

export const EVALUATION_THRESHOLDS = {
  /** Required fields (tag/productName/model) — fraction of rows that must have non-null values. */
  requiredCoverage: 0.7,
  /** Max fraction of rows allowed to carry unresolved extraction conflicts. */
  conflictRate: 0.25,
  /** Average fill rate across declared optional columns. */
  schemaFitness: 0.4,
  /** Min fraction of mfr+model rows with verified or incomplete OEM enrichment. */
  oemConfirmedRate: 0.85,
} as const;

/** Min fill rate for a freeform observation label to become an optional column. */
export const OPTIONAL_COLUMN_MIN_FILL_RATE = 0.2;

/** Hard floor — required field coverage below this fails the run. */
export const REQUIRED_COVERAGE_HARD_FLOOR = 0.5;

/* ---------------------------------------------------------------------------
 * Phase IDs / step keys (single source of truth for orchestrator + UI)
 * ------------------------------------------------------------------------- */

export const FIXTURE_AGENT_PHASE_IDS = [
  "discover",
  "survey",
  "read",
  "synthesize",
  "enrich",
  "reconcile",
  "evaluate",
] as const;

export type FixtureAgentPhaseId = (typeof FIXTURE_AGENT_PHASE_IDS)[number];
