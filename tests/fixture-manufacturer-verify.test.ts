import { describe, it, expect } from "vitest";

import { runVerificationChecksSync } from "@/lib/services/fixtureManufacturerVerify.service";
import { officialManufacturerSiteSchema } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function mkLine(overrides: Partial<FixtureScheduleLineDraft> = {}): FixtureScheduleLineDraft {
  return {
    tag: "L5",
    quantity: 1,
    manufacturer: "Light Projects",
    productName: "Spot Big",
    model: "LP-SB-12",
    manufacturerEnrichment: {
      status: "verified",
      confidence: 0.95,
      officialManufacturerDomain: "designlightprojects.co.uk",
      productPageUrl:
        "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/",
      specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-sb-12.pdf",
      modelMatchOnPage: true,
    },
    ...overrides,
  } as FixtureScheduleLineDraft;
}

const site = officialManufacturerSiteSchema.parse({
  manufacturer: "Light Projects",
  officialDomain: "designlightprojects.co.uk",
  allowedDomains: ["designlightprojects.co.uk"],
  homepageUrl: "https://designlightprojects.co.uk/",
  confidence: 0.95,
});

describe("runVerificationChecksSync (Phase D)", () => {
  it("keeps verified status when all checks pass", () => {
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line: mkLine() }],
      site,
    });
    expect(result.demotions[0].demoted).toBe(false);
    expect(result.fixtures[0].line.manufacturerEnrichment?.status).toBe("verified");
  });

  it("demotes when model is not on document and proof text doesn't include it", () => {
    const line = mkLine({
      model: "ZZZ-9999",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        officialManufacturerDomain: "designlightprojects.co.uk",
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/",
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-sb-12.pdf",
        modelMatchOnPage: true,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
      proofTextByTag: { L5: "Cubit Pro 4548" },
    });
    expect(result.demotions[0].demoted).toBe(true);
    expect(result.demotions[0].reasons.join(" ")).toMatch(/ZZZ-9999/);
    expect(result.fixtures[0].line.manufacturerEnrichment?.status).toBe("low_confidence");
    expect(result.fixtures[0].line.manufacturerEnrichment?.verificationIssues?.[0]).toMatch(
      /Cross-check failed/
    );
  });

  it("demotes when product name shares no token with proof or URLs", () => {
    const line = mkLine({
      productName: "Marble Bollard Reflector",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        officialManufacturerDomain: "designlightprojects.co.uk",
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/",
        specSheetUrl: null,
        modelMatchOnPage: false,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
      proofTextByTag: { L5: "LP-SB-12 spot light" },
    });
    expect(result.demotions[0].demoted).toBe(true);
    expect(result.demotions[0].reasons.join(" ")).toMatch(/product name/i);
  });

  it("demotes when saved URL is on a different domain than allowedDomains", () => {
    const line = mkLine({
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        officialManufacturerDomain: "designlightprojects.co.uk",
        productPageUrl: "https://amazon.com/dp/B07Z6FAKE",
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-sb-12.pdf",
        modelMatchOnPage: true,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
      proofTextByTag: { L5: "Light Projects LP-SB-12 Spot Big" },
    });
    expect(result.demotions[0].demoted).toBe(true);
    expect(result.demotions[0].reasons.join(" ")).toMatch(/amazon\.com/);
  });

  it("does not run on non-verified rows", () => {
    const line = mkLine({
      manufacturerEnrichment: {
        status: "low_confidence",
        confidence: 0.5,
        officialManufacturerDomain: "designlightprojects.co.uk",
        productPageUrl: "https://amazon.com/dp/B07Z6FAKE",
        specSheetUrl: null,
        modelMatchOnPage: false,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
    });
    // Status should be unchanged
    expect(result.fixtures[0].line.manufacturerEnrichment?.status).toBe("low_confidence");
  });

  it("collects multiple failure reasons in verificationIssues", () => {
    const line = mkLine({
      productName: "Unrelated Thing",
      model: "MISSING-MODEL",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        officialManufacturerDomain: "designlightprojects.co.uk",
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/",
        specSheetUrl: null,
        modelMatchOnPage: false,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
      proofTextByTag: { L5: "lp-sb-12 product page" },
    });
    expect(result.demotions[0].demoted).toBe(true);
    const issues = result.fixtures[0].line.manufacturerEnrichment?.verificationIssues ?? [];
    expect(issues.length).toBeGreaterThanOrEqual(2);
  });

  it("accepts resolvedModel token match when raw schedule model uses spaces", () => {
    const line = mkLine({
      model: "4531 0 00 1 0 - 927",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        officialManufacturerDomain: "designlightprojects.co.uk",
        resolvedModel: "453100010927",
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/",
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/453100010927.pdf",
        modelMatchOnPage: true,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
      proofTextByTag: { L5: "Order code 453100010927 Spot Big" },
    });
    expect(result.demotions[0].demoted).toBe(false);
  });

  it("skips model demotion for configurable rows with guide proof", () => {
    const line = mkLine({
      model: "OPM4 LLP 16FT MSL8 80CRI 40K",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        officialManufacturerDomain: "designlightprojects.co.uk",
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/",
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/opm4.pdf",
        modelMatchOnPage: true,
        proofGuideImageStoredFileIds: ["guide-1"],
        modelConfigurationCompleteness: 0.75,
      },
    });
    const result = runVerificationChecksSync({
      fixtures: [{ index: 0, line }],
      site,
      proofTextByTag: { L5: "Unrelated product page text" },
    });
    expect(result.demotions[0].demoted).toBe(false);
  });
});
