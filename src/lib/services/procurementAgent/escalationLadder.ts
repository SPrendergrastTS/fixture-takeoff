/**
 * Shared escalation contract between first-pass procurement and cross-fixture rescue.
 * Prevents duplicate sitemap / peer-template / headless / LLM browse attempts.
 */

import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type { ProcurementAction } from "@/schemas/procurementAgent";

export type RescuePhaseId = "A" | "B" | "C" | "E" | "F" | "G";

const RESCUE_PHASE_ACTION: Record<RescuePhaseId, ProcurementAction | null> = {
  A: "peer_url_template",
  B: "sitemap_lookup",
  C: null,
  E: "llm_indexed_pdf_search",
  F: "headless_spec_browse",
  G: "configurator_pdf",
};

export function procurementActionForRescuePhase(
  phase: RescuePhaseId
): ProcurementAction | null {
  return RESCUE_PHASE_ACTION[phase];
}

export function shouldRunRescuePhase(
  scratchpad: BrandScratchpad | null | undefined,
  phase: RescuePhaseId
): boolean {
  const action = procurementActionForRescuePhase(phase);
  if (!action) return true;
  return !scratchpad?.wasProcurementActionAttempted(action);
}

export function markProcurementActionsFromTrace(
  scratchpad: BrandScratchpad | null | undefined,
  actions: ReadonlyArray<{ action: string }> | undefined
): void {
  if (!scratchpad || !actions?.length) return;
  for (const attempt of actions) {
    scratchpad.markProcurementActionAttempted(attempt.action);
  }
}

export function filterProcurementActionQueue(
  queue: readonly ProcurementAction[],
  scratchpad: BrandScratchpad | null | undefined
): ProcurementAction[] {
  if (!scratchpad) return [...queue];
  return queue.filter((action) => !scratchpad.wasProcurementActionAttempted(action));
}
