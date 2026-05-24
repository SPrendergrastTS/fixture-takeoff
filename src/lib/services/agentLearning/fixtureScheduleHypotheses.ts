import {
  deriveCorrectionNominations,
  diffFixtureScheduleLines,
  type FixtureCorrectionNomination,
} from "@/lib/services/fixtureScheduleCommitDiff.service";
import {
  deriveManufacturerEnrichmentNominations,
} from "@/lib/services/fixtureManufacturerMemory.service";
import type { AgentLearningHypothesis, AgentLearningObservation } from "@/schemas/agentLearning";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { deriveDescriptionCorrectionNominations } from "@/lib/services/agentLearning/fixtureScheduleDescriptionHypothesis";
import {
  deriveLuminaireTypeOrderNomination,
  type FixtureScheduleOrderContext,
} from "@/lib/services/agentLearning/fixtureScheduleOrderHypothesis";

export const FIXTURE_SCHEDULE_FEATURE_KEY = "fixture_schedule" as const;

export type FixtureScheduleObservation = AgentLearningObservation<
  FixtureScheduleLineDraft[],
  FixtureScheduleLineDraft[]
> & {
  context?: FixtureScheduleOrderContext;
};

const luminaireTypeOrderHypothesis: AgentLearningHypothesis<
  FixtureScheduleLineDraft[],
  FixtureScheduleLineDraft[]
> = {
  key: "luminaire_type_order",
  evaluate(observation) {
    const nomination = deriveLuminaireTypeOrderNomination(
      observation.generated,
      observation.committed,
      observation.context as FixtureScheduleOrderContext | undefined
    );
    if (!nomination) return null;
    return { key: nomination.key, score: 1, nomination };
  },
};

/** Registered hypotheses for fixture schedule commit learning (extensible). */
export const fixtureScheduleHypotheses: ReadonlyArray<
  AgentLearningHypothesis<FixtureScheduleLineDraft[], FixtureScheduleLineDraft[]>
> = [luminaireTypeOrderHypothesis];

function runFixtureScheduleHypotheses(
  observation: FixtureScheduleObservation
): FixtureCorrectionNomination[] {
  const out: FixtureCorrectionNomination[] = [];
  for (const h of fixtureScheduleHypotheses) {
    const fit = h.evaluate(observation);
    if (fit?.nomination) {
      out.push({
        key: fit.nomination.key,
        title: fit.nomination.title,
        instruction: fit.nomination.instruction,
      });
    }
  }
  return out;
}

/**
 * All nominations from field diffs, manufacturer enrichment, and logic hypotheses.
 */
export function deriveFixtureScheduleCommitNominations(input: {
  previewLines: FixtureScheduleLineDraft[];
  committedLines: FixtureScheduleLineDraft[];
  context?: FixtureScheduleOrderContext;
}): FixtureCorrectionNomination[] {
  const diff = diffFixtureScheduleLines(input.previewLines, input.committedLines);
  const observation: FixtureScheduleObservation = {
    featureKey: FIXTURE_SCHEDULE_FEATURE_KEY,
    sourceId: "",
    generated: input.previewLines,
    committed: input.committedLines,
    context: input.context,
  };

  const keys = new Set<string>();
  const merged: FixtureCorrectionNomination[] = [];

  const push = (list: ReadonlyArray<FixtureCorrectionNomination>) => {
    for (const n of list) {
      if (keys.has(n.key)) continue;
      keys.add(n.key);
      merged.push(n);
    }
  };

  push(deriveCorrectionNominations(diff, input.previewLines, input.committedLines));
  push(deriveManufacturerEnrichmentNominations(input.previewLines, input.committedLines));
  push(
    deriveDescriptionCorrectionNominations(
      diff,
      input.previewLines,
      input.committedLines
    )
  );
  push(runFixtureScheduleHypotheses(observation));

  return merged;
}
