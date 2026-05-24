import { z } from "zod";

const trimmed = z.string().trim();

/** Nomination surfaced by a hypothesis before promotion into standing memory. */
export const agentLearningNominationSchema = z.object({
  key: trimmed.max(48),
  title: trimmed.max(160),
  instruction: trimmed.max(800),
});

export type AgentLearningNomination = z.infer<typeof agentLearningNominationSchema>;

export const agentLearningStandingRuleSchema = z.object({
  key: trimmed.max(48),
  title: trimmed.max(160),
  instruction: trimmed.max(800),
  promotedAt: trimmed.max(40),
  sourceIds: z.array(trimmed.max(80)).max(30),
});

export const agentLearningPendingSchema = z.object({
  title: trimmed.max(160),
  instruction: trimmed.max(800),
  sourceIds: z.array(trimmed.max(80)).max(40),
});

/** Generic v1 memory payload used by the promotion engine (feature adapters map to/from DB JSON). */
export const agentLearningMemoryPayloadV1Schema = z.object({
  version: z.literal(1),
  standingRules: z.array(agentLearningStandingRuleSchema).max(24),
  pendingByKey: z.record(z.string(), agentLearningPendingSchema),
});

export type AgentLearningMemoryPayloadV1 = z.infer<typeof agentLearningMemoryPayloadV1Schema>;
export type AgentLearningStandingRule = z.infer<typeof agentLearningStandingRuleSchema>;

export function emptyAgentLearningMemoryPayload(): AgentLearningMemoryPayloadV1 {
  return { version: 1, standingRules: [], pendingByKey: {} };
}

export type AgentLearningObservation<TGenerated = unknown, TCommitted = unknown> = {
  featureKey: string;
  sourceId: string;
  generated: TGenerated;
  committed: TCommitted;
  context?: Record<string, unknown>;
};

export type AgentLearningHypothesisFit = {
  key: string;
  score: number;
  nomination: AgentLearningNomination | null;
};

export type AgentLearningHypothesis<TGenerated, TCommitted> = {
  key: string;
  evaluate: (
    observation: AgentLearningObservation<TGenerated, TCommitted>
  ) => AgentLearningHypothesisFit | null;
};
