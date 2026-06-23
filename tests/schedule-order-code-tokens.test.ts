import { describe, expect, it } from "vitest";

import {
  extractWeEfCatalogCodes,
  scheduleCatalogFragmentTokens,
  scheduleModelConfigTokens,
  weEfCatalogInSpecText,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { specSheetMatchesScheduleFixture } from "@/lib/services/spec-searcher/spec-sheet-identity";
import { validateModelAgainstOrderingGuide } from "@/lib/services/spec-searcher/model-validator";

describe("schedule order code tokens", () => {
  it("keeps WE-EF catalog atomic and excludes hyphen fragments", () => {
    expect(scheduleModelConfigTokens("139-2391")).toEqual(["139-2391"]);
    expect(scheduleCatalogFragmentTokens("139-2391")).toEqual(new Set(["139", "2391"]));
    expect(scheduleModelConfigTokens("139-2391")).not.toContain("2391");
  });

  it("still splits multi-segment Light Projects order codes", () => {
    const tokens = scheduleModelConfigTokens("4531 0 00 1 0 - 927 70");
    expect(tokens).toContain("4531");
    expect(tokens).toContain("00");
    expect(tokens).toContain("927");
    expect(tokens).toContain("70");
    expect(tokens).not.toContain("139-2391");
  });

  it("detects WE-EF catalog presence with _us suffix variants", () => {
    expect(weEfCatalogInSpecText("139-2512", "Configurations\n139-2512_us LED-1/22W/3000K")).toBe(
      true
    );
    expect(weEfCatalogInSpecText("139-2391", "Configurations\n139-2503_us LED-1/22W/3000K")).toBe(
      false
    );
  });

  it("rejects WE-EF family sheet when target catalog is absent", () => {
    const flc210FamilySpec = `FLC210 LED
Configurations
139-2503_us LED-1/22W/3000K
139-2498_us LED-1/22W/2700K`;

    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2391",
        productName: "FLC210 LED",
        specText: flc210FamilySpec,
        specUrl:
          "https://api.we-ef.com/v3/public/luminaires/flc210-led-gp/pdf/flc210-led-gp.pdf?locale=en-US",
      })
    ).toBe(false);
  });

  it("accepts WE-EF family sheet when target catalog is listed", () => {
    const flc220FamilySpec = `FLC220 LED
Configurations
139-2512_us LED-1/22W/3000K
139-2247_us LED-1/22W/3000K`;

    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "139-2512",
        productName: "FLC220 LED (GP)",
        specText: flc220FamilySpec,
        specUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
      })
    ).toBe(true);
  });

  it("does not map WE-EF catalog suffix to Finish segment", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "l17",
        modelNumberRaw: "139-2391",
        technicalAttributes: { colorTemp: "2700K" },
      },
      guide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2503_us", "139-2498_us"],
            required: true,
            evidence: "Configurations",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["9004", "9016"],
            required: true,
            evidence: "Finish",
          },
          {
            name: "Color Temperature",
            position: 2,
            allowedValues: ["27K", "30K"],
            required: true,
            evidence: "CCT",
          },
        ],
      },
      sourceText: "FLC210 LED Configurations 139-2503_us 9004 27K",
    });

    expect(validation.segments.find((segment) => segment.segment === "Finish")?.status).not.toBe(
      "conflict"
    );
    expect(
      validation.segments.find((segment) => segment.segment === "Catalog Number")?.status
    ).toBe("conflict");
    expect(extractWeEfCatalogCodes("139-2391")).toEqual(["139-2391"]);
  });

  it("does not map Light Projects product-family token to Finish", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "l4a",
        modelNumberRaw: "4531 0 00 1 0 - 927 70",
      },
      guide: {
        segments: [
          {
            name: "Colour",
            position: 0,
            allowedValues: ["927", "930"],
            required: true,
            evidence: "Colour",
          },
          {
            name: "Beam",
            position: 1,
            allowedValues: ["20", "35", "70"],
            required: true,
            evidence: "Beam",
          },
          {
            name: "Finish",
            position: 2,
            allowedValues: ["1", "2", "3", "2A", "5"],
            required: true,
            evidence: "Finish",
          },
        ],
      },
      sourceText: "LEDStar Mini 4531 927 70 Finish 1 2 3 2A 5",
    });

    const finish = validation.segments.find((segment) => segment.segment === "Finish");
    expect(validation.segments.find((segment) => segment.segment === "Colour")).toMatchObject({
      status: "confirmed",
      resolvedToken: "927",
    });
    expect(validation.segments.find((segment) => segment.segment === "Beam")).toMatchObject({
      status: "confirmed",
      resolvedToken: "70",
    });
    expect(finish).toMatchObject({
      status: "unresolved",
      resolvedToken: "__FINISH_UNKNOWN__",
    });
    expect(validation.finalTokens).not.toContain("4531");
  });
});
