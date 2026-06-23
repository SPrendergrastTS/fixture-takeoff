import { describe, expect, it } from "vitest";

import {
  BID_FIXTURE_TABLE_ROW_KIND_BID,
  BID_FIXTURE_TABLE_ROW_KIND_KEY,
  buildFixtureSeedEssentialColumnVisibility,
  fixtureTableFields,
} from "@/components/fixture-intake/fixture-seeds-table";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";

function fixtureSeed(overrides: Partial<FixtureSeed> = {}): FixtureSeed {
  return {
    fixtureId: "fixture-1",
    tag: "L1",
    manufacturerRaw: "WE-EF",
    manufacturerNormalized: "WE-EF",
    modelNumberRaw: "139-2512",
    modelNumberCleanGuess: "139-2512",
    description: null,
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

function evidence(fieldName: string, value: string): FixtureSeed["sourceEvidence"][number] {
  return {
    id: null,
    fieldName,
    value,
    rawText: `${fieldName}: ${value}`,
    sourceFile: "schedule.pdf",
    page: 3,
    sheet: null,
    row: null,
    column: null,
    inferred: false,
    extractor: "test",
  };
}

describe("fixtureTableFields", () => {
  it("uses alias-aware evidence values for canonical intake columns", () => {
    const fixture = fixtureSeed({
      sourceEvidence: [
        evidence("Colour rendering (CRI)", "80+"),
        evidence("Power consumptions", "42W"),
        evidence("Luminaire lumens output", "1900lm"),
        evidence("Luminaires code", "139-2512"),
        evidence("Pathway", "Central Atrium"),
      ],
    });
    const fields = fixtureTableFields([fixture]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(fields.find((field) => field.key === "cri")?.getValue(fixture, context)).toBe("80+");
    expect(fields.find((field) => field.key === "wattage")?.getValue(fixture, context)).toBe("42W");
    expect(fields.find((field) => field.key === "lumens")?.getValue(fixture, context)).toBe(
      "1900lm"
    );
    expect(fields.find((field) => field.key === "model")?.getValue(fixture, context)).toBe(
      "139-2512"
    );
    expect(fields.find((field) => field.key === "location")?.getValue(fixture, context)).toBe(
      "Central Atrium"
    );

    expect(fields.map((field) => field.label)).not.toContain("Colour Rendering (CRI)");
    expect(fields.map((field) => field.label)).not.toContain("Power Consumptions");
    expect(fields.map((field) => field.label)).not.toContain("Luminaire Lumens Output");
    expect(fields.map((field) => field.label)).not.toContain("Luminaires Code");
  });

  it("does not create dynamic columns from value-like vision labels", () => {
    const fixture = fixtureSeed({
      sourceEvidence: [
        evidence("LED", "DALI"),
        evidence("DALI", "DALI"),
        evidence("100", "100"),
        evidence("L4A", "3"),
        evidence("Location", "Central Atrium"),
      ],
    });

    const labels = fixtureTableFields([fixture]).map((field) => field.label);

    expect(labels).not.toContain("LED");
    expect(labels).not.toContain("DALI");
    expect(labels).not.toContain("100");
    expect(labels).not.toContain("L4A");
    expect(labels).toContain("Location");
  });

  it("hides empty technical columns and reads roomOrArea as location", () => {
    const fixture = fixtureSeed({
      quantity: null,
      technicalAttributes: {
        wattage: "42W",
      },
      sourceEvidence: [
        evidence("location", "30.0"),
        evidence("roomOrArea", "Colonnade pathway"),
      ],
    });

    const fields = fixtureTableFields([fixture]);
    const labels = fields.map((field) => field.label);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(labels).toContain("Wattage");
    expect(labels).not.toContain("Size");
    expect(labels).not.toContain("Driver");
    expect(labels).not.toContain("Distribution");
    expect(labels).not.toContain("Lens");
    expect(labels).not.toContain("Emergency");
    expect(fields.find((field) => field.key === "location")?.getValue(fixture, context)).toBe(
      "Colonnade pathway"
    );
  });

  it("uses fixture type schemas so linear fields do not populate downlights", () => {
    const downlight = fixtureSeed({
      fixtureId: "downlight-1",
      tag: "D1",
      manufacturerRaw: "Lighting Co",
      manufacturerNormalized: "Lighting Co",
      modelNumberRaw: "SOL-RD-4",
      modelNumberCleanGuess: "SOL-RD-4",
      description: "Recessed LED downlight",
      technicalAttributes: {
        length: "4 ft",
        diameter: "4 in",
        cutOutRequired: "5 in",
      },
      sourceEvidence: [evidence("Type", "D1")],
    });
    const linear = fixtureSeed({
      fixtureId: "linear-1",
      tag: "L1",
      manufacturerRaw: "Linear Co",
      manufacturerNormalized: "Linear Co",
      modelNumberRaw: "LINEAR-SLOT-8",
      modelNumberCleanGuess: "LINEAR-SLOT-8",
      description: "Linear slot fixture",
      technicalAttributes: {
        length: "8 ft",
      },
    });
    const fields = fixtureTableFields([downlight, linear]);
    const labels = fields.map((field) => field.label);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(labels).toContain("Length");
    expect(labels).toContain("Diameter");
    expect(labels).toContain("Cut out required");
    expect(fields.find((field) => field.key === "length")?.getValue(linear, context)).toBe(
      "8 ft"
    );
    expect(fields.find((field) => field.key === "length")?.getValue(downlight, context)).toBe("");
    expect(fields.find((field) => field.key === "diameter")?.getValue(downlight, context)).toBe(
      "4 in"
    );
    expect(fields.find((field) => field.key === "type")?.getValue(downlight, context)).toBe(
      "Downlight"
    );
    expect(fields.find((field) => field.key === "type")?.getValue(linear, context)).toBe(
      "Linear"
    );
  });

  it("shows linear-specific watts per foot when a row is identified as linear", () => {
    const fixture = fixtureSeed({
      description: "Continuous linear cove run",
      technicalAttributes: {
        wattsPerFoot: "4 W/FT",
        length: "12 ft",
        width: "2 in",
      },
    });
    const fields = fixtureTableFields([fixture]);
    const labels = fields.map((field) => field.label);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(labels).toContain("Length");
    expect(labels).toContain("W/FT");
    expect(labels).toContain("Width");
    expect(labels).not.toContain("Diameter");
    expect(fields.find((field) => field.key === "wattsPerFoot")?.getValue(fixture, context)).toBe(
      "4 W/FT"
    );
  });

  it("keeps the base performance schema available across fixture families", () => {
    const fixture = fixtureSeed({
      description: "General LED fixture",
      technicalAttributes: {
        wattage: "24W",
        lumens: "1800 lm",
        cri: "90+",
        voltage: "120V",
        colorTemp: "3000K",
      },
    });

    const labels = fixtureTableFields([fixture]).map((field) => field.label);

    expect(labels).toContain("Manufacturer");
    expect(labels).toContain("Product");
    expect(labels).toContain("Model");
    expect(labels).toContain("Wattage");
    expect(labels).toContain("Lumens");
    expect(labels).toContain("CRI");
    expect(labels).toContain("Voltage");
    expect(labels).toContain("Color temp");
  });

  it("does not display catalog strings as CRI values", () => {
    const valid = fixtureSeed({
      fixtureId: "valid-cri",
      tag: "L1",
      technicalAttributes: {
        cri: "90+",
      },
    });
    const invalid = fixtureSeed({
      fixtureId: "invalid-cri",
      tag: "D1",
      modelNumberRaw: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      modelNumberCleanGuess: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      technicalAttributes: {
        cri: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      },
    });
    const fields = fixtureTableFields([valid, invalid]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };
    const criField = fields.find((field) => field.key === "cri");

    expect(fields.map((field) => field.label)).toContain("CRI");
    expect(criField?.getValue(valid, context)).toBe("90+");
    expect(criField?.getValue(invalid, context)).toBe("");
  });

  it("does not duplicate product into description", () => {
    const fixture = fixtureSeed({
      description: "FLC220 LED (GP)",
      sourceEvidence: [
        evidence("Product", "FLC220 LED (GP)"),
        evidence("Description", "FLC220 LED (GP)"),
        evidence("Schedule Description", "50"),
        evidence("Location", "Colonnade pathway"),
      ],
    });
    const fields = fixtureTableFields([fixture]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(fields.find((field) => field.key === "product")?.getValue(fixture, context)).toBe(
      "FLC220 LED (GP)"
    );
    expect(fields.find((field) => field.key === "description")?.getValue(fixture, context)).toBe(
      ""
    );
  });

  it("does not duplicate model into description and uses model prefix hints", () => {
    const fixture = fixtureSeed({
      manufacturerRaw: null,
      manufacturerNormalized: null,
      modelNumberRaw: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      modelNumberCleanGuess: "SOL-RD-NC.T.17.120-277.WF.309.0-10V",
      description: "SOL-RD-NC.T.17.120/277.WF.309.0-10V",
      sourceEvidence: [
        evidence("Description", "SOL-RD-NC.T.17.120/277.WF.309.0-10V"),
      ],
    });
    const fields = fixtureTableFields([fixture]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(fields.find((field) => field.key === "manufacturer")?.getValue(fixture, context)).toBe(
      "Amerlux"
    );
    expect(fields.find((field) => field.key === "product")?.getValue(fixture, context)).toBe(
      'Solace 3" Shallow Round Downlight'
    );
    expect(fields.find((field) => field.key === "description")?.getValue(fixture, context)).toBe(
      ""
    );
    expect(
      fields.find((field) => field.key === "agentProductFamily")?.getValue(fixture, context)
    ).toBe("Solace");
  });

  it("does not duplicate location into description", () => {
    const fixture = fixtureSeed({
      sourceEvidence: [
        evidence("Product", "FLC220 LED (GP)"),
        evidence("Description", "Colonnade pathway"),
        evidence("Location", "Colonnade pathway"),
      ],
    });
    const fields = fixtureTableFields([fixture]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };

    expect(fields.find((field) => field.key === "location")?.getValue(fixture, context)).toBe(
      "Colonnade pathway"
    );
    expect(fields.find((field) => field.key === "description")?.getValue(fixture, context)).toBe(
      ""
    );
  });

  it("hides blank location and resolved model from essential columns", () => {
    const blank = fixtureSeed({
      sourceEvidence: [],
    });
    const located = fixtureSeed({
      fixtureId: "located",
      sourceEvidence: [evidence("Location", "Lobby")],
    });
    const resolved = {
      fixtureId: "fixture-1",
      tag: "L1",
      status: "resolved",
      manufacturer: "WE-EF",
      finalModelNumber: "139-2512-BK",
      modelNumberRaw: "139-2512",
      unresolvedPlaceholders: [],
      specSheetSegments: [],
      resolvedAttributes: {},
      unresolvedAttributes: {},
      confidenceScore: 0.85,
      confidenceLabel: "high",
      evidence: [],
      rejectedSources: [],
      searchAttempts: [],
      nextActions: [],
    } satisfies ResolvedFixture;

    expect(buildFixtureSeedEssentialColumnVisibility([blank]).location).toBe(false);
    expect(buildFixtureSeedEssentialColumnVisibility([blank]).agentResolvedModel).toBe(false);
    expect(buildFixtureSeedEssentialColumnVisibility([located]).location).toBe(true);
    expect(
      buildFixtureSeedEssentialColumnVisibility([blank], {
        modelConfigureResults: [resolved],
      }).agentResolvedModel
    ).toBe(true);
  });

  it("hides numeric-only remarks instead of creating a noisy column", () => {
    const fixture = fixtureSeed({
      technicalAttributes: {
        remarks: "0",
      },
      sourceEvidence: [evidence("Remarks", "100")],
    });

    const labels = fixtureTableFields([fixture]).map((field) => field.label);

    expect(labels).not.toContain("Remarks");
  });

  it("hides bid notes when note evidence is only wattage", () => {
    const fixture = fixtureSeed({
      technicalAttributes: {
        wattage: "42W",
      },
      sourceEvidence: [evidence("Note", "42W")],
    });

    const labels = fixtureTableFields([fixture]).map((field) => field.label);

    expect(labels).toContain("Wattage");
    expect(labels).not.toContain("Bid notes");
  });

  it("shows bid pricing columns when bid fixtures carry commercial values", () => {
    const fixture = fixtureSeed({
      technicalAttributes: {
        [BID_FIXTURE_TABLE_ROW_KIND_KEY]: BID_FIXTURE_TABLE_ROW_KIND_BID,
        bidUnitPrice: "£1,142.30",
        bidTax: "£228.46",
        bidExtendedPrice: "£1,142.30",
        bidTotal: "£1,370.76",
        bidLeadTime: "6 weeks",
        bidAlternate: "No",
      },
    });
    const fields = fixtureTableFields([fixture]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map(),
    };
    const visibility = buildFixtureSeedEssentialColumnVisibility([fixture]);

    expect(fields.map((field) => field.label)).toEqual(
      expect.arrayContaining([
        "Unit price",
        "Tax",
        "Ext total",
        "Total",
        "Lead time",
        "Alternate",
      ])
    );
    expect(fields.find((field) => field.key === "bidUnitPrice")?.getValue(fixture, context)).toBe(
      "£1,142.30"
    );
    expect(fields.find((field) => field.key === "bidTax")?.getValue(fixture, context)).toBe(
      "£228.46"
    );
    expect(fields.find((field) => field.key === "bidExtendedPrice")?.getValue(fixture, context)).toBe(
      "£1,142.30"
    );
    expect(fields.find((field) => field.key === "bidTotal")?.getValue(fixture, context)).toBe(
      "£1,370.76"
    );
    expect(fields.find((field) => field.key === "bidLeadTime")?.getValue(fixture, context)).toBe(
      "6 weeks"
    );
    expect(fields.find((field) => field.key === "bidAlternate")?.getValue(fixture, context)).toBe(
      "No"
    );
    expect(visibility.bidUnitPrice).toBe(true);
    expect(visibility.bidTax).toBe(true);
    expect(visibility.bidExtendedPrice).toBe(true);
    expect(visibility.bidTotal).toBe(true);
    expect(visibility.bidLeadTime).toBe(true);
  });

  it("keeps bid pricing columns available even when a bid row has blank prices", () => {
    const fixture = fixtureSeed({
      technicalAttributes: {
        [BID_FIXTURE_TABLE_ROW_KIND_KEY]: BID_FIXTURE_TABLE_ROW_KIND_BID,
      },
    });
    const labels = fixtureTableFields([fixture]).map((field) => field.label);
    const visibility = buildFixtureSeedEssentialColumnVisibility([fixture]);

    expect(labels).toEqual(
      expect.arrayContaining([
        "Unit price",
        "Tax",
        "Ext total",
        "Total",
        "Lead time",
        "Alternate",
      ])
    );
    expect(visibility.bidUnitPrice).toBe(true);
    expect(visibility.bidTax).toBe(true);
    expect(visibility.bidExtendedPrice).toBe(true);
    expect(visibility.bidTotal).toBe(true);
    expect(visibility.bidLeadTime).toBe(true);
    expect(visibility.bidAlternate).toBe(true);
  });

  it("suppresses agent-resolved models that drop the schedule model", () => {
    const fixture = fixtureSeed({
      modelNumberRaw: "139-2990",
      modelNumberCleanGuess: "139-2990",
    });
    const model = {
      fixtureId: "fixture-1",
      tag: "L1",
      status: "resolved",
      manufacturer: "WE-EF",
      finalModelNumber: "RAL9004",
      modelNumberRaw: "139-2990",
      unresolvedPlaceholders: [],
      specSheetSegments: [],
      resolvedAttributes: {},
      unresolvedAttributes: {},
      confidenceScore: 0.85,
      confidenceLabel: "high",
      evidence: [],
      rejectedSources: [],
      searchAttempts: [],
      nextActions: [],
    } satisfies ResolvedFixture;
    const fields = fixtureTableFields([fixture]);
    const context = {
      specFindByFixtureId: new Map(),
      modelConfigureByFixtureId: new Map([[fixture.fixtureId, model]]),
    };

    expect(
      fields.find((field) => field.key === "agentResolvedModel")?.getValue(fixture, context)
    ).toBe("");
  });
});
