import { describe, expect, it } from "vitest";

import { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search.service";
import type { FixtureSeed } from "@/lib/fixture-intake/types";

describe("mapFixtureSeedToSpecSearchInput", () => {
  it("falls back to productName evidence when description is empty", () => {
    const seed: FixtureSeed = {
      fixtureId: "fx-l4b",
      tag: "L4B",
      manufacturerRaw: "Light Projects",
      manufacturerNormalized: null,
      modelNumberRaw: "4531 0 00 1 0 - 927 70",
      modelNumberCleanGuess: null,
      description: null,
      quantity: 1,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [
        {
          id: "ev-1",
          fieldName: "productName",
          value: "LEDSTAR Mini spotlight",
          rawText: "LEDSTAR Mini spotlight",
          sourceFile: "schedule.pdf",
          page: 1,
          sheet: null,
          row: 4,
          column: "B",
          inferred: false,
          extractor: "table",
        },
      ],
      confidence: {
        requiredFields: 1,
        modelConfidence: 1,
        quantityConfidence: 1,
        overall: 0.95,
      },
      status: "ready_for_search",
      searchHints: [],
    };

    const input = mapFixtureSeedToSpecSearchInput(seed);
    expect(input.description).toBe("LEDSTAR Mini spotlight");
  });
});
