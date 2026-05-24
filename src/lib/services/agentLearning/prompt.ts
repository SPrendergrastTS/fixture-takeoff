import type { AgentLearningStandingRule } from "@/schemas/agentLearning";

export function formatStandingRulesPromptBlock(
  heading: string,
  rules: ReadonlyArray<Pick<AgentLearningStandingRule, "key" | "title" | "instruction">>
): string {
  if (rules.length === 0) return "";
  const lines = rules.map((r) => `- [${r.key}] ${r.title}: ${r.instruction}`);
  return [heading, ...lines].join("\n");
}
