import { describe, expect, it } from "vitest";

import {
  assessModelConfiguration,
  detectOrderingGuidePageNumbers,
  isModelConfigurationIncomplete,
  MODEL_CONFIG_INCOMPLETE_THRESHOLD,
} from "@/lib/services/fixtureManufacturerModelConfiguration.service";

describe("fixtureManufacturerModelConfiguration", () => {
  it("detects ordering guide on page 1 of typical spec text", () => {
    const specText = `--- Page 1 ---
Catalog Number Configuration Guide
OPM4  LLP  16FT  MSL8
--- Page 2 ---
Photometric data`;
    expect(detectOrderingGuidePageNumbers(specText)).toContain(1);
  });

  it("scores partial configuration above incomplete threshold", () => {
    const specText = `--- Page 1 ---
Model Number / Ordering Guide
OPM4 LLP 16FT 80CRI 40K 277V
`;
    const assessment = assessModelConfiguration({
      scheduleModel: "OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 277",
      specText,
      catalogEval: {
        tier: "configurable",
        acceptForEnrichment: true,
        gapTokens: ["MSL8", "I910LMF"],
        oemCandidate: null,
      },
    });

    expect(assessment.completeness).toBeGreaterThanOrEqual(MODEL_CONFIG_INCOMPLETE_THRESHOLD);
    expect(assessment.reviewSegments).toEqual(["MSL8", "I910LMF"]);
    expect(isModelConfigurationIncomplete(assessment)).toBe(true);
  });

  it("treats fully matched tokens as complete", () => {
    const specText = `--- Page 1 ---
Ordering guide
OPM4 LLP 16FT MSL8 80CRI 40K 277
`;
    const assessment = assessModelConfiguration({
      scheduleModel: "OPM4 LLP 16FT MSL8 80CRI 40K 277",
      specText,
    });

    expect(assessment.completeness).toBe(1);
    expect(isModelConfigurationIncomplete(assessment)).toBe(false);
  });
});
