import { z } from "zod";

import { oemLookupAttemptSchema } from "@/schemas/fixtureScheduleExtractionAgent";
import { manufacturerNavigationStrategySchema } from "@/schemas/manufacturerSiteProfile";

const trimmed = z.string().trim();

export const procurementActionSchema = z.enum([
  "ai_web_search",
  "deterministic_search",
  "product_name_search",
  "brand_anchor_retry",
  "acuity_headless_search",
  "ensure_spec_from_product_page",
  "headless_spec_browse",
  "llm_indexed_pdf_search",
  "peer_url_template",
  "sitemap_lookup",
  "configurator_pdf",
  "capture_proof",
  "verify",
]);

export type ProcurementAction = z.infer<typeof procurementActionSchema>;

export const procurementActionAttemptSchema = z.object({
  action: procurementActionSchema,
  outcome: z.enum(["verified", "partial", "no_match", "error", "skipped"]),
  confidence: z.number().min(0).max(1).optional(),
  productPageUrl: trimmed.max(2048).nullable().optional(),
  specSheetUrl: trimmed.max(2048).nullable().optional(),
  notes: trimmed.max(240).nullable().optional(),
  durationMs: z.number().int().min(0).optional(),
});

export type ProcurementActionAttempt = z.infer<typeof procurementActionAttemptSchema>;

export const procurementAgentTraceSchema = z.object({
  routedStrategy: manufacturerNavigationStrategySchema.optional(),
  actions: z.array(procurementActionAttemptSchema).max(16),
  /** Legacy OEM strategy attempts (backward compat for UI). */
  oemAttempts: z.array(oemLookupAttemptSchema).max(8).optional(),
});

export type ProcurementAgentTrace = z.infer<typeof procurementAgentTraceSchema>;

/** Max goal-directed actions per fixture before giving up. */
export const PROCUREMENT_MAX_ACTIONS = 8;

/** Action order hints per navigation strategy — router picks starting index. */
export const STRATEGY_ACTION_PRIORITIES: Record<
  z.infer<typeof manufacturerNavigationStrategySchema>,
  readonly ProcurementAction[]
> = {
  search_first: [
    "ai_web_search",
    "deterministic_search",
    "ensure_spec_from_product_page",
    "headless_spec_browse",
    "llm_indexed_pdf_search",
    "product_name_search",
    "brand_anchor_retry",
  ],
  sitemap_index: [
    "sitemap_lookup",
    "deterministic_search",
    "ai_web_search",
    "ensure_spec_from_product_page",
    "headless_spec_browse",
  ],
  url_template: [
    "peer_url_template",
    "deterministic_search",
    "ai_web_search",
    "ensure_spec_from_product_page",
  ],
  headless_browse: [
    "ai_web_search",
    "ensure_spec_from_product_page",
    "headless_spec_browse",
    "llm_indexed_pdf_search",
    "deterministic_search",
  ],
  configurator: [
    "ai_web_search",
    "configurator_pdf",
    "ensure_spec_from_product_page",
    "headless_spec_browse",
  ],
  acuity_headless: [
    "acuity_headless_search",
    "ai_web_search",
    "deterministic_search",
    "ensure_spec_from_product_page",
  ],
};
