import type { AgentLearningMemoryPayloadV1 } from "@/schemas/agentLearning";
import type { FixtureAgentMemoryPayloadV1 } from "@/schemas/fixtureAgentMemory";

export function fixtureMemoryToGeneric(
  payload: FixtureAgentMemoryPayloadV1
): AgentLearningMemoryPayloadV1 {
  return {
    version: 1,
    standingRules: payload.standingRules.map((r) => ({
      key: r.key,
      title: r.title,
      instruction: r.instruction,
      promotedAt: r.promotedAt,
      sourceIds: r.sourceDrawingIds,
    })),
    pendingByKey: Object.fromEntries(
      Object.entries(payload.pendingByKey).map(([k, p]) => [
        k,
        { title: p.title, instruction: p.instruction, sourceIds: p.sources },
      ])
    ),
  };
}

export function fixtureMemoryFromGeneric(
  payload: AgentLearningMemoryPayloadV1
): FixtureAgentMemoryPayloadV1 {
  return {
    version: 1,
    standingRules: payload.standingRules.map((r) => ({
      key: r.key,
      title: r.title,
      instruction: r.instruction,
      promotedAt: r.promotedAt,
      sourceDrawingIds: r.sourceIds,
    })),
    pendingByKey: Object.fromEntries(
      Object.entries(payload.pendingByKey).map(([k, p]) => [
        k,
        { title: p.title, instruction: p.instruction, sources: p.sourceIds },
      ])
    ),
  };
}
