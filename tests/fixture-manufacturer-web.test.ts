import { describe, it, expect } from "vitest";

import {
  discoverSpecSheetPdfUrlFromHtml,
  allowedDomainsForBrand,
  catalogSearchQueryVariants,
  isAllowedManufacturerHost,
  isOfficialManufacturerHost,
  isResellerHostname,
  lookupKnownManufacturerDomain,
  manufacturerDomainGuess,
  modelSearchTokens,
  oemSiteSearchQueries,
  productNameSearchQueries,
  oemProductUrlPlausible,
  normalizeManufacturerKey,
  registrableDomain,
  resolveOfficialManufacturerDomainHint,
  isInvalidOfficialDomainHint,
  isConfiguredCatalogOnManufacturerDocument,
  evaluateCatalogOnManufacturerDocument,
  isExactCatalogOnManufacturerDocument,
  isManufacturerConfiguratorUrl,
  inferModelMatchFromText,
  isManufacturerHtmlErrorPage,
  isLikelySpecDocumentUrl,
  coerceManufacturerSearchDocumentUrls,
  normalizeAcuityBrandsCatalogUrl,
  normalizeWeEfSpecSheetPdfUrl,
  scheduleModelConfigTokens,
  scheduleModelHasPlaceholder,
  sniffImageMime,
  urlPathSearchTokens,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  hasManufacturerSpecSheetUrl,
  mergeSearchWithOfficialSite,
  normalizeManufacturerDocExtractionResult,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { pickBestSearch } from "@/lib/services/procurementAgent/navigate";
import {
  applyManufacturerEnrichmentToLine,
  enrichmentAllowsGapFill,
  enrichmentAllowsProductNameFill,
} from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { productFamilyNameFromPageTitle } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  buildManufacturerVerificationIssues,
  snapshotManufacturerVerification,
  verificationProofSummaryForEnrichment,
} from "@/lib/services/fixtureManufacturerVerificationIssues";
import { proofCaptureTargetUrls } from "@/lib/services/fixtureManufacturerProofCapture.service";
import {
  collectScheduleExtraFieldKeys,
  hasFilledFieldValues,
  listScheduleExtraFieldGaps,
  listScheduleSpecGaps,
  listScheduleSpecGapsAfterFill,
  mergeFilledExtraFields,
  mergeFilledFields,
  mergeOemAdditionalFields,
} from "@/lib/services/fixtureScheduleManufacturerGaps";

