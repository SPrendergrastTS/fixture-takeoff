import { z } from "zod";

import {
  officialManufacturerSiteSchema,
  openAiFixtureManufacturerSearchSchema,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  fixtureScheduleLineDraftSchema,
  sanitizeFixtureIdentifier,
  type ExtractionThinkingStep,
} from "@/schemas/fixtureSchedule";

const trimmed = z.string().trim();

const urlOrNull = z
  .string()
  .max(2048)
  .nullable()
  .optional()
  .transform((s) => (s?.trim() ? s.trim() : null));

export const fixtureManufacturerReprocessHintsSchema = z.object({
  manufacturer: trimmed.max(200).nullable().optional(),
  /** Schedule model # only (catalog # is synonymous; accepted for legacy HITL payloads). */
  model: trimmed
    .max(120)
    .nullable()
    .optional()
    .transform((v) => sanitizeFixtureIdentifier(v)),
  catalogNumber: trimmed
    .max(120)
    .nullable()
    .optional()
    .transform((v) => sanitizeFixtureIdentifier(v)),
  officialManufacturerDomain: trimmed.max(120).nullable().optional(),
  productPageUrl: urlOrNull.optional(),
  specSheetUrl: urlOrNull.optional(),
});

/** Form state for HITL dialog (all fields optional until submit). */
export type FixtureManufacturerReprocessHintsForm = Partial<
  FixtureManufacturerReprocessHints
>;

export type FixtureManufacturerReprocessHints = z.infer<
  typeof fixtureManufacturerReprocessHintsSchema
>;

export const reprocessManufacturerEnrichmentInputSchema = z.object({
  extractionRunId: trimmed.min(1).max(80),
  line: fixtureScheduleLineDraftSchema,
  hints: fixtureManufacturerReprocessHintsSchema,
});

export type ReprocessManufacturerEnrichmentInput = z.infer<
  typeof reprocessManufacturerEnrichmentInputSchema
>;

export const manufacturerReprocessPhaseSchema = z.enum([
  "prepare",
  "resolve_site",
  "search",
  "capture_urls",
  "capture_proof",
  "finalize",
]);

export type ManufacturerReprocessPhase = z.infer<
  typeof manufacturerReprocessPhaseSchema
>;

export const manufacturerReprocessPhaseInputSchema = z.object({
  extractionRunId: trimmed.min(1).max(80),
  phase: manufacturerReprocessPhaseSchema,
  line: fixtureScheduleLineDraftSchema,
  hints: fixtureManufacturerReprocessHintsSchema,
  site: officialManufacturerSiteSchema.optional(),
  search: openAiFixtureManufacturerSearchSchema.optional(),
});

export type ManufacturerReprocessPhaseInput = z.infer<
  typeof manufacturerReprocessPhaseInputSchema
>;

const REPROCESS_STEP_DEFS = {
  apply_hints: "Apply your corrections",
  resolve_site: "Find official manufacturer website",
  verify_urls: "Verify product and spec sheet URLs",
  search_model: "Search manufacturer site for model",
  capture_proof: "Capture proof page and product image",
  fill_specs: "Fill missing specs from manufacturer data",
  update_row: "Update fixture row",
} as const;

export type ManufacturerReprocessStepId = keyof typeof REPROCESS_STEP_DEFS;

export function manufacturerReprocessUsesProvidedUrls(
  hints: FixtureManufacturerReprocessHints
): boolean {
  return Boolean(hints.productPageUrl?.trim() || hints.specSheetUrl?.trim());
}

/** Step templates for HITL manufacturer reprocess (client drives phase order). */
export function buildManufacturerReprocessThinkingSteps(
  hints: FixtureManufacturerReprocessHints
): ExtractionThinkingStep[] {
  const ids: ManufacturerReprocessStepId[] = manufacturerReprocessUsesProvidedUrls(hints)
    ? ["apply_hints", "resolve_site", "verify_urls", "capture_proof", "update_row"]
    : [
        "apply_hints",
        "resolve_site",
        "search_model",
        "capture_proof",
        "fill_specs",
        "update_row",
      ];

  return ids.map((id) => ({
    id,
    label: REPROCESS_STEP_DEFS[id],
    state: "pending" as const,
  }));
}

export function initManufacturerReprocessThinkingSteps(
  hints: FixtureManufacturerReprocessHints
): ExtractionThinkingStep[] {
  const steps = buildManufacturerReprocessThinkingSteps(hints);
  if (steps.length === 0) return steps;
  return steps.map((s, i) => ({
    ...s,
    state: i === 0 ? "active" : "pending",
  }));
}

export function setManufacturerReprocessStepState(
  steps: ExtractionThinkingStep[],
  stepId: string,
  state: ExtractionThinkingStep["state"],
  detail?: string
): ExtractionThinkingStep[] {
  return steps.map((s) =>
    s.id === stepId ? { ...s, state, detail: detail ?? s.detail } : s
  );
}

export function advanceManufacturerReprocessStep(
  steps: ExtractionThinkingStep[],
  completedStepId: string,
  nextStepId: string | null,
  nextDetail?: string
): ExtractionThinkingStep[] {
  let next = setManufacturerReprocessStepState(steps, completedStepId, "done");
  if (nextStepId) {
    next = setManufacturerReprocessStepState(next, nextStepId, "active", nextDetail);
  }
  return next;
}

export function failManufacturerReprocessStep(
  steps: ExtractionThinkingStep[],
  stepId: string,
  detail?: string
): ExtractionThinkingStep[] {
  return steps.map((s) => {
    if (s.id === stepId) {
      return { ...s, state: "error", detail: detail ?? s.detail };
    }
    if (s.state === "active" || s.state === "pending") {
      return { ...s, state: "pending" };
    }
    return s;
  });
}
