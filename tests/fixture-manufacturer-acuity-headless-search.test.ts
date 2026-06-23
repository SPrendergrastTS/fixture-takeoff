import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  __testing__,
  acuitySiteSearchUrl,
  browseAcuityForFixture,
  isAcuityBrandsSite,
  pickAcuitySpecSheetUrl,
} from "@/lib/services/fixtureManufacturerAcuityHeadlessSearch.service";
import {
  HEADLESS_OEM_DISCOVERY_NOTE,
  isHeadlessOemDiscovery,
} from "@/lib/services/fixtureManufacturerHeadlessDiscovery";
import { oemProductUrlPlausible } from "@/lib/services/fixtureManufacturerWeb.service";

const liveIt = process.env.RUN_LIVE_OEM_TESTS === "1" ? it : it.skip;

describe("fixtureManufacturerAcuityHeadlessSearch", () => {
  it("builds Coveo hash search URLs", () => {
    expect(acuitySiteSearchUrl("opm4")).toBe(
      "https://www.acuitybrands.com/search#q=opm4"
    );
  });

  it("prefers SPEC_SHEET getasset PDFs for the schedule family", () => {
    const urls = [
      "https://www.acuitybrands.com/api/products/getasset/peerless/366100/84bf8362/spectraldatasheet_peerless_opm4_80cri_40k.pdf?DOC_Type=Spectral_Data_Sheet",
      "https://www.acuitybrands.com/api/products/getasset/peerless/366100/246d82d0/opm4.pdf?DOC_Type=SPEC_SHEET",
      "https://www.acuitybrands.com/api/products/getasset/peerless/366100/73673c13/open-suspended-installation-instructions.pdf?DOC_Type=Installation_Instruction_Sheets",
    ];
    const picked = pickAcuitySpecSheetUrl(urls, "OPM4 LLP 16FT");
    expect(picked).toContain("DOC_Type=SPEC_SHEET");
    expect(picked).toContain("opm4.pdf");
  });

  it("detects Acuity allowed domains", () => {
    expect(
      isAcuityBrandsSite({
        allowedDomains: ["peerlesslighting.com", "acuitybrands.com"],
      })
    ).toBe(true);
    expect(
      isAcuityBrandsSite({
        allowedDomains: ["prulite.com"],
      })
    ).toBe(false);
  });

  it("flags headless discovery notes", () => {
    expect(
      isHeadlessOemDiscovery({
        notes: `${HEADLESS_OEM_DISCOVERY_NOTE} Acuity search "opm4".`,
      })
    ).toBe(true);
  });

  describe("scoreAcuitySpecUrl", () => {
    const { scoreAcuitySpecUrl } = __testing__;

    it("ranks spec sheets above spectral data", () => {
      const spec =
        "https://www.acuitybrands.com/api/products/getasset/peerless/366100/x/opm4.pdf?DOC_Type=SPEC_SHEET";
      const spectral =
        "https://www.acuitybrands.com/api/products/getasset/peerless/366100/y/spectraldatasheet_opm4.pdf?DOC_Type=Spectral_Data_Sheet";
      expect(scoreAcuitySpecUrl(spec, "opm4")).toBeGreaterThan(
        scoreAcuitySpecUrl(spectral, "opm4")
      );
    });
  });

  describe("browseAcuityForFixture integration", () => {
    let saved: string | undefined;
    beforeEach(() => {
      saved = process.env.HEADLESS_RESCUE_ENABLED;
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.HEADLESS_RESCUE_ENABLED;
      else process.env.HEADLESS_RESCUE_ENABLED = saved;
    });

    it("returns no-op when headless rescue is disabled", async () => {
      process.env.HEADLESS_RESCUE_ENABLED = "0";
      const result = await browseAcuityForFixture({
        manufacturer: "Peerless Lighting",
        scheduleModel: "OPM4 LLP 16FT",
        allowedDomains: ["acuitybrands.com"],
      });
      expect(result.productPageUrl).toBeNull();
      expect(result.reason).toMatch(/disabled|HEADLESS_RESCUE|Headless/i);
    });

    liveIt(
      "finds OPM4 Open LED Suspended via Acuity site search",
      async () => {
        process.env.HEADLESS_RESCUE_ENABLED = "1";
        const result = await browseAcuityForFixture({
          manufacturer: "Peerless Lighting",
          scheduleModel: "OPM4 LLP 16FT MSL8 80CRI 40K",
          allowedDomains: ["peerlesslighting.com", "acuitybrands.com"],
        });
        expect(result.productPageUrl).toContain("/products/detail/366100/");
        expect(result.productPageUrl?.toLowerCase()).toContain("opm4");
        expect(result.specSheetUrl).toContain("/api/products/getasset/");
        expect(result.specSheetUrl?.toLowerCase()).toContain("spec_sheet");
      },
      60_000
    );
  });
});

describe("oemProductUrlPlausible with schedule model family", () => {
  it("accepts OPM4 Acuity URL and rejects One Space Gen 2 URL for OPM4 schedule", () => {
    const model = "OPM4 LLP 16FT MSL8 80CRI 40K";
    expect(
      oemProductUrlPlausible(
        "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
        { productName: "One Space Gen 2", scheduleModel: model }
      )
    ).toBe(true);
    expect(
      oemProductUrlPlausible(
        "https://www.acuitybrands.com/products/detail/1160590/peerless/one-space-gen-2/linear-pendant",
        { productName: "One Space Gen 2", scheduleModel: model }
      )
    ).toBe(false);
  });
});
