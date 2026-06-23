import { describe, expect, it } from "vitest";

import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  BID_OEM_RESOLUTION_DEEP_SEARCH,
  buildBidOemSearchHints,
} from "@/lib/services/fixture-intake-local/bid-api.service";

describe("bid OEM enrichment", () => {
  it("uses deep search for bid spec-sheet validation", () => {
    expect(BID_OEM_RESOLUTION_DEEP_SEARCH).toBe(true);
  });

  it("builds spec-sheet search hints from extracted bid data before BOD fallback", () => {
    const bidFixture = fixtureSeed({
      fixtureId: "bid-l1",
      tag: "L1",
      manufacturerRaw: "BEGA",
      manufacturerNormalized: "BEGA",
      modelNumberRaw: "84969",
      description: "Gobo floodlight 84969K3",
      sourceEvidence: [
        evidence("productName", "Gobo floodlight"),
        evidence("manufacturer", "BEGA"),
        evidence("model", "84969"),
      ],
    });
    const specFixture = fixtureSeed({
      fixtureId: "spec-l1",
      tag: "L1",
      manufacturerRaw: "WE-EF",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      description: "Surface mounted lower output gobo projector",
    });

    const hints = buildBidOemSearchHints(
      bidFixture,
      specFixture,
      bidFixture.description
    );

    expect(hints).toContain("BEGA 84969 spec sheet pdf");
    expect(hints).toContain("BEGA Gobo floodlight spec sheet pdf");
    expect(hints.some((hint) => hint.startsWith("WE-EF 139-2512"))).toBe(false);
  });
});

function fixtureSeed(input: Partial<FixtureSeed>): FixtureSeed {
  return {
    fixtureId: input.fixtureId ?? "fixture",
    tag: input.tag ?? null,
    manufacturerRaw: input.manufacturerRaw ?? null,
    manufacturerNormalized: input.manufacturerNormalized ?? null,
    modelNumberRaw: input.modelNumberRaw ?? null,
    modelNumberCleanGuess: input.modelNumberCleanGuess ?? null,
    description: input.description ?? null,
    quantity: input.quantity ?? 1,
    technicalAttributes: input.technicalAttributes ?? {},
    contacts: input.contacts ?? [],
    sourceEvidence: input.sourceEvidence ?? [],
    confidence: input.confidence ?? {
      requiredFields: 1,
      modelConfidence: 1,
      quantityConfidence: 1,
      overall: 1,
    },
    status: input.status ?? "ready_for_search",
    searchHints: input.searchHints ?? [],
  };
}

function evidence(fieldName: string, value: string): FixtureSeed["sourceEvidence"][number] {
  return {
    id: null,
    fieldName,
    value,
    rawText: `${fieldName}: ${value}`,
    sourceFile: "bid.pdf",
    page: 1,
    sheet: null,
    row: null,
    column: null,
    inferred: false,
    extractor: "test",
  };
}