describe("fixtureManufacturerWeb", () => {
  it("blocks known reseller hosts", () => {
    expect(isResellerHostname("www.graybar.com")).toBe(true);
    expect(isResellerHostname("amazon.com")).toBe(true);
  });

  it("accepts official manufacturer subdomains", () => {
    expect(isOfficialManufacturerHost("products.peerlesslighting.com", "peerlesslighting.com")).toBe(
      true
    );
    expect(isOfficialManufacturerHost("graybar.com", "peerlesslighting.com")).toBe(false);
  });

  it("guesses known manufacturer domains from name", () => {
    expect(lookupKnownManufacturerDomain("Peerless Lighting")).toBe("peerlesslighting.com");
    expect(manufacturerDomainGuess("Peerless Lighting")).toBe("peerlesslighting.com");
    expect(lookupKnownManufacturerDomain("Prudential Lighting")).toBe("prulite.com");
    expect(
      isAllowedManufacturerHost(
        "www.prulite.com",
        allowedDomainsForBrand("Prudential Lighting", "prulite.com")
      )
    ).toBe(true);
    expect(
      isAllowedManufacturerHost(
        "prudentiallighting.com",
        allowedDomainsForBrand("Prudential Lighting", "prulite.com")
      )
    ).toBe(true);
  });

  it("normalizes manufacturer keys for grouping", () => {
    expect(normalizeManufacturerKey("  PEERLESS   LIGHTING ")).toBe("peerless lighting");
  });

  it("allows Acuity corporate catalog for Peerless and Gotham", () => {
    expect(
      isAllowedManufacturerHost(
        "www.acuitybrands.com",
        allowedDomainsForBrand("Peerless Lighting", "peerlesslighting.com")
      )
    ).toBe(true);
    expect(
      isAllowedManufacturerHost(
        "www.acuitybrands.com",
        allowedDomainsForBrand("Gotham Lighting", "gothamlighting.com")
      )
    ).toBe(true);
  });

  it("parses registrable domains for international suffixes", () => {
    expect(registrableDomain("www.lightprojects.co.uk")).toBe("lightprojects.co.uk");
    expect(registrableDomain("products.peerlesslighting.com")).toBe("peerlesslighting.com");
    expect(isInvalidOfficialDomainHint("co.uk")).toBe(true);
    expect(isInvalidOfficialDomainHint("lightprojects.co.uk")).toBe(false);
  });

  it("repairs truncated co.uk hint from product URLs", () => {
    const hint = resolveOfficialManufacturerDomainHint({
      officialManufacturerDomain: "co.uk",
      productPageUrl: "https://lightprojects.co.uk/product-ranges/foo",
      specSheetUrl: null,
    });
    expect(hint).toBe("lightprojects.co.uk");
  });

  it("extracts model search tokens from long schedule strings", () => {
    const tokens = modelSearchTokens("OPM4 LLP 22FT MS");
    expect(tokens).toContain("OPM4");
    expect(tokens).toContain("LLP");
  });

  it("prioritizes family prefix before full order code for OEM site search", () => {
    const full = "OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1/";
    const queries = oemSiteSearchQueries(full, "One Space Gen 2");
    expect(queries[0]).toBe("OPM4");
    expect(queries).toContain("LLP");
    const fullIdx = queries.findIndex((q) => q.includes("MSL8"));
    expect(fullIdx).toBeGreaterThan(0);
    expect(queries.indexOf("OPM4")).toBeLessThan(fullIdx);
    expect(queries).toContain("One Space Gen 2");
  });

  it("includes dashless and compact catalog variants in OEM site search", () => {
    const queries = oemSiteSearchQueries("139-2512", "FLC220 LED");
    expect(queries).toContain("1392512");
    expect(queries).toContain("139-2512");
    expect(queries.some((q) => q.includes("FLC220"))).toBe(true);
    expect(catalogSearchQueryVariants("139-2512")).toEqual(
      expect.arrayContaining(["139-2512", "1392512", "139 2512"])
    );
  });

  it("prioritizes Peerless OPM4 synonyms when schedule says OFM (common drawing typo)", () => {
    const model = "OFM-LLP-22FT-MSL8-80CRI-40K-ID10-MT-MVOLT-DARK-ZT-277-DOT-FI";
    const queries = oemSiteSearchQueries(model, "22FT LED Linear Pendant");
    expect(queries[0]).toBe("OFM");
    expect(queries).toContain("OPM4");
    expect(queries).toContain("LLP");
    expect(queries).toContain("22FT");
    expect(queries.indexOf("OPM4")).toBeLessThan(queries.length - 1);

    const url =
      "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended";
    expect(
      oemProductUrlPlausible(url, {
        productName: "22FT LED Linear Pendant",
        scheduleModel: model,
      })
    ).toBe(true);
  });

  it("builds product name search queries from series labels", () => {
    const queries = productNameSearchQueries("One Space Gen 2 Linear Pendant");
    expect(queries[0]).toBe("One Space Gen 2 Linear Pendant");
    expect(queries).toContain("One Space");
    expect(queries.some((q) => /one space gen/i.test(q))).toBe(true);
  });

  it("rejects Acuity URLs whose slug does not match the OEM product family name", () => {
    expect(
      oemProductUrlPlausible(
        "https://www.acuitybrands.com/products/detail/123/peerless/one-space-gen-2/linear-pendant",
        { productName: "One Space Gen 2", scheduleModel: "OPM4 LLP 16FT" }
      )
    ).toBe(false);
    expect(
      oemProductUrlPlausible(
        "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
        { productName: "One Space Gen 2", scheduleModel: "OPM4 LLP 16FT" }
      )
    ).toBe(true);
  });

  it("rejects HTML when sniffing image bytes", () => {
    expect(sniffImageMime(Buffer.from("<!DOCTYPE html><html>"))).toBeNull();
    expect(
      sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0, 0, 0, 0, 0, 0]))
    ).toBe("image/jpeg");
  });

  it("ignores XXX placeholders when tokenizing model strings", () => {
    const tokens = modelSearchTokens("VENUS SV W825 XXX DC IP67");
    expect(tokens).not.toContain("XXX");
    expect(tokens.some((t) => /VENUS|W825|IP67/i.test(t))).toBe(true);
  });

  it("ignores trailing slash when tokenizing model strings", () => {
    const tokens = modelSearchTokens("OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1/");
    expect(tokens[0]).not.toMatch(/\/$/);
    expect(tokens).toContain("OPM4");
  });

  it("requires exact catalog on OEM document — family name alone is not a match", () => {
    const specText =
      "FLC220 LED (GP) Luminaire family. Ordering guide: see catalog tables. Contact WE-EF.";
    expect(isExactCatalogOnManufacturerDocument("139-2512", specText)).toBe(false);
    expect(inferModelMatchFromText("FLC220", specText)).toBe(true);
  });

  it("accepts exact order code on spec sheet text", () => {
    const specText =
      "FLC220 LED ordering guide\nCatalog number 139-2512 — 22W, IP66, black finish.";
    expect(isExactCatalogOnManufacturerDocument("139-2512", specText)).toBe(true);
  });

  it("matches compact catalog variant without dash", () => {
    expect(isExactCatalogOnManufacturerDocument("139-2512", "Order code 1392512 valid")).toBe(true);
  });

  it("detects schedule model placeholders", () => {
    expect(scheduleModelHasPlaceholder("VENUS XXX HP25")).toBe(true);
    expect(scheduleModelHasPlaceholder("VENUS SV HP25 W825")).toBe(false);
  });

  it("recognizes OEM configurator URLs", () => {
    expect(
      isManufacturerConfiguratorUrl(
        "https://www.led-linear.com/products/venus-family-ip67/venus-white-side-view-ip67/7/configure"
      )
    ).toBe(true);
    expect(
      isManufacturerConfiguratorUrl(
        "https://www.led-linear.com/products/venus-family-ip67/lighting-source/static-white/category/7"
      )
    ).toBe(true);
    expect(isManufacturerConfiguratorUrl("https://www.we-ef.com/products/flc220-led")).toBe(false);
  });

  it("validates configurator catalog via schedule option codes + URL path", () => {
    const model = "VENUS SV HP25 W825 22.5 DC MPH IP67";
    const url =
      "https://www.led-linear.com/products/venus-family-ip67/venus-white-side-view-ip67/7/configure";
    expect(urlPathSearchTokens(url)).toEqual(
      expect.arrayContaining(["venus", "white", "side", "view", "ip67"])
    );
    expect(scheduleModelConfigTokens(model).length).toBeGreaterThanOrEqual(6);
    expect(
      isConfiguredCatalogOnManufacturerDocument(model, [url], "Venus family IP67 configure page")
    ).toBe(true);
  });

  it("still rejects family-only match on static spec sheets", () => {
    const specText =
      "FLC220 LED (GP) Luminaire family. Ordering guide: see catalog tables. Contact WE-EF.";
    expect(
      isConfiguredCatalogOnManufacturerDocument("139-2512", [null], specText)
    ).toBe(false);
  });

  it("accepts near catalog match when most config tokens match with ≤2 gaps", () => {
    const model = "4531 00 001 927 70";
    const specText =
      "LEDSTAR ordering guide\n4532 00 001 927 70 — 2700K 700lm\n4531 series mini spotlight";
    const evaluation = evaluateCatalogOnManufacturerDocument(model, [null], specText);
    expect(evaluation.acceptForEnrichment).toBe(true);
    expect(["exact", "near"]).toContain(evaluation.tier);
  });

  it("accepts fuzzy-equivalent catalog codes on spec text", () => {
    const evaluation = evaluateCatalogOnManufacturerDocument(
      "4531-0-001-0-927-70",
      [null],
      "Order code 4531 0 001 0 927 70 valid for LEDSTAR Mini"
    );
    expect(evaluation.acceptForEnrichment).toBe(true);
  });

  it("rejects catalog match when too many segments are missing", () => {
    const model = "VENUS SV HP25 W825 22.5 DC MPH IP67";
    const specText = "Generic LED product family overview — contact sales.";
    const evaluation = evaluateCatalogOnManufacturerDocument(model, [null], specText);
    expect(evaluation.acceptForEnrichment).toBe(false);
  });

  it("accepts configurable OPM4 order codes grounded in spec sheet text", () => {
    const model = "OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1";
    const specText = [
      "Open LED Suspended OPM4",
      "Ordering guide — select length, distribution, CRI, color temperature, lumen package.",
      "OPM4 LLP 16FT MSL8 80CRI 40K",
      "277V 0-10V dimming",
      "Pendant mount at 10'-0\" AFF to bottom of fixture",
      "Lumen packages I910LMF and 810LMF per foot",
      "x".repeat(900),
    ].join("\n");
    const evaluation = evaluateCatalogOnManufacturerDocument(
      model,
      [
        "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
      ],
      specText
    );
    expect(evaluation.tier).toBe("configurable");
    expect(evaluation.acceptForEnrichment).toBe(true);
    expect(evaluation.gapTokens.length).toBeGreaterThan(0);
  });
});

