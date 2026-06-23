import { describe, expect, it } from "vitest";

import {
  configureOneFixture,
  isSpecFindReadyForModelConfigure,
} from "@/lib/services/spec-searcher/model-config-agent";
import type { SpecFindResult, SpecSearchInput } from "@/lib/services/spec-searcher/types";

describe("model config agent", () => {
  it("requires spec find evidence before configuring", () => {
    expect(
      isSpecFindReadyForModelConfigure({
        fixtureId: "1",
        status: "not_found",
        manufacturer: "Lithonia",
        searchAttempts: [],
        rejectedSources: [],
        evidence: [],
        confidence: { score: 0, label: "needs_review", factors: [] },
        officialSource: false,
      })
    ).toBe(false);
  });

  it("builds resolved fixture from spec find output", async () => {
    const fixture: SpecSearchInput = {
      fixtureId: "1",
      modelNumberRaw: "CPX 2X4 ALO8",
    };

    const specFind: SpecFindResult = {
      fixtureId: "1",
      status: "found",
      manufacturer: "Lithonia",
      manufacturerDomain: "acuitybrands.com",
      specSheetUrl: "https://www.acuitybrands.com/resources/pdf/cpx-spec.pdf",
      searchAttempts: [],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.8, label: "high", factors: [] },
      officialSource: true,
      fetchedSource: {
        url: "https://www.acuitybrands.com/resources/pdf/cpx-spec.pdf",
        domain: "acuitybrands.com",
        title: "CPX Spec",
        mimeType: "application/pdf",
        text: "CPX 2X4 ALO8 ordering guide Size 2X4",
        pdfText: "CPX 2X4 ALO8 ordering guide Size 2X4",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_pdf",
      },
      orderingGuidePreview: {
        segments: [
          {
            name: "Size",
            position: 0,
            allowedValues: ["2X4", "2X2"],
            required: true,
            evidence: "Size column",
          },
        ],
      },
    };

    const resolved = await configureOneFixture(fixture, specFind, {
      maxConcurrency: 1,
      maxSearchAttemptsPerFixture: 1,
      maxFetchedSourcesPerFixture: 1,
      maxOfficialDomainSearches: 1,
      maxDistributorClueSearches: 1,
      requireOfficialSource: false,
      useOpenAiWebSearchFallback: false,
      maxHeadlessPdfAttempts: 0,
    });

    expect(resolved.fixtureId).toBe("1");
    expect(resolved.manufacturer).toBe("Lithonia");
    expect(resolved.specSheetUrl).toContain("cpx-spec.pdf");
    expect(resolved.finalModelNumber).toBeTruthy();
  });

  it("does not use product page HTML as the model configuration authority", async () => {
    const fixture: SpecSearchInput = {
      fixtureId: "1",
      modelNumberRaw: "CPX 2X4 ALO8",
    };

    const specFind: SpecFindResult = {
      fixtureId: "1",
      status: "partial",
      manufacturer: "Lithonia",
      manufacturerDomain: "acuitybrands.com",
      productPageUrl: "https://www.acuitybrands.com/products/cpx",
      searchAttempts: [],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.65, label: "medium", factors: [] },
      officialSource: true,
      fetchedSource: {
        url: "https://www.acuitybrands.com/products/cpx",
        domain: "acuitybrands.com",
        title: "CPX product page",
        mimeType: "text/html",
        text: "CPX 2X4 ALO8 ordering guide Size 2X4",
        html: "<html>CPX 2X4 ALO8 ordering guide Size 2X4</html>",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_product_page",
      },
      orderingGuidePreview: {
        segments: [
          {
            name: "Size",
            position: 0,
            allowedValues: ["2X4", "2X2"],
            required: true,
            evidence: "HTML product page",
          },
        ],
      },
    };

    const resolved = await configureOneFixture(fixture, specFind, {
      maxConcurrency: 1,
      maxSearchAttemptsPerFixture: 1,
      maxFetchedSourcesPerFixture: 1,
      maxOfficialDomainSearches: 1,
      maxDistributorClueSearches: 1,
      requireOfficialSource: false,
      useOpenAiWebSearchFallback: false,
      maxHeadlessPdfAttempts: 0,
    });

    expect(resolved.finalModelNumber).toBeUndefined();
    expect(resolved.orderingGuide).toBeUndefined();
    expect(resolved.unresolvedPlaceholders).toEqual([
      expect.objectContaining({ segment: "ordering_guide" }),
    ]);
  });
});
