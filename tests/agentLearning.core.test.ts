import { describe, expect, it } from "vitest";

import { mergeStandingRules, sanitizeLearningKey } from "@/lib/services/agentLearning/core";
import { emptyAgentLearningMemoryPayload } from "@/schemas/agentLearning";

describe("sanitizeLearningKey", () => {
  it("normalizes to snake_case slug", () => {
    expect(sanitizeLearningKey("  Luminaire Order! ")).toBe("luminaire_order");
  });
});

describe("mergeStandingRules", () => {
  const nom = (key: string) => ({
    key,
    title: "Test rule",
    instruction: "Apply on every future run.",
  });

  it("promotes after three distinct sources", () => {
    let p = emptyAgentLearningMemoryPayload();
    p = mergeStandingRules(p, [nom("luminaire_type_order")], "src-a");
    expect(p.standingRules).toHaveLength(0);
    expect(p.pendingByKey["luminaire_type_order"]?.sourceIds).toEqual(["src-a"]);

    p = mergeStandingRules(p, [nom("luminaire_type_order")], "src-b");
    p = mergeStandingRules(p, [nom("luminaire_type_order")], "src-c");
    expect(p.standingRules).toHaveLength(1);
    expect(p.standingRules[0]?.key).toBe("luminaire_type_order");
  });

  it("does not double-count the same source", () => {
    let p = emptyAgentLearningMemoryPayload();
    p = mergeStandingRules(p, [nom("model_corrected")], "src-x");
    p = mergeStandingRules(p, [nom("model_corrected")], "src-x");
    expect(p.pendingByKey["model_corrected"]?.sourceIds).toEqual(["src-x"]);
  });
});
