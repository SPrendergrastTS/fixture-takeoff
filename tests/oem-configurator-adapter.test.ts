import { describe, expect, it } from "vitest";

import { findOemConfiguratorAdapter } from "@/lib/services/spec-searcher/configurator-adapters";
import type {
  OrderingGuideOptionRow,
  OrderingGuideSegment,
  ResolvedFixture,
} from "@/lib/services/spec-searcher/types";

describe("OEM configurator adapters", () => {
  it("detects WE-EF and preserves configured model segment order", () => {
    const adapter = findOemConfiguratorAdapter(resolvedFixture(), "WE-EF LIGHTING");
    const guideSegments: OrderingGuideSegment[] = [
      {
        name: "Catalog Number",
        position: 0,
        allowedValues: ["139-2512"],
        required: true,
        evidence: "Guide",
      },
      {
        name: "Finish",
        position: 1,
        allowedValues: ["RAL9004", "RAL9016"],
        required: true,
        evidence: "Guide",
      },
    ];
    const optionRows: OrderingGuideOptionRow[] = [
      {
        "Light Distribution": "[GP] Type V",
        "Catalog Number": "139-2512",
        Lumens: "1343.5 lm",
      },
    ];

    expect(adapter?.id).toBe("we-ef");
    expect(
      adapter?.buildSegments({
        result: resolvedFixture(),
        guideSegments,
        optionRows,
        sourceText: "WE-EF LIGHTING",
      })
    ).toEqual([
      {
        name: "Light Distribution",
        position: 0,
        allowedValues: ["GP"],
        required: true,
        evidence: "WE-EF configurations table",
      },
      {
        name: "Catalog Number",
        position: 1,
        allowedValues: ["139-2512"],
        required: true,
        evidence: "WE-EF configurations table",
      },
      {
        name: "Lumens",
        position: 2,
        allowedValues: ["1343.5 lm"],
        required: true,
        evidence: "WE-EF configurations table",
      },
      {
        name: "Finish",
        position: 3,
        allowedValues: ["RAL9004", "RAL9016"],
        required: true,
        evidence: "WE-EF finish / color options",
      },
    ]);
  });
});

function resolvedFixture(): ResolvedFixture {
  return {
    fixtureId: "spec-l1",
    status: "resolved",
    manufacturer: "WE-EF",
    manufacturerDomain: "we-ef.com",
    finalModelNumber: "GP 139-2512 1343.5 lm RAL9004",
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
  };
}
