import { describe, expect, it } from "vitest";

import {
  parseExampleSpecificationOrderingGuideFromSpecText,
  parseOrderingGuide,
  parseWeEfOrderingGuideFromSpecText,
} from "@/lib/services/spec-searcher/ordering-guide-parser";
import type { FetchedSource } from "@/lib/services/spec-searcher/types";

describe("ordering guide parser", () => {
  it("parses WE-EF FLC230 finish, CCT, and catalog options from family spec text", () => {
    const specText = `
FLC230 LED GOBO PROJECTOR
Specify product with 7 Digit product code – Finish Color.
Example: XXX-XXXX-9004 (Black)
Colors
RAL9004 RAL9016 RAL8019 RAL9007
Options
Light distribution Color temperature Nominal Watt
[GP] symmetric Gobo-Projector 2200K 36 W
2700K 3000K 4000K
Configurations
Light distribution Part ID Light source Delivered Rated input CRI
139-2987_us LED-1/36W/2200K 1980.3 lm 36 W 80
139-2989_us LED-1/36W/2700K 2321.1 lm 36 W 80
139-2991_us LED-1/36W/3000K 2341.8 lm 36 W 80
139-2993_us LED-1/36W/4000K 2509.9 lm 36 W 80
Power supply Integral [ECG] electronic driver 120V-277V. 0-10V dimmable, to be specified with order.
`;

    const guide = parseWeEfOrderingGuideFromSpecText(specText);
    expect(guide?.productFamily).toBe("FLC230");
    expect(guide?.segments.map((segment) => segment.name)).toEqual([
      "Light Distribution",
      "Catalog Number",
      "Lumens",
      "Finish",
    ]);

    expect(guide?.segments.find((segment) => segment.name === "Finish")?.allowedValues).toEqual([
      "RAL9004",
      "RAL9016",
      "RAL8019",
      "RAL9007",
      "9004",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Light Distribution")?.allowedValues).toEqual([
      "GP",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Catalog Number")?.allowedValues).toContain(
      "139-2987_us"
    );
    expect(guide?.segments.find((segment) => segment.name === "Lumens")?.allowedValues).toContain(
      "1980.3 lm"
    );
    expect(guide?.segments.find((segment) => segment.name === "Color Temperature")).toBeUndefined();
    expect(guide?.segments.find((segment) => segment.name === "Driver")).toBeUndefined();
    expect(guide?.segments.find((segment) => segment.name === "Dimming")).toBeUndefined();
  });

  it("parses Light Projects EXAMPLE SPECIFICATION segment tables", () => {
    const specText = `--- Page 1 ---
45008000 LEDSTAR1 SPOTLIGHT
EXAMPLE SPECIFICATION
45008000-927-30-2 LEDStar1 MK3 Spotlight
CABLE TYPE
0 Fixed Cable
1 IP68 Connector + Moulded Cable
LED SOURCE LUMENS / COLOUR
927 Incandescent White 2700K 90+ CRI
930 Warm White 3000K 90+ CRI
BEAM
10 10° Narrow
30 30° Medium
FINISH
1 PTFE White
2 PTFE Black
2A Black Anodised`;

    const guide = parseExampleSpecificationOrderingGuideFromSpecText(specText);
    expect(guide?.segments.map((segment) => segment.name)).toEqual([
      "Cable Type",
      "Colour",
      "Beam",
      "Finish",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Colour")?.allowedValues).toEqual([
      "927",
      "930",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Beam")?.allowedValues).toEqual([
      "10",
      "30",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Finish")?.allowedValues).toEqual(
      expect.arrayContaining(["1", "2", "2A"])
    );
  });

  it("parses tab-separated multi-column EXAMPLE SPECIFICATION tables (PDF TSV layout)", () => {
    const specText = `--- Page 1 ---
EXAMPLE SPECIFICATION
45008000-927-30-2	LEDStar1 MK3 Spotlight
CABLE TYPE	LED SOURCE LUMENS / COLOUR	BEAM	FINISH
0	Fixed Cable	927	Incandescent White 2700K	10	10° Narrow	1	PTFE White
1	IP68 Connector	930	Warm White 3000K	30	30° Medium	2	PTFE Black
2	IP68 Socket	840	Cool White 4000K	80	Indicator	2A	Black Anodised
SPOTLIGHT LED POWER`;

    const guide = parseExampleSpecificationOrderingGuideFromSpecText(specText);
    expect(guide?.segments.find((segment) => segment.name === "Cable Type")?.allowedValues).toEqual([
      "0",
      "1",
      "2",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Colour")?.allowedValues).toEqual([
      "927",
      "930",
      "840",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Beam")?.allowedValues).toEqual(
      expect.arrayContaining(["10", "30", "80"])
    );
    expect(guide?.segments.find((segment) => segment.name === "Finish")?.allowedValues).toEqual(
      expect.arrayContaining(["1", "2", "2A"])
    );
  });

  it("uses Acuity-style table tokens for a real ordering guide header row", () => {
    const source: FetchedSource = {
      url: "https://example.com/spec.pdf",
      domain: "example.com",
      title: "",
      mimeType: "application/pdf",
      text: `
Ordering Guide
Series Type Color Temperature Nominal Lumens Aperture/Trim Color Voltage Options
EVO 4WW 27/ 10/ LS MVOLT GZ1
EVO 6WW 30/ 13/ LD 120 EL
`,
      fetchedAt: new Date().toISOString(),
      fetchStatus: "ok",
      sourceType: "manufacturer_pdf",
    };

    const guide = parseOrderingGuide(source);
    expect(guide?.segments.map((segment) => segment.name)).toEqual([
      "Series",
      "Type",
      "Color Temperature",
      "Nominal Lumens",
      "Aperture/Trim Color",
      "Voltage",
      "Options",
    ]);
    expect(guide?.segments.find((segment) => segment.name === "Voltage")?.allowedValues).toEqual(
      expect.arrayContaining(["MVOLT", "120"])
    );
    expect(guide?.segments.find((segment) => segment.name === "Options")?.allowedValues).toEqual(
      expect.arrayContaining(["GZ1", "EL"])
    );
  });
});
