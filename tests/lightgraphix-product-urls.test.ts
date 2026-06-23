import { describe, expect, it } from "vitest";

import { guessProductPageUrls } from "@/lib/services/spec-searcher/evidence-drilldown";

describe("LightGraphix product URLs", () => {
  it("derives product pages from LD model codes", () => {
    expect(
      guessProductPageUrls(
        {
          fixtureId: "l10",
          manufacturerNormalized: "Light Graphix",
          modelNumberRaw: "LD56-C1-500 /LW27 /MB /Finish TBC /SC /GS56",
          description: "LD56",
        },
        "lightgraphix.co.uk"
      )
    ).toContain("https://www.lightgraphix.co.uk/prod?product=LD56");

    expect(
      guessProductPageUrls(
        {
          fixtureId: "l11",
          manufacturerNormalized: "Light Graphix",
          modelNumberRaw: "LD1083-E3-350 /LW27 /WB /Finish TBC /HL",
          description: "LD1083",
        },
        "lightgraphix.co.uk"
      )
    ).toContain("https://www.lightgraphix.co.uk/prod?product=LD1083");
  });
});
