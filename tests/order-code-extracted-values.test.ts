import { describe, expect, it } from "vitest";

import {
  pdfExtractedValuesForOrderCode,
  type PdfExtractedOrderCodeValues,
} from "@/lib/fixture-intake/order-code-extracted-values";
import type { FixtureSeed } from "@/lib/fixture-intake/types";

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

function values(input: PdfExtractedOrderCodeValues): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, value.value])
  );
}

describe("pdfExtractedValuesForOrderCode", () => {
  it("exposes normalized fixture attributes under common OEM order-code segment names", () => {
    const out = pdfExtractedValuesForOrderCode(
      fixtureSeed({
        technicalAttributes: {
          wattage: "4.5W",
          voltage: "24V",
          mounting: "Surface",
          diameter: "52mm",
          cri: "80+",
          environmentRating: "IP66",
          control: "DALI",
          accessories: "Pattern gobos",
        },
      })
    );

    expect(values(out)).toMatchObject({
      Wattage: "4.5W",
      Voltage: "24V",
      Mounting: "Surface",
      Diameter: "52mm",
      CRI: "80+",
      "IP Rating": "IP66",
      Control: "DALI",
      Accessories: "Pattern gobos",
    });
  });

  it("prefers direct PDF evidence before technical-attribute fallbacks", () => {
    const out = pdfExtractedValuesForOrderCode(
      fixtureSeed({
        technicalAttributes: {
          beamAngle: "30 deg",
        },
        sourceEvidence: [
          {
            id: "ev-1",
            fieldName: "Beam angle",
            value: "25 deg",
            rawText: "Beam angle: 25 deg",
            sourceFile: "schedule.pdf",
            page: 1,
            sheet: null,
            row: null,
            column: null,
            inferred: false,
            extractor: "test",
          },
        ],
      })
    );

    expect(out.Beam).toEqual({ label: "Beam angle", value: "25 deg" });
  });
});