describe("manufacturer spec sheet candidate probing", () => {
  it("detects spec sheet URL presence", () => {
    expect(hasManufacturerSpecSheetUrl(null)).toBe(false);
    expect(
      hasManufacturerSpecSheetUrl({
        officialManufacturerDomain: "we-ef.com",
        productPageUrl: "https://we-ef.com/products/flc220",
        specSheetUrl: null,
        productImageUrl: null,
        confidence: 0.7,
        modelMatchOnPage: false,
        filledFields: {},
        notes: null,
        rejectionReason: null,
      })
    ).toBe(false);
    expect(
      hasManufacturerSpecSheetUrl({
        officialManufacturerDomain: "we-ef.com",
        productPageUrl: "https://we-ef.com/products/flc220",
        specSheetUrl: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220.pdf",
        productImageUrl: null,
        confidence: 0.9,
        modelMatchOnPage: true,
        filledFields: {},
        notes: null,
        rejectionReason: null,
      })
    ).toBe(true);
  });

  it("prefers search results with spec sheet over product page only", () => {
    const productOnly = {
      officialManufacturerDomain: "peerlesslighting.com",
      productPageUrl: "https://www.acuitybrands.com/products/detail/123/wrong-product",
      specSheetUrl: null,
      productImageUrl: null,
      confidence: 0.92,
      modelMatchOnPage: true,
      filledFields: {},
      notes: null,
      rejectionReason: null,
    };
    const withSpec = {
      ...productOnly,
      productPageUrl: "https://www.acuitybrands.com/products/detail/366100/peerless/open",
      specSheetUrl: "https://img.acuitybrands.com/catalog/opm4.pdf",
      confidence: 0.75,
    };
    expect(pickBestSearch(productOnly, withSpec)).toBe(withSpec);
    expect(pickBestSearch(withSpec, productOnly)).toBe(withSpec);
  });
});

