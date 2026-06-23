import { describe, expect, it } from "vitest";

import { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search-input.mapper";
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

  it("filters model-only descriptions and uses model prefix hints for search", () => {
    const seed: FixtureSeed = {
      fixtureId: "fx-f1a",
      tag: "F1A",
      manufacturerRaw: null,
      manufacturerNormalized: null,
      modelNumberRaw: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      modelNumberCleanGuess: "SOL-RD-NC.T.17.120-277.WF.309.0-10V",
      description: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      quantity: 5,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [
        {
          id: "ev-model-desc",
          fieldName: "description",
          value: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
          rawText: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
          sourceFile: "procurement.pdf",
          page: 1,
          sheet: null,
          row: 4,
          column: "PART NUMBER / DESCRIPTION / COMMENTS",
          inferred: false,
          extractor: "table",
        },
      ],
      confidence: {
        requiredFields: 1,
        modelConfidence: 1,
        quantityConfidence: 1,
        overall: 0.8,
      },
      status: "needs_review",
      searchHints: [],
    };

    const input = mapFixtureSeedToSpecSearchInput(seed);

    expect(input.manufacturerRaw).toBe("Amerlux");
    expect(input.description).toBe('Solace 3" Shallow Round Downlight');
    expect(input.intakeEvidence?.some((item) => item.field === "description")).toBe(false);
    expect(input.intakeEvidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "productName",
          value: 'Solace 3" Shallow Round Downlight',
        }),
      ])
    );
  });

  it("passes a saved source product image URL into spec search input", () => {
    const seed: FixtureSeed = {
      fixtureId: "fx-l1",
      tag: "L1",
      manufacturerRaw: "WE-EF",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      modelNumberCleanGuess: null,
      description: "Gobo projector",
      quantity: 1,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [],
      confidence: {
        requiredFields: 1,
        modelConfidence: 1,
        quantityConfidence: 1,
        overall: 0.95,
      },
      status: "ready_for_search",
      searchHints: [],
      scheduleProductImageFileId: "source-product-png",
    };

    const input = mapFixtureSeedToSpecSearchInput(seed);

    expect(input.productImageUrl).toBe(
      "/api/fixture-intake/fixtures/fx-l1/files/source-product-png?inline=1"
    );
  });
});
