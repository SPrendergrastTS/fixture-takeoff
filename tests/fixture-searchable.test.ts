import { describe, expect, it } from "vitest";

import {
  isFixtureAiEnrichable,
  isFixtureSearchable,
} from "@/lib/fixture-intake/searchable";

describe("fixture search eligibility", () => {
  it("allows selected AI enrichment for review rows with usable search text", () => {
    const fixture = {
      tag: "F1A",
      manufacturerRaw: null,
      modelNumberRaw: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      description: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      status: "conflicting_data" as const,
    };

    expect(isFixtureAiEnrichable(fixture)).toBe(true);
    expect(isFixtureSearchable(fixture)).toBe(false);
  });
});