describe("mergeSearchWithOfficialSite", () => {
  it("uses resolved site domain when AI returns a reseller domain", () => {
    const merged = mergeSearchWithOfficialSite(
      {
        officialManufacturerDomain: "graybar.com",
        productPageUrl: "https://www.peerlesslighting.com/products/foo",
        specSheetUrl: null,
        productImageUrl: null,
        confidence: 0.5,
        modelMatchOnPage: true,
        filledFields: {},
        notes: null,
        rejectionReason: null,
      },
      {
        manufacturer: "Peerless Lighting",
        officialDomain: "peerlesslighting.com",
        allowedDomains: ["peerlesslighting.com", "acuitybrands.com"],
        homepageUrl: "https://www.peerlesslighting.com/",
        confidence: 0.95,
        notes: null,
      }
    );
    expect(merged.officialManufacturerDomain).toBe("peerlesslighting.com");
  });

  it("keeps brand site as official domain when AI returns Acuity catalog URLs", () => {
    const merged = mergeSearchWithOfficialSite(
      {
        officialManufacturerDomain: "acuitybrands.com",
        productPageUrl:
          "https://www.acuitybrands.com/products/detail/663821/gotham-lighting/evo-4-downlight",
        specSheetUrl: null,
        productImageUrl: null,
        confidence: 0.9,
        modelMatchOnPage: true,
        filledFields: { wattage: "28 W" },
        notes: null,
        rejectionReason: null,
      },
      {
        manufacturer: "Gotham Lighting",
        officialDomain: "gothamlighting.com",
        allowedDomains: ["gothamlighting.com", "acuitybrands.com"],
        homepageUrl: "https://www.gothamlighting.com/",
        confidence: 0.95,
        notes: null,
      }
    );
    expect(merged.officialManufacturerDomain).toBe("gothamlighting.com");
    expect(merged.productPageUrl).toContain("acuitybrands.com");
  });

  it("never produces NaN confidence when site confidence is absent", () => {
    const merged = mergeSearchWithOfficialSite(
      {
        officialManufacturerDomain: "stoanelighting.com",
        productPageUrl: null,
        specSheetUrl: "https://www.stoanelighting.com/variant/report/123",
        productImageUrl: null,
        confidence: 0.92,
        modelMatchOnPage: true,
        filledFields: {},
        notes: null,
        rejectionReason: null,
      },
      {
        manufacturer: "Stoane Lighting",
        officialDomain: "stoanelighting.com",
        allowedDomains: ["stoanelighting.com"],
        confidence: undefined as unknown as number,
        notes: null,
      }
    );
    expect(Number.isFinite(merged.confidence)).toBe(true);
    expect(merged.confidence).toBe(0.92);
  });
});

