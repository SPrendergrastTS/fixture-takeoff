import { describe, expect, it } from "vitest";

import {
  parseSitemapLocUrls,
  prudentialScheduleFamilyTokens,
  pruliteProductSlugsFromModel,
  scoreProductUrlForTokens,
} from "@/lib/services/fixtureManufacturerDeterministicSearch.service";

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
});
