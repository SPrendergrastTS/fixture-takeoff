/**
 * Manufacturer lookup agent + schedule/OEM cross-validation primitives.
 *
 * Delegates per-row OEM lookup to the unified procurement agent. Cross-validation
 * lives in fixtureManufacturerCrossValidation.service.ts.
 */

export {
  crossValidateScheduleWithOemEvidence,
  synthesizeFixtureRowWithOemEvidence,
} from "@/lib/services/fixtureManufacturerCrossValidation.service";

import type { BrandSearchAnchor } from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import type { BrandBatchContext } from "@/lib/services/procurementAgent/batchSetup";
import { assertLegacyFixturePipelineAllowed } from "@/lib/services/fixturePipelineMode.service";
import { runProcurementAgent } from "@/lib/services/procurementAgent/orchestrator";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import {
  type OfficialManufacturerSite,
} from "@/schemas/fixtureManufacturerEnrichment";
import type {
  FixtureRowAgentTrace,
} from "@/schemas/fixtureScheduleExtractionAgent";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

export type ManufacturerLookupAgentResult = {
  line: FixtureScheduleLineDraft;
  trace: FixtureRowAgentTrace;
  verified: boolean;
  failed: boolean;
};

/**
 * Unified procurement agent entry — delegates to goal-directed OEM lookup loop.
 */
export async function runManufacturerLookupAgent(input: {
  line: FixtureScheduleLineDraft;
  site: OfficialManufacturerSite;
  scheduleExtraFieldKeys: readonly string[];
  brandAnchor?: BrandSearchAnchor | null;
  organizationId?: string | null;
  batchContext?: BrandBatchContext | null;
  scratchpad?: BrandScratchpad | null;
}): Promise<ManufacturerLookupAgentResult> {
  assertLegacyFixturePipelineAllowed();
  const result = await runProcurementAgent(input);
  return {
    line: result.line,
    trace: {
      oemAttempts: result.trace.oemAttempts ?? [],
      crossValidation: result.trace.crossValidation,
      routedStrategy: result.trace.routedStrategy,
      procurementActions: result.trace.actions?.map((a) => ({
        action: a.action,
        outcome: a.outcome,
        durationMs: a.durationMs,
      })),
    },
    verified: result.verified,
    failed: result.failed,
  };
}

