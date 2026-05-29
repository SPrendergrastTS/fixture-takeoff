import { describe, expect, it } from "vitest";

import {
  applyCanonicalScheduleFieldEdits,
  buildCanonicalScheduleFields,
  normalizeFixtureCandidate,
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
});
