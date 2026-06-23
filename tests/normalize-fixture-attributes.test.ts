import { describe, expect, it } from "vitest";

import {
  applyCanonicalScheduleFieldEdits,
  buildCanonicalScheduleFields,
  normalizeFixtureCandidate,
  normalizeFixtureSeedFromEvidence,
  shouldAttemptLlmNormalization,
} from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import type { FixtureCandidate } from "@/lib/services/fixture-intake/types";
import type { FixtureSeed } from "@/lib/fixture-intake/types";

function baseCandidate(overrides: Partial<FixtureCandidate> = {}): FixtureCandidate {
  return {
    id: "fx-1",
    locations: [],
    drawingRefs: [],
    technicalAttributes: {},
    contacts: [],
    images: [],
    evidence: [],
    conflicts: [],
    missingRequiredFields: [],
    confidence: 0.8,
    status: "ready_for_search",
    searchHints: [],
    ...overrides,
  };
}

describe("normalize fixture attributes", () => {
  it("parses lamp column blobs into technicalAttributes", () => {
    const normalized = normalizeFixtureCandidate(
      baseCandidate({
        tag: "L1",
        manufacturerRaw: "WE-EF",
        modelNumberRaw: "139-2512",
        description: "Colonnade pathway",
        evidence: [
          {
            field: "manufacturerRaw",
            value: "WE-EF",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "WE-EF",
            confidence: 0.9,
          },
          {
            field: "modelNumberRaw",
            value: "139-2512",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "139-2512",
            confidence: 0.9,
          },
          {
            field: "productName",
            value: "FLC220 LED (GP)",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "FLC220 LED (GP)",
            confidence: 0.9,
          },
          {
            field: "lampType",
            value:
              "Lamp type Luminaire lumens output: 1900lm Power consumptions: 42W Colour temperature 2700K Colour rendering (CRI) 80",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText:
              "Lamp type Luminaire lumens output: 1900lm Power consumptions: 42W Colour temperature 2700K Colour rendering (CRI) 80",
            confidence: 0.9,
          },
          {
            field: "location",
            value: "Colonnade pathway",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Colonnade pathway",
            confidence: 0.9,
          },
        ],
      })
    );

    expect(normalized.technicalAttributes).toMatchObject({
      lumens: "1900lm",
      wattage: "42W",
      colorTemp: "2700K",
      cri: "80",
      type: "LED",
    });
  });

  it("promotes schedule evidence field aliases into canonical technical attributes", () => {
    const normalized = normalizeFixtureCandidate(
      baseCandidate({
        tag: "L1",
        evidence: [
          {
            field: "Finish",
            value: "Black",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Finish: Black",
            confidence: 0.9,
          },
          {
            field: "Colour temperature",
            value: "2700K",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Colour temperature: 2700K",
            confidence: 0.9,
          },
          {
            field: "Colour rendering (CRI)",
            value: "80",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Colour rendering (CRI): 80",
            confidence: 0.9,
          },
          {
            field: "Power consumptions",
            value: "42W",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Power consumptions: 42W",
            confidence: 0.9,
          },
          {
            field: "Efficacy",
            value: "32 lm/W",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Efficacy: 32 lm/W",
            confidence: 0.9,
          },
          {
            field: "IP rating",
            value: "IP 66",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "IP rating: IP 66",
            confidence: 0.9,
          },
        ],
      })
    );

    expect(normalized.technicalAttributes).toMatchObject({
      colorTemp: "2700K",
      cri: "80",
      efficacy: "32 lm/W",
      environmentRating: "IP66",
      finish: "Black",
      wattage: "42W",
    });
  });

  it("promotes physical dimension evidence into canonical technical attributes", () => {
    const normalized = normalizeFixtureCandidate(
      baseCandidate({
        tag: "L10",
        evidence: [
          {
            field: "Dia",
            value: "52mm",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Dia: 52mm",
            confidence: 0.9,
          },
          {
            field: "Height:",
            value: "107mm",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Height: 107mm",
            confidence: 0.9,
          },
          {
            field: "Depth",
            value: "106mm",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Depth: 106mm",
            confidence: 0.9,
          },
          {
            field: "Cut out required",
            value: "44mm (with spring clips)",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Cut out required: 44mm (with spring clips)",
            confidence: 0.9,
          },
          {
            field: "Recess depth",
            value: "52mm",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Recess depth: 52mm",
            confidence: 0.9,
          },
          {
            field: "Spike length",
            value: "505mm",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Spike length: 505mm",
            confidence: 0.9,
          },
          {
            field: "Weight:",
            value: "0.825kg",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "Weight: 0.825kg",
            confidence: 0.9,
          },
        ],
      })
    );

    expect(normalized.technicalAttributes).toMatchObject({
      cutOutRequired: "44mm (with spring clips)",
      depth: "106mm",
      diameter: "52mm",
      height: "107mm",
      recessDepth: "52mm",
      spikeLength: "505mm",
      weight: "0.825kg",
    });
  });

  it("repairs persisted fixture seeds from saved source evidence", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L1",
      manufacturerRaw: "WE-EF",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      modelNumberCleanGuess: null,
      description: "FLC220 LED (GP)",
      quantity: null,
      technicalAttributes: { type: "LED" },
      contacts: [],
      sourceEvidence: [
        {
          id: null,
          fieldName: "Finish",
          value: "Black",
          rawText: "Finish: Black",
          sourceFile: "schedule.pdf",
          page: 1,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
      ],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    expect(normalizeFixtureSeedFromEvidence(fixture).technicalAttributes).toMatchObject({
      finish: "Black",
      type: "LED",
    });
  });

  it("canonicalizes duplicate technicalAttribute aliases already saved on a fixture seed", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L1",
      manufacturerRaw: "WE-EF",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      modelNumberCleanGuess: null,
      description: "FLC220 LED (GP)",
      quantity: null,
      technicalAttributes: {
        "Power consumptions": "42W",
        "Luminaire lumens output": "1900lm",
        "Colour rendering (CRI)": "80+",
        "IP rating": "66",
        userNotes: "Confirm finish",
      },
      contacts: [],
      sourceEvidence: [],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    const normalized = normalizeFixtureSeedFromEvidence(fixture);

    expect(normalized.technicalAttributes).toMatchObject({
      cri: "80+",
      environmentRating: "IP66",
      lumens: "1900lm",
      userNotes: "Confirm finish",
      wattage: "42W",
    });
    expect(normalized.technicalAttributes).not.toHaveProperty("Power consumptions");
    expect(normalized.technicalAttributes).not.toHaveProperty("Luminaire lumens output");
    expect(normalized.technicalAttributes).not.toHaveProperty("Colour rendering (CRI)");
    expect(normalized.technicalAttributes).not.toHaveProperty("IP rating");
  });

  it("repairs persisted fixture contacts from saved source evidence", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L10",
      manufacturerRaw: "Light Graphix",
      manufacturerNormalized: "Light Graphix",
      modelNumberRaw: "LD56",
      modelNumberCleanGuess: null,
      description: "LD56",
      quantity: null,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [
        {
          id: null,
          fieldName: "Company",
          value: "Light Graphix",
          rawText: "Company: Light Graphix",
          sourceFile: "schedule.pdf",
          page: 3,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
        {
          id: null,
          fieldName: "Contact",
          value: "Jason Goldsmid",
          rawText: "Contact: Jason Goldsmid",
          sourceFile: "schedule.pdf",
          page: 3,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
        {
          id: null,
          fieldName: "Tel. no",
          value: "+44 (0)1322 527629",
          rawText: "Tel. no: +44 (0)1322 527629",
          sourceFile: "schedule.pdf",
          page: 3,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
        {
          id: null,
          fieldName: "email",
          value: "jason@lightgraphix.biz",
          rawText: "email: jason@lightgraphix.biz",
          sourceFile: "schedule.pdf",
          page: 3,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
      ],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    expect(normalizeFixtureSeedFromEvidence(fixture).contacts).toEqual([
      {
        name: "Jason Goldsmid",
        company: "Light Graphix",
        email: "jason@lightgraphix.biz",
        phone: "+44 (0)1322 527629",
        domain: "lightgraphix.biz",
        roleGuess: "rep",
      },
    ]);
  });

  it("does not turn manufacturer-only company evidence into a contact", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L6",
      manufacturerRaw: "Zero Lighting via Inform",
      manufacturerNormalized: "Zero Lighting via Inform",
      modelNumberRaw: "3329-3-85",
      modelNumberCleanGuess: null,
      description: "Camouflage",
      quantity: null,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [
        {
          id: null,
          fieldName: "Company",
          value: "Zero Lighting via Inform",
          rawText: "Company: Zero Lighting via Inform",
          sourceFile: "schedule.pdf",
          page: 2,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
      ],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    expect(normalizeFixtureSeedFromEvidence(fixture).contacts).toEqual([]);
  });

  it("does not promote shifted metric/date remarks into remarks", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L18",
      manufacturerRaw: "LED Linear",
      manufacturerNormalized: "LED Linear",
      modelNumberRaw: "XOOLINE",
      modelNumberCleanGuess: null,
      description: "XOOLINE",
      quantity: null,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [
        {
          id: null,
          fieldName: "remarks",
          value: "42W",
          rawText: "remarks: 42W",
          sourceFile: "schedule.pdf",
          page: 5,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
        {
          id: null,
          fieldName: "remarks",
          value: "Date:23/04/2026",
          rawText: "remarks: Date:23/04/2026",
          sourceFile: "schedule.pdf",
          page: 5,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
        {
          id: null,
          fieldName: "Note",
          value: "To be mounted in architectural detail.",
          rawText: "Note: To be mounted in architectural detail.",
          sourceFile: "schedule.pdf",
          page: 5,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
      ],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    expect(normalizeFixtureSeedFromEvidence(fixture).technicalAttributes).toMatchObject({
      bidNotes: "To be mounted in architectural detail.",
    });
    expect(normalizeFixtureSeedFromEvidence(fixture).technicalAttributes).not.toHaveProperty(
      "remarks"
    );
  });

  it("normalizes verbose mounting text into concise mounting attributes", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L16",
      manufacturerRaw: "Santa & Cole",
      manufacturerNormalized: "Santa & Cole",
      modelNumberRaw: "N/A",
      modelNumberCleanGuess: null,
      description: "Wally Cestita",
      quantity: null,
      technicalAttributes: {
        mounting:
          "Control: Requires DALI2 DT8 compatibility. Alt Wall mounted decorative luminaire with an white opal glass shade.",
      },
      contacts: [],
      sourceEvidence: [
        {
          id: null,
          fieldName: "Mounting",
          value:
            "Surface mounted wall light with mounting bracket. Luminaire made of an outer shade.",
          rawText:
            "Mounting: Surface mounted wall light with mounting bracket. Luminaire made of an outer shade.",
          sourceFile: "schedule.pdf",
          page: 5,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
      ],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    expect(normalizeFixtureSeedFromEvidence(fixture).technicalAttributes.mounting).toBe(
      "Wall mount"
    );
  });

  it("builds clean canonical schedule fields for UI and search", () => {
    const fields = buildCanonicalScheduleFields({
      tag: "L1",
      manufacturerRaw: "WE-EF",
      modelNumberRaw: "139-2512",
      product: "FLC220 LED (GP)",
      description: "Colonnade pathway",
      location: "Colonnade pathway",
      technicalAttributes: {
        lumens: "1900lm",
        wattage: "42W",
        colorTemp: "2700K",
        cri: "80",
        type: "LED",
      },
    });

    expect(fields.map((field) => field.label)).toEqual([
      "Tag",
      "Manufacturer",
      "Model",
      "Product",
      "Description",
      "Location",
      "Source",
      "Wattage",
      "Lumens",
      "Color temp",
      "CRI",
    ]);
    expect(fields.find((field) => field.key === "lumens")?.value).toBe("1900lm");
    expect(fields.find((field) => field.key === "cri")?.value).toBe("80");
  });

  it("flags unresolved lamp blobs for future LLM fallback", () => {
    const needsLlm = shouldAttemptLlmNormalization({
      evidence: [
        {
          field: "lampType",
          value: "Lamp type Luminaire lumens output: 1900lm Power consumptions:",
          sourceFileId: "doc",
          sourceFileName: "schedule.pdf",
          evidenceText: "partial blob",
          confidence: 0.5,
        },
      ],
      technicalAttributes: {},
    });
    expect(needsLlm).toBe(true);
  });

  it("applies canonical field edits to fixture seeds", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L1",
      manufacturerRaw: "WE-EF",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      modelNumberCleanGuess: null,
      description: "FLC220 LED (GP)",
      quantity: null,
      technicalAttributes: { wattage: "42W", lumens: "1343lm", cri: "80", type: "LED" },
      contacts: [],
      sourceEvidence: [
        {
          id: null,
          fieldName: "productName",
          value: "FLC220 LED (GP)",
          rawText: "FLC220 LED (GP)",
          sourceFile: "schedule.pdf",
          page: 2,
          sheet: null,
          row: null,
          column: null,
          inferred: false,
          extractor: "test",
        },
      ],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    const fields = buildCanonicalScheduleFields({
      tag: fixture.tag,
      manufacturerRaw: fixture.manufacturerRaw,
      manufacturerNormalized: fixture.manufacturerNormalized,
      modelNumberRaw: fixture.modelNumberRaw,
      product: "FLC220 LED (GP)",
      description: fixture.description,
      technicalAttributes: fixture.technicalAttributes,
    });

    const updated = applyCanonicalScheduleFieldEdits(
      fixture,
      fields.map((field) =>
        field.key === "wattage" ? { ...field, value: "50W" } : field
      ),
      2
    );

    expect(updated.technicalAttributes.wattage).toBe("50W");
    expect(updated.manufacturerNormalized).toBe("WE-EF");
  });

  it("applies edited alias fields to canonical technicalAttributes", () => {
    const fixture: FixtureSeed = {
      fixtureId: "fx-1",
      tag: "L1",
      manufacturerRaw: "WE-EF",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      modelNumberCleanGuess: null,
      description: "FLC220 LED (GP)",
      quantity: null,
      technicalAttributes: {},
      contacts: [],
      sourceEvidence: [],
      confidence: { requiredFields: 1, modelConfidence: 1, quantityConfidence: 1, overall: 1 },
      status: "ready_for_search",
      searchHints: [],
    };

    const updated = normalizeFixtureSeedFromEvidence(
      applyCanonicalScheduleFieldEdits(fixture, [
        {
          key: "Power consumptions",
          label: "Power consumptions",
          value: "42W",
          source: "parsed",
        },
      ])
    );

    expect(updated.technicalAttributes.wattage).toBe("42W");
    expect(updated.technicalAttributes).not.toHaveProperty("Power consumptions");
  });
});