describe("applyManufacturerEnrichmentToLine", () => {
  it("fills empty schedule fields from manufacturer filledFields without overwriting", () => {
    const line = {
      tag: "L2A",
      quantity: 1,
      manufacturer: "Peerless",
      model: "LC6",
      wattage: null,
      lumens: null,
    };
    const enrichment = {
      status: "verified" as const,
      confidence: 0.9,
      filledFields: { wattage: "15W", lumens: "1200 lm" },
      primaryDocumentUrl: "https://peerlesslighting.com/spec.pdf",
      proofImageStoredFileId: "abc",
      proofPageStoredFileId: "def",
      modelMatchOnPage: true,
    };
    expect(enrichmentAllowsGapFill(enrichment)).toBe(true);
    const enriched = applyManufacturerEnrichmentToLine(line, enrichment);
    expect(enriched.wattage).toBe("15W");
    expect(enriched.lumens).toBe("1200 lm");
    expect(enriched.model).toBe("LC6");
  });

  it("fills gaps when near-match on spec sheet with model on page", () => {
    const line = {
      tag: "L4A",
      quantity: 1,
      manufacturer: "Light Projects",
      model: "4531 0 001 0 927 70",
      wattage: null,
    };
    const enrichment = {
      status: "low_confidence" as const,
      confidence: 0.78,
      filledFields: { wattage: "7W" },
      specSheetUrl: "https://lightprojects.co.uk/spec.pdf",
      primaryDocumentUrl: "https://lightprojects.co.uk/spec.pdf",
      modelMatchOnPage: true,
      unknownConfigurationItems: ["Catalog segment unconfirmed: 927"],
    };
    expect(enrichmentAllowsGapFill(enrichment)).toBe(true);
    const enriched = applyManufacturerEnrichmentToLine(line, enrichment);
    expect(enriched.wattage).toBe("7W");
  });

  it("fills gaps only when verified with exact model match on page", () => {
    const line = {
      tag: "L3A",
      quantity: 2,
      manufacturer: "Gotham",
      model: "GRT8",
      voltage: null,
    };
    const enrichment = {
      status: "low_confidence" as const,
      confidence: 0.72,
      filledFields: { voltage: "277V" },
      primaryDocumentUrl: "https://gothamlighting.com/products/grt8",
      modelMatchOnPage: false,
    };
    expect(enrichmentAllowsGapFill(enrichment)).toBe(false);
    const enriched = applyManufacturerEnrichmentToLine(line, enrichment);
    expect(enriched.voltage).toBeNull();
  });

  it("rejects gap fill when verified but model not exact on OEM document", () => {
    const enrichment = {
      status: "verified" as const,
      confidence: 0.9,
      filledFields: { wattage: "22W" },
      primaryDocumentUrl: "https://www.we-ef.com/products/flc220",
      modelMatchOnPage: false,
    };
    expect(enrichmentAllowsGapFill(enrichment)).toBe(false);
  });

  it("does not overwrite populated schedule fields", () => {
    const line = {
      tag: "L1A",
      quantity: 1,
      manufacturer: "Peerless",
      model: "LC6",
      wattage: "12W",
    };
    const enriched = applyManufacturerEnrichmentToLine(line, {
      status: "verified",
      confidence: 0.95,
      filledFields: { wattage: "15W" },
      primaryDocumentUrl: "https://peerlesslighting.com/spec.pdf",
    });
    expect(enriched.wattage).toBe("12W");
  });

  it("fills missing productName from manufacturer web search when model is on schedule", () => {
    const line = {
      tag: "E7-1",
      quantity: 1,
      manufacturer: "WE-EF",
      model: "139-2512",
      productName: null,
    };
    const enrichment = {
      status: "verified" as const,
      confidence: 0.9,
      filledFields: { productName: "FLC220 LED (GP)" },
      primaryDocumentUrl: "https://www.we-ef.com/products/flc220",
      modelMatchOnPage: true,
    };
    expect(enrichmentAllowsProductNameFill(enrichment)).toBe(true);
    const enriched = applyManufacturerEnrichmentToLine(line, enrichment);
    expect(enriched.productName).toBe("FLC220 LED (GP)");
    expect(enriched.model).toBe("139-2512");
  });

  it("allows productName fill at low confidence when model matches on page", () => {
    const enrichment = {
      status: "low_confidence" as const,
      confidence: 0.78,
      filledFields: { productName: "OPM4 Pendant" },
      productPageUrl: "https://peerlesslighting.com/products/opm4",
      primaryDocumentUrl: "https://peerlesslighting.com/products/opm4",
      modelMatchOnPage: true,
    };
    expect(enrichmentAllowsGapFill(enrichment)).toBe(false);
    expect(enrichmentAllowsProductNameFill(enrichment)).toBe(true);
  });

  it("does not overwrite schedule productName with OEM fill", () => {
    const line = {
      tag: "E7-2",
      quantity: 1,
      manufacturer: "WE-EF",
      model: "139-2512",
      productName: "Schedule Name",
    };
    const enriched = applyManufacturerEnrichmentToLine(line, {
      status: "verified",
      confidence: 0.9,
      filledFields: { productName: "OEM Name" },
      primaryDocumentUrl: "https://www.we-ef.com/products/flc220",
      modelMatchOnPage: true,
    });
    expect(enriched.productName).toBe("Schedule Name");
  });

  it("merges OEM extra fields into canonical columns without overwriting schedule values", () => {
    const line = {
      tag: "L8",
      quantity: 1,
      manufacturer: "WE-EF",
      model: "139-2512",
      extraFields: {
        "IP rating": "IP65",
      },
    };
    const enriched = applyManufacturerEnrichmentToLine(line, {
      status: "verified",
      confidence: 0.95,
      modelMatchOnPage: true,
      primaryDocumentUrl: "https://www.we-ef.com/spec.pdf",
      filledExtraFields: {
        IP: "IP66",
        "Colour rendering (CRI)": "90",
      },
    });

    expect(enriched.extraFields).toEqual({
      IP: "IP65",
      CRI: "90",
    });
  });

  it("allows gap fill when OEM only found additional technical fields", () => {
    const line = {
      tag: "L9",
      quantity: 1,
      manufacturer: "WE-EF",
      model: "139-2512",
    };
    const enrichment = {
      status: "verified" as const,
      confidence: 0.95,
      modelMatchOnPage: true,
      primaryDocumentUrl: "https://www.we-ef.com/spec.pdf",
      oemAdditionalFields: {
        "IP rating": "IP 66",
        "Beam angle": "25 deg",
      },
    };

    expect(enrichmentAllowsGapFill(enrichment)).toBe(true);
    const enriched = applyManufacturerEnrichmentToLine(line, enrichment);
    expect(enriched.extraFields).toEqual({
      Beam: "25 deg",
      IP: "IP66",
    });
  });
});

describe("proofCaptureTargetUrls", () => {
  it("prefers spec sheet before product page", () => {
    const spec = "https://img.acuitybrands.com/catalog/opm4.pdf";
    const product = "https://www.acuitybrands.com/products/detail/366100/peerless/open";
    expect(proofCaptureTargetUrls(spec, product)).toEqual([spec, product]);
  });

  it("uses product page only when no spec", () => {
    const product = "https://www.acuitybrands.com/products/detail/366100/peerless/open";
    expect(proofCaptureTargetUrls(null, product)).toEqual([product]);
  });
});

