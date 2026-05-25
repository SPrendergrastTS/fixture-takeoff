import { describe, expect, it } from "vitest";

import {
  parseOrderingGuideColumnsFromSpecText,
  parseEvoConfigurationGuideColumnsFromSpecText,
  defaultOrderingGuideColumnsForSchedule,
  EVO_CONFIGURATION_GUIDE_COLUMNS,
  isNonOrderingSpecPdfText,
  assessModelConfiguration,
} from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import {
  applyFinalizedOrderCodeFromGuide,
  buildOrderCodeGuideBreakdown,
  isEvoConfigurationGuideColumns,
  tokenMatchesGuideColumn,
} from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import { isLikelySpecDocumentUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";

describe("fixtureManufacturerOrderCodeGuide", () => {
  it("builds EVO configuration rows in finish / voltage / driver / options order", () => {
    const enrichment = {
      status: "incomplete",
      confidence: 0.67,
      modelConfigurationCompleteness: 0.67,
      confirmedConfigurationSegments: ["LS", "MVOLT", "EVO"],
      unconfirmedConfigurationSegments: ["GZ1"],
    } as FixtureManufacturerEnrichment;

    const breakdown = buildOrderCodeGuideBreakdown(
      "EVO 40/25 6AR LS MVOLT GZ1",
      enrichment
    );

    expect(breakdown?.rows.map((row) => row.guideKey)).toEqual([
      "Finish",
      "Voltage",
      "Driver",
      "Options",
    ]);
    expect(breakdown?.rows.find((r) => r.guideKey === "Finish")).toMatchObject({
      scheduleValue: "LS",
      isBlank: false,
    });
    expect(breakdown?.rows.find((r) => r.guideKey === "Voltage")).toMatchObject({
      scheduleValue: "MVOLT",
      isBlank: false,
    });
    expect(breakdown?.rows.find((r) => r.guideKey === "Driver")).toMatchObject({
      scheduleValue: "",
      isBlank: true,
    });
    expect(breakdown?.rows.find((r) => r.guideKey === "Options")).toMatchObject({
      scheduleValue: "GZ1",
      status: "unknown",
    });
    expect(breakdown?.finalizedModel).toBe("LS MVOLT (Driver) GZ1");
  });

  it("replaces stale EVO guide columns with the catalog configuration bar", () => {
    const enrichment = {
      status: "incomplete",
      confidence: 0.67,
      modelConfigurationCompleteness: 0.67,
      orderingGuideColumns: [
        "Distribution",
        "Color Temperature",
        "Options",
        "Series",
        "Mounting",
      ],
      confirmedConfigurationSegments: ["LS", "MVOLT", "EVO"],
      unconfirmedConfigurationSegments: ["GZ1"],
    } as FixtureManufacturerEnrichment;

    const breakdown = buildOrderCodeGuideBreakdown(
      "EVO 40/25 6AR LS MVOLT GZ1",
      enrichment
    );

    expect(breakdown?.rows.map((row) => row.guideKey)).toEqual([
      "Finish",
      "Voltage",
      "Driver",
      "Options",
    ]);
    expect(breakdown?.rows.find((r) => r.guideKey === "Options")).toMatchObject({
      scheduleValue: "GZ1",
    });
  });

  it("builds series-level guide rows when explicitly persisted", () => {
    const enrichment = {
      status: "incomplete",
      confidence: 0.86,
      modelConfigurationCompleteness: 0.86,
      orderingGuideColumns: [
        "Series",
        "Type",
        "Color Temperature",
        "Nominal Lumens",
        "Aperture/Trim Color",
        "Voltage",
        "Options",
      ],
      confirmedConfigurationSegments: ["EVO", "40/25", "6AR", "LS", "MVOLT"],
      unconfirmedConfigurationSegments: ["GZ1"],
    } as FixtureManufacturerEnrichment;

    const breakdown = buildOrderCodeGuideBreakdown(
      "OPM4 40/25 6AR LS MVOLT GZ1",
      enrichment
    );

    expect(breakdown?.rows.map((row) => row.guideKey)).toEqual([
      "Series",
      "Type",
      "Color Temperature",
      "Nominal Lumens",
      "Aperture/Trim Color",
      "Voltage",
      "Options",
    ]);
  });

  it("parses Gotham EVO catalog configuration headers from spec text", () => {
    const specText = `
EVO LED LENSED WALLWASH
Evo Distributions
finish voltage driver options
LS 120 blank EL
`;
    expect(parseEvoConfigurationGuideColumnsFromSpecText(specText)).toEqual([
      "Finish",
      "Voltage",
      "Driver",
      "Options",
    ]);
    expect(parseOrderingGuideColumnsFromSpecText(specText)).toEqual([
      "Finish",
      "Voltage",
      "Driver",
      "Options",
    ]);
  });

  it("parses series ordering-guide headers when no configuration bar is present", () => {
    const specText = `
EVO LED OPEN WALLWASH
Ordering Guide
Series Type Color Temperature Nominal Lumens Aperture/Trim Color Voltage Options
EVO 4WW 27/ 10/
`;
    expect(parseOrderingGuideColumnsFromSpecText(specText)).toEqual([
      "Series",
      "Type",
      "Color Temperature",
      "Nominal Lumens",
      "Aperture/Trim Color",
      "Voltage",
      "Options",
    ]);
  });

  it("uses EVO configuration defaults when spec headers were not persisted", () => {
    expect(defaultOrderingGuideColumnsForSchedule("EVO 40/25 6AR")).toEqual([
      ...EVO_CONFIGURATION_GUIDE_COLUMNS,
    ]);
    expect(isEvoConfigurationGuideColumns(EVO_CONFIGURATION_GUIDE_COLUMNS)).toBe(true);
    const breakdown = buildOrderCodeGuideBreakdown("EVO 40/25 6AR LS MVOLT GZ1", {
      status: "incomplete",
      confidence: 0.67,
      modelConfigurationCompleteness: 0.67,
    } as FixtureManufacturerEnrichment);
    expect(breakdown?.rows.some((r) => r.guideKey === "Driver" && r.isBlank)).toBe(true);
  });

  it("flags unmatched configurable segments during assessment", () => {
    const specText = `
EVO LED OPEN WALLWASH
4WW 6WW 8WW 27/ 30/ MVOLT 120 277
`;
    const assessment = assessModelConfiguration({
      scheduleModel: "EVO 40/25 6AR LS MVOLT GZ1",
      specText,
      catalogEval: {
        tier: "configurable",
        acceptForEnrichment: true,
        gapTokens: [],
        oemCandidate: null,
      },
    });

    expect(assessment.reviewSegments.length).toBeGreaterThan(0);
    expect(assessment.reviewSegments).toContain("6AR");
  });

  it("maps tokens to guide columns", () => {
    expect(tokenMatchesGuideColumn("LS", "Finish")).toBe(true);
    expect(tokenMatchesGuideColumn("MVOLT", "Voltage")).toBe(true);
    expect(tokenMatchesGuideColumn("ECOS3", "Driver")).toBe(true);
    expect(tokenMatchesGuideColumn("6AR", "Type")).toBe(true);
    expect(tokenMatchesGuideColumn("40/25", "Nominal Lumens")).toBe(true);
    expect(tokenMatchesGuideColumn("GZ1", "Options")).toBe(true);
    expect(tokenMatchesGuideColumn("LS", "Options")).toBe(false);
  });

  it("persists resolvedModel with (guide key) placeholders for blank guide columns", () => {
    const base = {
      status: "incomplete",
      confidence: 0.67,
      modelConfigurationCompleteness: 0.67,
      orderingGuideColumns: [...EVO_CONFIGURATION_GUIDE_COLUMNS],
      confirmedConfigurationSegments: ["LS", "MVOLT"],
    } as FixtureManufacturerEnrichment;

    const finalized = applyFinalizedOrderCodeFromGuide(base, "EVO 40/25 6AR LS MVOLT GZ1");
    expect(finalized).toBe("LS MVOLT (Driver) GZ1");
    expect(base.resolvedModel).toBe("LS MVOLT (Driver) GZ1");
  });

  it("does not treat spectral data PDFs as spec-sheet ordering guides", () => {
    const spectralText = `
Spectral Data Report
Peerless Lighting
Series OPM4
CCT 80CRI
LM-79-08 TEST REPORT
Spectral Flux Graph
Chromaticity Coordinates
Melanopic Ratio
OPM4 LLP 22FT MSL8 80CRI 40K
`;
    expect(isNonOrderingSpecPdfText(spectralText)).toBe(true);
    expect(
      assessModelConfiguration({
        scheduleModel: "OPM4 LLP 22FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1",
        specText: spectralText,
        catalogEval: {
          tier: "configurable",
          acceptForEnrichment: true,
          gapTokens: [],
          oemCandidate: null,
        },
      }).completeness
    ).toBe(0);

    const spectralUrl =
      "https://www.acuitybrands.com/api/products/getasset/peerless/366100/x/spectraldatasheet_opm4.pdf?DOC_Type=Spectral_Data_Sheet";
    expect(isLikelySpecDocumentUrl(spectralUrl)).toBe(false);

    const breakdown = buildOrderCodeGuideBreakdown(
      "OPM4 LLP 22FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1",
      {
        status: "incomplete",
        confidence: 0.89,
        specSheetUrl: spectralUrl,
        modelConfigurationCompleteness: 0.89,
        orderingGuideColumns: [
          "Series",
          "Length",
          "Distribution",
          "Source",
          "CRI",
          "Color Temperature",
          "Mounting",
          "Voltage",
          "Options",
        ],
        confirmedConfigurationSegments: ["OPM4", "22FT", "LLP", "MSL8", "80CRI", "40K", "277"],
        unconfirmedConfigurationSegments: ["I910LMF"],
      } as FixtureManufacturerEnrichment
    );
    expect(breakdown).toBeNull();
  });
});
