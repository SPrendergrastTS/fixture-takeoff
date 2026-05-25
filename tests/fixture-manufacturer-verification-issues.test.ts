import { describe, expect, it } from "vitest";

import {
  buildManufacturerVerificationIssues,
  buildManufacturerVerificationGapSummary,
  sanitizeVerificationIssues,
  VERIFICATION_ISSUE_MAX_CHARS,
} from "@/lib/services/fixtureManufacturerVerificationIssues";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";

describe("manufacturer verification issues", () => {
  it("keeps model-mismatch issue under schema max length", () => {
    const model = "VENUS SV HP25 W825 22.5 DC MPH IP67";
    const issues = buildManufacturerVerificationIssues({
      status: "low_confidence",
      confidence: 0.5,
      hasPrimary: true,
      modelOk: false,
      hasProof: true,
      confOk: false,
      confRelaxed: false,
      scheduleModel: model,
      officialManufacturerDomain: "led-linear.com",
      productPageUrl: "https://www.led-linear.com/products/venus-family-ip67/venus-rgb-side-view-ip67-configure",
      specSheetUrl: null,
    });

    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(issue.length).toBeLessThanOrEqual(VERIFICATION_ISSUE_MAX_CHARS);
    }
  });

  it("truncates oversized issue strings with ellipsis", () => {
    const long = "x".repeat(300);
    const out = sanitizeVerificationIssues([long]);
    expect(out).toHaveLength(1);
    expect(out[0]?.length).toBe(VERIFICATION_ISSUE_MAX_CHARS);
    expect(out[0]?.endsWith("…")).toBe(true);
  });

  it("lists concrete gaps when URLs are saved but spec PDF was not read", () => {
    const enrichment: FixtureManufacturerEnrichment = {
      status: "low_confidence",
      confidence: 0.62,
      primaryDocumentUrl: "https://www.acuitybrands.com/products/detail/123",
      productPageUrl: "https://www.acuitybrands.com/products/detail/123/open-led-pendant",
      specSheetUrl: "https://www.acuitybrands.com/getasset/abc/spec.pdf",
      modelMatchOnPage: false,
      filledFields: {
        wattage: "Varies based on configuration",
      },
      unknownConfigurationItems: ["Mounting code MSL8 not confirmed on OEM page"],
    };

    const summary = buildManufacturerVerificationGapSummary(
      enrichment,
      "OPM4 LLP 16FT MSL8 80CRI 40K",
      {
        productPageUrl: enrichment.productPageUrl,
        specSheetUrl: enrichment.specSheetUrl,
      }
    );

    expect(summary.title).toBe("Low confidence (62%)");
    expect(summary.intro).toContain("62% confidence");
    expect(summary.intro).toContain("85% needed");
    expect(summary.gaps.some((g) => g.includes("Spec sheet PDF has not been read yet"))).toBe(
      true
    );
    expect(summary.gaps.some((g) => g.includes("MSL8"))).toBe(true);
    expect(summary.gaps.some((g) => g.includes("Wattage") && g.includes("configuration"))).toBe(
      true
    );
    expect(summary.actions.some((a) => a.includes("Retry lookup"))).toBe(true);
  });

  it("does not require product page URL in gap summary — spec sheet is primary", () => {
    const enrichment: FixtureManufacturerEnrichment = {
      status: "low_confidence",
      confidence: 0.9,
      officialManufacturerDomain: "acuitybrands.com",
      filledFields: { productName: "Open LED", mounting: "Pendant mount at 10'-0\" AFF" },
      modelMatchOnPage: true,
      modelConfigurationCompleteness: 0.72,
      unknownConfigurationItems: ["Mounting code MSL8 not confirmed"],
    };

    const summary = buildManufacturerVerificationGapSummary(
      enrichment,
      "OPM4 LLP 22FT MSL8 80CRI 40K",
      {}
    );

    expect(summary.gaps.some((g) => /Missing product page/i.test(g))).toBe(false);
    expect(summary.gaps.some((g) => /spec sheet PDF/i.test(g))).toBe(true);
    expect(summary.title).toBe("Need spec sheet PDF");
  });
});
