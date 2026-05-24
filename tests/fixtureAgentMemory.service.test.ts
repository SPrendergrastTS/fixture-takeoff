import { describe, expect, it } from "vitest";

import { mergeFixtureCorrectionNominations } from "@/lib/services/fixtureAgentMemory.service";
import { emptyFixtureAgentMemoryPayload } from "@/schemas/fixtureAgentMemory";

describe("mergeFixtureCorrectionNominations", () => {
  const nom = (key: string) => ({
    key,
    title: "Test rule",
    instruction: "Do the right thing on every schedule takeoff.",
  });

  it("accumulates pending until three distinct drawing uploads promote", () => {
    let p = emptyFixtureAgentMemoryPayload();
    p = mergeFixtureCorrectionNominations(p, [nom("location_not_description")], "upload-a");
    expect(p.standingRules).toHaveLength(0);
    expect(p.pendingByKey["location_not_description"]?.sources).toEqual(["upload-a"]);

    p = mergeFixtureCorrectionNominations(p, [nom("location_not_description")], "upload-b");
    expect(p.standingRules).toHaveLength(0);
    expect(p.pendingByKey["location_not_description"]?.sources).toEqual([
      "upload-a",
      "upload-b",
    ]);

    p = mergeFixtureCorrectionNominations(p, [nom("location_not_description")], "upload-c");
    expect(p.standingRules).toHaveLength(1);
    expect(p.standingRules[0]?.key).toBe("location_not_description");
    expect(p.pendingByKey["location_not_description"]).toBeUndefined();
  });

  it("does not double-count the same drawing upload", () => {
    let p = emptyFixtureAgentMemoryPayload();
    p = mergeFixtureCorrectionNominations(p, [nom("model_corrected")], "upload-x");
    p = mergeFixtureCorrectionNominations(p, [nom("model_corrected")], "upload-x");
    expect(p.pendingByKey["model_corrected"]?.sources).toEqual(["upload-x"]);
  });
});