describe("manufacturer verification issues", () => {
  it("reports missing proof when URLs exist but no capture", () => {
    const enrichment = {
      status: "low_confidence" as const,
      confidence: 0.95,
      officialManufacturerDomain: "acuitybrands.com",
      productPageUrl: "https://www.acuitybrands.com/products/detail/366100/peerless/open",
      specSheetUrl: "https://img.acuitybrands.com/public-assets/catalog/366100/opm4.pdf",
      primaryDocumentUrl: "https://img.acuitybrands.com/public-assets/catalog/366100/opm4.pdf",
      modelMatchOnPage: true,
    };
    const issues = buildManufacturerVerificationIssues({
      ...snapshotManufacturerVerification(enrichment, "OPM4 LLP 22FT"),
      proofCaptureOutcome: "failed",
      proofCaptureTargetUrl: enrichment.productPageUrl,
    });
    expect(issues.some((i) => i.includes("Proof capture failed"))).toBe(true);
  });

  it("summarizes proof for verified rows with spec pdf", () => {
    const summary = verificationProofSummaryForEnrichment(
      {
        status: "verified",
        confidence: 0.9,
        specSheetUrl: "https://img.acuitybrands.com/catalog/opm4.pdf",
        productPageUrl: "https://www.acuitybrands.com/products/detail/366100/peerless/open",
        proofPageUrl: "https://img.acuitybrands.com/catalog/opm4.pdf",
        modelMatchOnPage: true,
      },
      "OPM4"
    );
    expect(summary.some((s) => s.includes("Spec sheet PDF"))).toBe(true);
    expect(summary.some((s) => s.includes("model #"))).toBe(true);
  });

  it("returns empty issues when verified", () => {
    const enrichment = {
      status: "verified" as const,
      confidence: 0.95,
      primaryDocumentUrl: "https://example.com/spec.pdf",
      proofPageStoredFileId: "file-1",
      modelMatchOnPage: true,
    };
    expect(
      buildManufacturerVerificationIssues(
        snapshotManufacturerVerification(enrichment, "OPM4")
      )
    ).toEqual([]);
  });
});

describe("schedule extra field gaps", () => {
  it("collects extra keys across rows and lists empty columns", () => {
    const lines = [
      { extraFields: { CRI: "80", "IP Rating": "" } },
      { extraFields: { "IP Rating": "65" } },
    ];
    const keys = collectScheduleExtraFieldKeys(lines);
    expect(keys).toEqual(["CRI", "IP"]);

    const gaps = listScheduleExtraFieldGaps(
      { extraFields: { CRI: "", "IP Rating": "" } },
      keys
    );
    expect(gaps).toEqual(["CRI", "IP"]);

    const merged = mergeFilledExtraFields(undefined, { CRI: "90" });
    const after = listScheduleExtraFieldGaps(
      { extraFields: { CRI: "" } },
      keys,
      merged
    );
    expect(after).not.toContain("CRI");
    expect(after).toContain("IP");
  });

  it("canonicalizes synonymous filled extra fields", () => {
    const merged = mergeFilledExtraFields(
      { "IP rating": "IP 65" },
      { IP: "IP66", "Colour rendering (CRI)": "90", Productname: "EVO" }
    );

    expect(merged).toEqual({
      IP: "IP66",
      CRI: "90",
    });

    const gaps = listScheduleExtraFieldGaps(
      { extraFields: { "Ingress protection": "" } },
      ["IP", "CRI"],
      merged
    );
    expect(gaps).toEqual([]);
  });

  it("counts OEM-only additional fields as filled manufacturer data", () => {
    const additional = mergeOemAdditionalFields(undefined, {
      "IP rating": "IP 66",
      Productname: "duplicate identity",
    });

    expect(additional).toEqual({ IP: "IP66" });
    expect(hasFilledFieldValues(undefined, undefined, additional)).toBe(true);
  });
});

describe("manufacturer document extraction normalization", () => {
  it("matches returned extra fields by canonical concept instead of exact spelling", () => {
    const normalized = normalizeManufacturerDocExtractionResult(
      {
        filledExtraFields: {
          IP: "IP 66",
        },
        additionalTechnicalFields: {
          "Beam angle": "25 deg",
          Voltage: "277V",
          Productname: "FLC220 LED",
          "Colour rendering (CRI)": "90",
        },
      },
      ["IP rating", "Beam"]
    );

    expect(normalized.filled).toMatchObject({
      productName: "FLC220 LED",
      voltage: "277V",
    });
    expect(normalized.filledExtra).toEqual({
      "IP rating": "IP66",
      Beam: "25 deg",
    });
    expect(normalized.oemAdditional).toEqual({
      CRI: "90",
    });
  });
});

