/**
 * Evaluate phase — score the finalized preview and decide whether to revise
 * the plan and re-run Synthesize + Reconcile once.
 *
 * The orchestrator invokes this phase up to twice per run:
 *   - first pass:  always runs after Reconcile; on fail produces a PlanRevision
 *   - second pass: runs after a single retry; always finalizes regardless
 */

import {
  computeQualityScorecard,
  generatePlanRevision,
} from "@/lib/services/fixtureScheduleAgent/qualityScorer";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import type {
  DocumentExtractionPlan,
  PlanRevision,
  QualityScorecard,
  ZoneReading,
} from "@/schemas/fixtureScheduleAgent";

export type EvaluatePhaseInput = {
  plan: DocumentExtractionPlan;
  lines: readonly FixtureScheduleLineDraft[];
  readings: readonly ZoneReading[];
  /** True when we have already retried once — in that case we never propose another revision. */
  isFinalPass: boolean;
  onStep?: (step: string) => Promise<void>;
};

export type EvaluatePhaseOutput = {
  scorecard: QualityScorecard;
  revision: PlanRevision | null;
};

export async function runEvaluatePhase(
  input: EvaluatePhaseInput
): Promise<EvaluatePhaseOutput> {
  await input.onStep?.("evaluate:score");
  const scorecard = computeQualityScorecard({
    plan: input.plan,
    lines: input.lines,
    readings: input.readings,
  });

  if (scorecard.passed || input.isFinalPass) {
    await input.onStep?.("evaluate:finalize");
    return { scorecard, revision: null };
  }

  await input.onStep?.("evaluate:revise_plan");
  const revision = generatePlanRevision({
    plan: input.plan,
    scorecard,
    lines: input.lines,
  });

  // If the revision is empty (no drops, no priority changes), there's nothing
  // useful to retry — just finalize.
  if (
    revision.droppedColumnKeys.length === 0 &&
    revision.priorityChanges.length === 0
  ) {
    await input.onStep?.("evaluate:finalize");
    return { scorecard, revision: null };
  }

  return { scorecard, revision };
}
