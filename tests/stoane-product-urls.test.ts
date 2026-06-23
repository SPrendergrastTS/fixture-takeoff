import { describe, expect, it } from "vitest";

import {
  collectPriorityDirectSpecUrls,
  guessProductPageUrls,
} from "@/lib/services/spec-searcher/evidence-drilldown";

describe("Stoane product URLs", () => {
  it("derives product and direct report URLs for Mushroom fixtures", () => {
    const fixture = {
      fixtureId: "l12",
      manufacturerNormalized: "Stoane Lighting",
      modelNumberRaw: "STD-000411-0078",
      description: "Mushroom spike",
    };

    expect(guessProductPageUrls(fixture, "stoanelighting.com")).toContain(
      "https://www.stoanelighting.com/products/exterior/soft-landscaping"
    );

    expect(collectPriorityDirectSpecUrls(fixture, "stoanelighting.com")).toContain(
      "https://www.stoanelighting.com/variant/report/std-000411-0078-mushroom-custom-length-matt-black-one-single-colour-spike-3000k-95cri-inapplicable-inapplicable-25436"
    );
  });
});