describe("schedule spec gaps after manufacturer fill", () => {
  it("lists gaps empty on schedule and not yet filled from spec", () => {
    const line = {
      tag: "L4A",
      quantity: 1,
      manufacturer: "Light Projects",
      model: "45008030",
      wattage: "12W",
    };
    expect(listScheduleSpecGaps(line)).toContain("lumens");
    expect(listScheduleSpecGaps(line)).not.toContain("wattage");

    const filled = mergeFilledFields(undefined, { lumens: "900 lm", voltage: "120V" });
    const open = listScheduleSpecGapsAfterFill(line, filled);
    expect(open).toContain("mounting");
    expect(open).not.toContain("lumens");
    expect(open).not.toContain("wattage");
    expect(open).not.toContain("voltage");
  });

  it("discovers spec PDF links from product page HTML", () => {
    const html = `
      <a href="/downloads/FLC220-spec-sheet.pdf">Spec</a>
      <a href="/media/brochure.pdf">Brochure</a>
    `;
    const url = discoverSpecSheetPdfUrlFromHtml(html, "https://www.we-ef.com/en/product/flc220", [
      "we-ef.com",
    ]);
    expect(url).toContain("FLC220-spec-sheet.pdf");
  });

  it("discovers WE-EF Family Spec Sheet URLs embedded in page JSON", () => {
    const html = `
      {"pdf":"https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US"}
      "install":"https://api.we-ef.com/files/document/luminaire_families/install_instruction/Installation.pdf"
    `;
    const url = discoverSpecSheetPdfUrlFromHtml(
      html,
      "https://we-ef.com/us/products/projectors/flc220-led",
      ["we-ef.com"]
    );
    expect(url).toBe(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US"
    );
  });

  it("normalizes WE-EF locale-only PDF paths to downloadable family spec PDFs", () => {
    const normalized = normalizeWeEfSpecSheetPdfUrl(
      "https://api.we-ef.com/v3/public/luminaires/flc230-led-[gp]/pdf/en"
    );
    expect(normalized).toContain("/luminaires/flc230-led");
    expect(normalized).toContain(".pdf?locale=en-US");
    expect(normalized).toContain("%5Bgp%5D");
  });

  it("encodes WE-EF [gp] PDF paths for fetch and curl clients", () => {
    const normalized = normalizeWeEfSpecSheetPdfUrl(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led-[gp]/pdf/flc220-led-[gp].pdf?locale=en-US"
    );
    expect(normalized).toBe(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led-%5Bgp%5D/pdf/flc220-led-%5Bgp%5D.pdf?locale=en-US"
    );
  });

  it("adds locale=en-US to WE-EF family PDF URLs missing query params", () => {
    const normalized = normalizeWeEfSpecSheetPdfUrl(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf"
    );
    expect(normalized).toBe(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US"
    );
  });

  it("prefers downloadable WE-EF PDF URLs over locale-only /pdf/en paths", () => {
    const html = `
      {"pdf":"https://api.we-ef.com/v3/public/luminaires/flc230-led-[gp]/pdf/en"}
      "familyPdf":"https://api.we-ef.com/v3/public/luminaires/flc230-led-[gp]/pdf/flc230-led-[gp].pdf?locale=en-US"}
    `;
    const url = discoverSpecSheetPdfUrlFromHtml(
      html,
      "https://we-ef.com/us/products/projectors/flc230-led-[gp]",
      ["we-ef.com"]
    );
    expect(url).toContain("flc230-led");
    expect(url).toContain(".pdf");
    expect(url).not.toMatch(/\/pdf\/en(?:\?|$)/);
  });

  it("discovers spec sheet at extensionless URL via /datasheet/ path word (Linea Light style)", () => {
    const html = `
      <a class="btn-download" href="https://static.linealight.com/attachment/datasheet/en-GB/77416M12">
        Datasheet
      </a>
    `;
    const url = discoverSpecSheetPdfUrlFromHtml(
      html,
      "https://www.linealight.com/en/group_cubit/cubit-pro/77416m12",
      ["linealight.com"]
    );
    expect(url).toBe("https://static.linealight.com/attachment/datasheet/en-GB/77416M12");
  });

  it("trusts anchor text 'Download datasheet' even when href has no spec hint in path", () => {
    // Opaque CDN URL pattern (common — manufacturers use file IDs in URLs).
    const html = `
      <a href="/files/abc-123-xyz">Download datasheet (PDF)</a>
      <a href="/files/def-456-uvw">Installation manual</a>
    `;
    const url = discoverSpecSheetPdfUrlFromHtml(
      html,
      "https://www.led-linear.com/en/products/xooline-hd10",
      ["led-linear.com"]
    );
    expect(url).toBe("https://www.led-linear.com/files/abc-123-xyz");
    expect(url).not.toContain("def-456");
  });

  it("discovers Lumenpulse specsheet PDFs embedded as escaped JSON file URLs", () => {
    const html = `
      <div class="js-files-support" data-initial-data='{
        &quot;list&quot;:[{
          &quot;category&quot;:&quot;Specification Sheets&quot;,
          &quot;files&quot;:[{
            &quot;title&quot;:&quot;Complete Specsheet - Imperial&quot;,
            &quot;file&quot;:{
              &quot;url&quot;:&quot;https:\\/\\/storage.googleapis.com\\/lumenpulse-media\\/supportfiles\\/lfm-product-guide-2025-na-en-rev5.pdf&quot;
            }
          }]
        }]
      }'></div>
    `;
    const url = discoverSpecSheetPdfUrlFromHtml(
      html,
      "https://www.lumenpulse.com/products/5547/lumenfacade-max-continuous-run",
      ["lumenpulse.com", "storage.googleapis.com"]
    );
    expect(url).toBe(
      "https://storage.googleapis.com/lumenpulse-media/supportfiles/lfm-product-guide-2025-na-en-rev5.pdf"
    );
  });
});

