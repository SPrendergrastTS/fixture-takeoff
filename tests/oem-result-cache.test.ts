import { describe, expect, it } from "vitest";

import {
  fixtureOemSearchIdentityChanged,
  isReusableOemResolution,
} from "@/lib/fixture-intake/oem-result-cache";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";

function fixture(overrides: Partial<FixtureSeed> = {}): FixtureSeed {
  return {
    fixtureId: "l1",
    tag: "L1",
    manufacturerRaw: "WE-EF",
    manufacturerNormalized: "WE-EF",
    modelNumberRaw: "139-2512",
    modelNumberCleanGuess: null,
    description: "FLC220 LED (GP)",
    quantity: 1,
    technicalAttributes: {},
    contacts: [],
    sourceEvidence: [],
    confidence: {
      requiredFields: 1,
      modelConfidence: 1,
      quantityConfidence: 1,
      overall: 1,
    },
    status: "ready_for_search",
    searchHints: [],
    ...overrides,
  };
}

function specFind(overrides: Partial<SpecFindResult> = {}): SpecFindResult {
  return {
    fixtureId: "l1",
    tag: "L1",
    status: "found",
    manufacturer: "WE-EF",
    manufacturerDomain: "we-ef.com",
    productPageUrl: "https://we-ef.com/us/products/projectors/flc220-led-%5Bgp%5D",
    specSheetUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
    searchAttempts: [],
    rejectedSources: [],
    evidence: [],
    confidence: {
      score: 0.95,
      label: "high",
      factors: [],
    },
    officialSource: true,
    ...overrides,
  };
}

function modelConfigure(overrides: Partial<ResolvedFixture> = {}): ResolvedFixture {
  return {
    fixtureId: "l1",
    tag: "L1",
    status: "resolved",
    manufacturer: "WE-EF",
    manufacturerDomain: "we-ef.com",
    productFamily: "FLC220 LED (GP)",
    specSheetUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
    productPageUrl: "https://we-ef.com/us/products/projectors/flc220-led-%5Bgp%5D",
    modelNumberRaw: "139-2512",
    unresolvedPlaceholders: [],
    specSheetSegments: [],
    resolvedAttributes: {},
    unresolvedAttributes: {},
    confidenceScore: 0.95,
    confidenceLabel: "high",
    evidence: [],
    rejectedSources: [],
    searchAttempts: [],
    nextActions: [],
    ...overrides,
  };
}

describe("OEM result cache reuse", () => {
  it("reuses cached OEM results when fixture identity and evidence still match", () => {
    expect(
      isReusableOemResolution({
        fixture: fixture(),
        specFind: specFind(),
        modelConfigure: modelConfigure(),
      })
    ).toBe(true);
  });

  it("invalidates cached OEM results when the model changes", () => {
    const updated = fixture({ modelNumberRaw: "139-9999" });

    expect(fixtureOemSearchIdentityChanged(fixture(), updated)).toBe(true);
    expect(
      isReusableOemResolution({
        fixture: updated,
        specFind: specFind(),
        modelConfigure: modelConfigure(),
      })
    ).toBe(false);
  });

  it("keeps cached OEM results for review-only fixture edits", () => {
    const before = fixture({ quantity: 1, status: "needs_review" });
    const after = fixture({ quantity: 2, status: "approved_for_search" });

    expect(fixtureOemSearchIdentityChanged(before, after)).toBe(false);
  });

  it("requires usable spec and model results before reuse", () => {
    expect(
      isReusableOemResolution({
        fixture: fixture(),
        specFind: specFind({ status: "not_found", specSheetUrl: undefined, productPageUrl: undefined }),
        modelConfigure: modelConfigure(),
      })
    ).toBe(false);

    expect(
      isReusableOemResolution({
        fixture: fixture(),
        specFind: specFind(),
        modelConfigure: modelConfigure({ status: "not_found", specSheetUrl: undefined, productPageUrl: undefined }),
      })
    ).toBe(false);
  });
});
