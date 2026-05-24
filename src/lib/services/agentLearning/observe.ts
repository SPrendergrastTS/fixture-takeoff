import type { AgentLearningNomination } from "@/schemas/agentLearning";

export type ApplyLearningNominationsInput = {
  nominations: ReadonlyArray<AgentLearningNomination>;
  sourceId: string;
};

/**
 * Runs registered hypotheses and returns deduped nominations (feature-specific observe modules call this pattern).
 */
export function dedupeNominations(
  nominations: ReadonlyArray<AgentLearningNomination>
): AgentLearningNomination[] {
  const keys = new Set<string>();
  const out: AgentLearningNomination[] = [];
  for (const n of nominations) {
    const key = n.key.trim();
    if (!key || keys.has(key)) continue;
    keys.add(key);
    out.push(n);
  }
  return out;
}
