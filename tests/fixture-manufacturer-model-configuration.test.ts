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
    expect(detectOrderingGuidePageNumbers(specText)[0]).toBe(1);
  });

  it("prefers page 1 segment tables over drivers/accessories on page 2 (Light Projects style)", () => {
    const specText = `--- Page 1 ---
45008000 LEDSTAR1 SPOTLIGHT
Technical Details
EXAMPLE SPECIFICATION
45008000-927-30-2 LEDStar1 MK3 Spotlight, Fixed 3m Cable, High CRI, Incandescent White 2700K, 30° Beam Angle, PTFE Black RAL 9011 Finish
CABLE TYPE
0 Fixed Cable
1 IP68 Connector + Moulded Cable
LED SOURCE LUMENS / COLOUR
927 Incandescent White 2700K 90+ CRI
BEAM
10 10° Narrow
30 30° Medium
FINISH
1 PTFE White
2 PTFE Black
Product code example 4503800 - 0 - 927 - 30 - 2
--- Page 2 ---
DRIVERS
421836-1050-50
ACCESSORIES
Half Tube Cowl 421836-HTC-50
FACTORY FITTED OPTIONS
Tree Strap 421836-TS-50`;

    const pages = detectOrderingGuidePageNumbers(specText);
    expect(pages[0]).toBe(1);
    expect(pages).not.toContain(2);
  });

  it("always picks EXAMPLE SPECIFICATION page even when page 2 scores higher on accessories", () => {
    const specText = `--- Page 1 ---
EXAMPLE SPECIFICATION
45008000-927-30-2
CABLE TYPE
0 Fixed Cable
BEAM
30 30° Medium
FINISH
2 PTFE Black
--- Page 2 ---
DRIVERS
421836-1050-50
ACCESSORIES
Half Tube Cowl
FACTORY FITTED OPTIONS
Tree Strap`;

    expect(detectOrderingGuidePageNumbers(specText)).toEqual([1]);
  });

  it("prefers WE-EF configuration tables over generic product-code narrative", () => {
    const specText = `--- Page 2 ---
Specify product with 7 Digit product code – Finish Color.
Example: XXX-XXXX-9004 (Black)
--- Page 4 ---
Options
Light distribution Color temperature Nominal Watt
[GP] symmetric Gobo-Projector 2200K 36 W
--- Page 5 ---
Configurations
Light distribution Part ID Light source Delivered Rated input CRI
139-2987_us LED-1/36W/2200K 1980.3 lm 36 W 80
139-2989_us LED-1/36W/2700K 2321.1 lm 36 W 80`;

    const pages = detectOrderingGuidePageNumbers(specText);
    expect(pages[0]).toBe(5);
    expect(pages).toContain(4);
    expect(pages).not.toContain(2);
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
