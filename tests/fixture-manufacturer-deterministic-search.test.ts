import { describe, expect, it } from "vitest";

import {
  parseSitemapLocUrls,
  prudentialDirectSpecUrlGuesses,
  prudentialScheduleFamilyTokens,
  pruliteProductSlugsFromModel,
  lightProjectsProductSlugsFromContext,
  lightProjectsDirectUrlGuesses,
  rankManufacturerProductUrlCandidates,
  scoreProductUrlForTokens,
} from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { isManufacturerSearchResultsUrl } from "@/lib/services/fixtureManufacturerWeb.service";

describe("fixtureManufacturerDeterministicSearch", () => {
  it("parses sitemap loc URLs", () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url><loc>https://www.we-ef.com/us/products/projectors/flc220-led</loc></url>
      <url><loc>https://www.we-ef.com/en/contact</loc></url>
    </urlset>`;
    expect(parseSitemapLocUrls(xml)).toEqual([
      "https://www.we-ef.com/us/products/projectors/flc220-led",
      "https://www.we-ef.com/en/contact",
    ]);
  });

  it("scores product URLs by model tokens", () => {
    const url =
      "https://www.led-linear.com/products/venus-family-ip67/venus-white-side-view-ip67/7/configure";
    const score = scoreProductUrlForTokens(url, ["VENUS", "IP67", "HP25"]);
    expect(score).toBeGreaterThanOrEqual(5);
  });

  it("maps Prudential BPR04 schedule codes to BPRO4 family tokens", () => {
    expect(prudentialScheduleFamilyTokens("BPR04-REC-FLSH-LED4")).toEqual(
      expect.arrayContaining(["BPRO4", "BionicPro4"])
    );
    expect(pruliteProductSlugsFromModel("BPR04-REC-FLSH-LED4")).toContain("biopro4");
  });

  it("maps BPRO4/BPRO5 schedule prefixes (common on drawings) to family tokens", () => {
    expect(prudentialScheduleFamilyTokens("BPRO4-REC FLSH LED4 SO R20")).toEqual(
      expect.arrayContaining(["BPRO4", "BionicPro4"])
    );
    expect(prudentialScheduleFamilyTokens("BPRO5-LIN FLSH LED4 SO/LO R20")).toEqual(
      expect.arrayContaining(["BPRO5", "bpro5"])
    );
    expect(pruliteProductSlugsFromModel("BPRO5-LIN FLSH LED4 SO/LO R20")).toContain("bpro5");
  });

  it("prefers biopro4 slug for recessed BPR04 and bpro4-per for perimeter", () => {
    expect(pruliteProductSlugsFromModel("BPR04-PER-FLSH")).toContain("bpro4-per");
    expect(pruliteProductSlugsFromModel("P43-PSTD")).toContain("p43-d1w");
  });

  it("maps P43-PSTD schedule to perimeter spec PDF", () => {
    const urls = prudentialDirectSpecUrlGuesses(
      "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW SC X3B UNV DM01"
    );
    expect(urls[0]).toContain("P43_Perimeter_LED_Spec.pdf");
  });

  it("maps Light Projects minispot descriptions to product-range slugs", () => {
    expect(lightProjectsProductSlugsFromContext("LEDSTAR Minispotlight", null)).toContain(
      "light-projects-mini-spot"
    );
  });

  it("builds direct Light Projects product and spec PDF URLs from schedule model", () => {
    const urls = lightProjectsDirectUrlGuesses(
      "LEDSTAR Mini spotlight",
      "4531 0 00 1 0 - 927 70"
    );
    expect(urls).toContain(
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/"
    );
    expect(urls.some((url) => url.includes("453100010927"))).toBe(true);
    expect(urls).toContain(
      "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf"
    );
  });

  it("returns ranked Light Projects candidates without relying on live fetch", async () => {
    const site = {
      manufacturer: "Light Projects",
      officialDomain: "designlightprojects.co.uk",
      allowedDomains: ["designlightprojects.co.uk", "lightprojects.co.uk"],
      confidence: 0.85,
    };
    const line = {
      tag: "L4B",
      manufacturer: "Light Projects",
      model: "4531 0 00 1 0 - 927 70",
      catalogNumber: null,
      productName: "LEDSTAR Mini spotlight",
      description: "LEDSTAR Mini spotlight",
      scheduleDescription: "LEDSTAR Mini spotlight",
    };
    const urls = await rankManufacturerProductUrlCandidates(line, site);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.some((url) => url.includes("light-projects-mini-spot"))).toBe(true);
  });

  it("penalizes OEM site search result URLs", () => {
    const searchUrl =
      "https://lightprojects.co.uk/products/?search=LEDSTARMinispotlight&product_orderby=default";
    const productUrl =
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/";
    const searchScore = scoreProductUrlForTokens(searchUrl, ["LEDSTAR", "Minispotlight"]);
    const productScore = scoreProductUrlForTokens(productUrl, ["LEDSTAR", "Minispotlight"]);
    expect(searchScore).toBeLessThan(productScore);
    expect(isManufacturerSearchResultsUrl(searchUrl)).toBe(true);
    expect(isManufacturerSearchResultsUrl(productUrl)).toBe(false);
  });
});
