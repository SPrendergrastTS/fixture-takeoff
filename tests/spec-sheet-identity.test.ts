import { describe, expect, it } from "vitest";

import {
  hasOrderingGuideSignals,
  hasUsableSpecSheetText,
  isSiblingLuminaireFamilySpecSheet,
  isSupplementaryAccessorySpecSheet,
  rankLightProjectsDirectUrlGuesses,
  scoreLightProjectsSpecUrlForSchedule,
  specSheetMatchesScheduleFixture,
} from "@/lib/services/spec-searcher/spec-sheet-identity";
import { lightProjectsDirectUrlGuesses } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";

describe("spec sheet identity", () => {
  it("rejects LEDSTAR1 spotlight sheet for 4531 mini schedule", () => {
    const ledstar1Spec = `45008000 LEDSTAR1 SPOTLIGHT
EXAMPLE SPECIFICATION
45008000-927-30-2 LEDStar1 MK3 Spotlight
CABLE TYPE
0 Fixed Cable
927 Incandescent White 2700K`;

    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "4531 0 00 1 0 - 927 70",
        productName: "LEDSTAR Mini spotlight",
        specText: ledstar1Spec,
        specUrl: "https://designlightprojects.co.uk/downloads/specs/LEDStar1_Spot-.pdf",
      })
    ).toBe(false);
  });

  it("rejects mini accessories sheet for 4531 schedule", () => {
    const accessoriesSpec = `247-2000 LEDStar Ultimate Mini Accessories
HALF TUBE COWL
LEDStar Mini Spotlight Half Tube Cowl
247-2030-f
FULL TUBE COWL
MOUNT TUBE
EYELID COWL
FINISH
1 PTFC White RAL 9016
2 PTFC Black RAL 9005`;

    expect(
      isSupplementaryAccessorySpecSheet(
        accessoriesSpec,
        "https://designlightprojects.co.uk/downloads/specs/247-2000-LEDStar-Ultimate-Mini-Accessories-Specsheet-4.2.26.pdf"
      )
    ).toBe(true);
    expect(hasOrderingGuideSignals(accessoriesSpec)).toBe(false);
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "4531 0 00 1 0 - 927 70",
        productName: "LEDSTAR Mini spotlight",
        specText: accessoriesSpec,
        specUrl:
          "https://designlightprojects.co.uk/downloads/specs/247-2000-LEDStar-Ultimate-Mini-Accessories-Specsheet-4.2.26.pdf",
      })
    ).toBe(false);
  });

  it("rejects accessories URL when PDF text extraction is empty", () => {
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "4531 0 00 1 0 - 927 70",
        productName: "LEDSTAR Mini spotlight",
        specText: "",
        specUrl:
          "https://designlightprojects.co.uk/downloads/specs/247-2000-LEDStar-Ultimate-Mini-Accessories-Specsheet-4.2.26.pdf",
      })
    ).toBe(false);
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "4531 0 00 1 0 - 927 70",
        productName: "LEDSTAR Mini spotlight",
        specText: "",
        specUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
      })
    ).toBe(true);
  });

  it("accepts a full spec sheet that includes an accessories section", () => {
    const fullSpec = `Specification Sheet Lumenfacade Max Continuous Run
LFM-CR
WHITE AND STATIC COLORS
Project Name Qty
Type Catalog / Part Number
Photometric Summary
The Lumenfacade Max Continuous Run supplies clean white light.
Optical Accessories
LV: Radial Louver
VS: Visor
SH: Shield`;

    expect(
      isSupplementaryAccessorySpecSheet(
        fullSpec,
        "https://storage.googleapis.com/lumenpulse-medias/prod/document/products-5547-specsheet-fullspecsheet-na-en-imperial.pdf"
      )
    ).toBe(false);
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "LFM-CR",
        productName: "Lumenfacade Max Continuous Run",
        specText: fullSpec,
        specUrl:
          "https://storage.googleapis.com/lumenpulse-medias/prod/document/products-5547-specsheet-fullspecsheet-na-en-imperial.pdf",
      })
    ).toBe(true);
  });

  it("rejects FLC230 family sheet for FLC220 / 139-2512 schedule", () => {
    const flc230Spec = `FLC230 LED GOBO PROJECTOR
139-2987_us FLC230 LED GOBO PROJECTOR
WE-EF LIGHTING USA, LLC
Configurations
139-2987_us LED-1/36W/2200K
Specify product with 7 Digit product code`;

    expect(
      isSiblingLuminaireFamilySpecSheet({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: flc230Spec,
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc230/pdf/flc230.pdf",
      })
    ).toBe(true);
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: flc230Spec,
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc230/pdf/flc230.pdf",
      })
    ).toBe(false);
  });

  it("rejects FLC230 PDF URL-only match for FLC220 schedule", () => {
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: "",
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc230/pdf/flc230.pdf",
      })
    ).toBe(false);
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: "",
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf",
      })
    ).toBe(true);
  });

  it("rejects FLC220 family sheet when schedule catalog is not listed in PDF", () => {
    const flc220FamilySpec = `FLC220 LED
WE-EF LIGHTING USA, LLC
Configurations
139-2247_us LED-1/22W/3000K
139-2001_us LED-1/22W/2700K`;

    expect(
      isSiblingLuminaireFamilySpecSheet({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: flc220FamilySpec,
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
      })
    ).toBe(false);
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: flc220FamilySpec,
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
      })
    ).toBe(false);
  });

  it("accepts FLC220 family sheet for FLC220 schedule", () => {
    const flc220Spec = `FLC220 LED (GP)
139-2512 FLC220 LED family
WE-EF LIGHTING
Configurations
139-2512 LED-1/22W/3000K`;

    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: flc220Spec,
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf",
      })
    ).toBe(true);
  });

  it("accepts mini spot sheet for 4531 schedule", () => {
    const miniSpec = `4531 LEDSTAR Mini spotlight
EXAMPLE SPECIFICATION
45310001092770
CABLE TYPE
0 Fixed Cable
927 Incandescent White 2700K`;

    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "4531 0 00 1 0 - 927 70",
        productName: "LEDSTAR Mini spotlight",
        specText: miniSpec,
        specUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
      })
    ).toBe(true);
  });

  it("rejects empty PDF text without a PDF-like URL", () => {
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "12007306D30",
        productName: "Surface mount",
        specText: "",
        specUrl: "https://www.linealight.com/en/products/missing-product",
      })
    ).toBe(false);
  });

  it("rejects blank PDF sources for found status", () => {
    expect(
      hasUsableSpecSheetText({
        fetchStatus: "ok",
        mimeType: "application/pdf",
        pdfText: "",
        text: "",
      })
    ).toBe(false);
    expect(
      hasUsableSpecSheetText({
        fetchStatus: "ok",
        mimeType: "application/pdf",
        pdfText: "FLC220 LED\n139-2512\nConfigurations\n139-2512 LED-1/22W/3000K",
        text: "FLC220 LED\n139-2512\nConfigurations\n139-2512 LED-1/22W/3000K",
      })
    ).toBe(true);
  });

  it("ranks model-specific PDF above LEDSTAR1 sibling sheet", () => {
    const urls = lightProjectsDirectUrlGuesses(
      "LEDSTAR Mini spotlight",
      "4531 0 00 1 0 - 927 70"
    );
    expect(urls.some((url) => /LEDStar1/i.test(url))).toBe(false);

    const ranked = rankLightProjectsDirectUrlGuesses(
      urls,
      "LEDSTAR Mini spotlight",
      "4531 0 00 1 0 - 927 70"
    );
    expect(ranked[0]).toMatch(/4531000|453100010927|lp-ms-12/);
    expect(scoreLightProjectsSpecUrlForSchedule(ranked[0]!, "4531 0 00 1 0 - 927 70")).toBeGreaterThan(
      scoreLightProjectsSpecUrlForSchedule(
        "https://designlightprojects.co.uk/downloads/specs/LEDStar1_Spot-.pdf",
        "4531 0 00 1 0 - 927 70"
      )
    );
  });
});