describe("normalizeAcuityBrandsCatalogUrl", () => {
  it("rewrites brand subdomains to www.acuitybrands.com", () => {
    const peerless =
      "https://peerlesslighting.acuitybrands.com/products/detail/1160590/peerless/one-space-linear-pendant/linear-pendant";
    expect(normalizeAcuityBrandsCatalogUrl(peerless)).toBe(
      "https://www.acuitybrands.com/products/detail/1160590/peerless/one-space-linear-pendant/linear-pendant"
    );
  });

  it("leaves www.acuitybrands.com unchanged", () => {
    const url = "https://www.acuitybrands.com/products/detail/123/foo/bar";
    expect(normalizeAcuityBrandsCatalogUrl(url)).toBe(url);
  });
});

describe("coerceManufacturerSearchDocumentUrls", () => {
  it("demotes HTML product pages from specSheetUrl to productPageUrl", () => {
    const product =
      "https://peerlesslighting.acuitybrands.com/products/detail/1160590/peerless/one-space-linear-pendant/linear-pendant";
    const coerced = coerceManufacturerSearchDocumentUrls({
      officialManufacturerDomain: "peerlesslighting.com",
      productPageUrl: null,
      specSheetUrl: product,
      productImageUrl: null,
      confidence: 0.8,
      modelMatchOnPage: false,
      filledFields: {},
      notes: null,
      rejectionReason: null,
    });
    expect(coerced.specSheetUrl).toBeNull();
    expect(coerced.productPageUrl).toBe(
      "https://www.acuitybrands.com/products/detail/1160590/peerless/one-space-linear-pendant/linear-pendant"
    );
  });

  it("keeps real PDF URLs in specSheetUrl", () => {
    const pdf = "https://www.acuitybrands.com/resources/pdf/spec-one-space.pdf";
    const coerced = coerceManufacturerSearchDocumentUrls({
      officialManufacturerDomain: "peerlesslighting.com",
      productPageUrl: "https://www.acuitybrands.com/products/detail/123/foo",
      specSheetUrl: pdf,
      productImageUrl: null,
      confidence: 0.9,
      modelMatchOnPage: true,
      filledFields: {},
      notes: null,
      rejectionReason: null,
    });
    expect(coerced.specSheetUrl).toBe(pdf);
    expect(isLikelySpecDocumentUrl(pdf)).toBe(true);
  });

  it("rejects Acuity spectral data and LM-79 PDF URLs as spec sheets", () => {
    const spectral =
      "https://www.acuitybrands.com/api/products/getasset/peerless/366100/84bf8362/spectraldatasheet_peerless_opm4_80cri_40k.pdf?DOC_Type=Spectral_Data_Sheet";
    const spec =
      "https://www.acuitybrands.com/api/products/getasset/peerless/366100/246d82d0/opm4.pdf?DOC_Type=SPEC_SHEET";
    expect(isLikelySpecDocumentUrl(spectral)).toBe(false);
    expect(isLikelySpecDocumentUrl(spec)).toBe(true);
  });
});

describe("isManufacturerHtmlErrorPage", () => {
  it("detects Acuity/Peerless soft-404 pages that return HTTP 200", () => {
    const peerless404 = `
      <html><head><title>Page Not Found | Peerless Lighting</title></head>
      <body>
        <nav>PEERLESS LIGHTING // PAGE NOT FOUND</nav>
        <h1>Whoops! Looks like something is wrong here!</h1>
        <div class="error-code">404</div>
        <p>LET'S GET YOU BACK ON TRACK.</p>
      </body></html>
    `;
    expect(isManufacturerHtmlErrorPage(peerless404, { status: 200 })).toBe(true);
    expect(isManufacturerHtmlErrorPage(peerless404, { status: 404 })).toBe(true);
  });

  it("does not flag a normal product page", () => {
    const product = `
      <html><head><title>OPM4 Pendant | Peerless Lighting</title></head>
      <body><h1>OPM4</h1><p>Architectural pendant luminaire. Model OPM4 LLP 18FT.</p></body></html>
    `;
    expect(isManufacturerHtmlErrorPage(product, { status: 200 })).toBe(false);
  });

  it("detects Linea Light style soft-404 pages", () => {
    const linea404 = `
      <html><head><title>Linea Light Group</title></head>
      <body>
        <h1>Oops! Something went wrong</h1>
        <p>The page you are looking for can t be found</p>
        <a href="/">Go back to homepage</a>
      </body></html>
    `;
    expect(isManufacturerHtmlErrorPage(linea404, { status: 200 })).toBe(true);
  });
});

describe("productFamilyNameFromPageTitle", () => {
  it("extracts product family and strips manufacturer suffix", () => {
    expect(
      productFamilyNameFromPageTitle("FLC220 LED (GP) | WE-EF", "WE-EF")
    ).toBe("FLC220 LED (GP)");
    expect(
      productFamilyNameFromPageTitle("OPM4 Pendant - Peerless Lighting", "Peerless")
    ).toBe("OPM4 Pendant");
  });

  it("rejects junk navigation and error page titles", () => {
    expect(productFamilyNameFromPageTitle("Literature Library", "Gotham")).toBeNull();
    expect(productFamilyNameFromPageTitle("Page Not Found", "Mark Architectural")).toBeNull();
  });
});
