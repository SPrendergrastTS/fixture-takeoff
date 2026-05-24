import { z } from "zod";

const trimmed = z.string().trim();

export const oemLookupStrategySchema = z.enum([
  "headless_oem_search",
  "ai_web_search",
  "product_name_only",
  "deterministic_oem_search",
  "brand_anchor_retry",
  "proof_and_synthesis",
]);

export type OemLookupStrategy = z.infer<typeof oemLookupStrategySchema>;

export const takeoffStrategySchema = z.enum([
  "table_skeleton",
  "ai_skeleton_gap_fill",
  "ai_full_takeoff",
  "tag_reconcile",
]);

export type TakeoffStrategy = z.infer<typeof takeoffStrategySchema>;

export const agentAttemptOutcomeSchema = z.enum([
  "verified",
  "partial",
  "no_match",
  "error",
  "skipped",
]);

export const oemLookupAttemptSchema = z.object({
  strategy: oemLookupStrategySchema,
  outcome: agentAttemptOutcomeSchema,
  confidence: z.number().min(0).max(1).optional(),
  productPageUrl: trimmed.max(2048).nullable().optional(),
  specSheetUrl: trimmed.max(2048).nullable().optional(),
  notes: trimmed.max(240).nullable().optional(),
});

export type OemLookupAttempt = z.infer<typeof oemLookupAttemptSchema>;

export const crossValidationConflictSchema = z.object({
  field: trimmed.max(80),
  scheduleValue: trimmed.max(200).nullable(),
  oemValue: trimmed.max(200).nullable(),
  message: trimmed.max(240),
  severity: z.enum(["info", "warn", "block"]),
});

export type CrossValidationConflict = z.infer<typeof crossValidationConflictSchema>;

export const crossValidationReportSchema = z.object({
  trustOemSpecs: z.boolean(),
  trustResolvedModel: z.boolean(),
  scheduleModel: trimmed.max(120).nullable(),
  resolvedModel: trimmed.max(120).nullable(),
  conflicts: z.array(crossValidationConflictSchema).max(20),
  humanReviewItems: z.array(trimmed.max(120)).max(12),
});

export type CrossValidationReport = z.infer<typeof crossValidationReportSchema>;

export const fixtureRowAgentTraceSchema = z.object({
  oemAttempts: z.array(oemLookupAttemptSchema).max(8),
  crossValidation: crossValidationReportSchema.optional(),
  routedStrategy: z.string().max(40).optional(),
  procurementActions: z
    .array(
      z.object({
        action: z.string().max(40),
        outcome: agentAttemptOutcomeSchema,
        durationMs: z.number().int().min(0).optional(),
      })
    )
    .max(16)
    .optional(),
});

export type FixtureRowAgentTrace = z.infer<typeof fixtureRowAgentTraceSchema>;

/** Default OEM lookup strategy order — procurement agent routes by brand profile; legacy order for reference. */
export const OEM_LOOKUP_STRATEGY_ORDER: readonly OemLookupStrategy[] = [
  "ai_web_search",
  "deterministic_oem_search",
  "product_name_only",
  "brand_anchor_retry",
  "headless_oem_search",
];

/** Default PDF takeoff strategy order. */
export const TAKEOFF_STRATEGY_ORDER: readonly TakeoffStrategy[] = [
  "table_skeleton",
  "ai_skeleton_gap_fill",
  "ai_full_takeoff",
];

export const takeoffAttemptSchema = z.object({
  strategy: takeoffStrategySchema,
  outcome: agentAttemptOutcomeSchema,
  rowCount: z.number().int().min(0).optional(),
  notes: trimmed.max(240).nullable().optional(),
});

export type TakeoffAttempt = z.infer<typeof takeoffAttemptSchema>;

export const pageTakeoffAgentTraceSchema = z.object({
  pageNumber: z.number().int().positive(),
  attempts: z.array(takeoffAttemptSchema).max(6),
});

export type PageTakeoffAgentTrace = z.infer<typeof pageTakeoffAgentTraceSchema>;
