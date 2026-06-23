import { beforeEach, describe, expect, it, vi } from "vitest";

const openAiSpecSearchMock = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error("OpenAI web search should not run for deterministic OEM evidence.");
  })
);

vi.mock("@/lib/services/spec-searcher/openai-web-search", () => ({
  searchManufacturerSourcesWithOpenAi: openAiSpecSearchMock,
}));

import { findOneFixture, sanitizePersistedSpecFindResult } from "@/lib/services/spec-searcher/spec-finder-agent";
import { isSpecFindReadyForModelConfigure } from "@/lib/services/spec-searcher/model-config-agent";
import { StubWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import type { FetchedSource, SpecSearchInput, WebSearchProvider } from "@/lib/services/spec-searcher/types";

describe("spec finder agent", () => {
  beforeEach(() => {
    openAiSpecSearchMock.mockClear();
  });

  it("stops at OEM evidence without building final model number", async () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l1",
      tag: "L1",
      manufacturerNormalized: "Lithonia Lighting",
      modelNumberRaw: "CPX 2X4 ALO8 SWW7",
      description: "2x4 LED flat panel",
      manufacturerDomainHints: ["acuitybrands.com"],
    };

    const provider = new StubWebSearchProvider(
      {},
      [
        {
          title: "CPX Spec",
          url: "https://www.acuitybrands.com/resources/pdf/cpx-spec.pdf",
          snippet: "CPX 2X4 ALO8 SWW7 ordering guide",
          domain: "acuitybrands.com",
          rank: 1,
          sourceTypeGuess: "manufacturer_pdf",
          confidence: 0.9,
        },
      ]
    );

    const result = await findOneFixture(
      fixture,
      {
        maxConcurrency: 1,
        maxSearchAttemptsPerFixture: 4,
        maxFetchedSourcesPerFixture: 4,
        maxOfficialDomainSearches: 4,
        maxDistributorClueSearches: 1,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
        maxHeadlessPdfAttempts: 0,
        fastBatchMode: false,
      },
      provider,
      new InMemorySpecSearcherCache(),
      async (url) => ({
        url,
        domain: "acuitybrands.com",
        title: "CPX Spec Sheet",
        mimeType: "application/pdf",
        text: "CPX 2X4 ALO8 SWW7 ordering guide Series CPX Size 2X4",
        pdfText: "CPX 2X4 ALO8 SWW7 ordering guide Series CPX Size 2X4",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_pdf",
      })
    );

    expect(result.fixtureId).toBe("l1");
    expect(result.specSheetUrl).toContain("cpx-spec.pdf");
    expect(result.status).not.toBe("not_found");
    expect(isSpecFindReadyForModelConfigure(result)).toBe(true);
  });

  it("uses direct OEM URLs before OpenAI in fast batch mode", async () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l1",
      tag: "L1",
      manufacturerNormalized: "WE-EF",
      modelNumberRaw: "139-2512",
      description: "FLC220 LED (GP)",
      manufacturerDomainHints: ["we-ef.com"],
    };
    const fetchedUrls: string[] = [];
    const provider: WebSearchProvider = {
      name: "throw-if-called",
      async searchWeb(query) {
        throw new Error(`Generic web search should not run after direct OEM evidence: ${query}`);
      },
    };

    const result = await findOneFixture(
      fixture,
      {
        maxConcurrency: 1,
        maxSearchAttemptsPerFixture: 4,
        maxFetchedSourcesPerFixture: 4,
        maxOfficialDomainSearches: 4,
        maxDistributorClueSearches: 1,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: true,
        maxHeadlessPdfAttempts: 0,
        fastBatchMode: true,
      },
      provider,
      new InMemorySpecSearcherCache(),
      async (url) => {
        fetchedUrls.push(url);
        const text =
          "WE-EF FLC220 LED (GP) GOBO PROJECTOR configurations 139-2512 139-2512_us " +
          "fixture family ordering guide with finish, lumens, color temperature, and beam options.";
        return {
          url,
          domain: "api.we-ef.com",
          title: "FLC220 LED (GP) spec sheet",
          mimeType: "application/pdf",
          text,
          pdfText: text,
          fetchedAt: new Date().toISOString(),
          fetchStatus: "ok",
          sourceType: "manufacturer_pdf",
        };
      }
    );

    expect(result.status).toBe("found");
    expect(result.specSheetUrl).toContain("api.we-ef.com");
    expect(result.searchAttempts.map((attempt) => attempt.source)).toContain("intake-priority-oem-urls");
    expect(openAiSpecSearchMock).not.toHaveBeenCalled();
    expect(fetchedUrls).toHaveLength(1);
  });

  it("strips stale homepage product links from persisted results", () => {
    const sanitized = sanitizePersistedSpecFindResult({
      fixtureId: "l3",
      tag: "L3",
      status: "found",
      manufacturer: "Linea Light",
      manufacturerDomain: "linealight.com",
      productPageUrl: "https://www.linealight.com/en/products/bad-guess",
      specSheetUrl: undefined,
      searchAttempts: [{ query: "site:linealight.com", source: "test", results: [], timestamp: "", success: false }],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.2, reasons: [] },
      officialSource: true,
    });

    expect(sanitized.productPageUrl).toBeUndefined();
    expect(sanitized.specSheetUrl).toBeUndefined();
    expect(sanitized.status).toBe("not_found");
  });

  it("repairs fabricated prulite spec URLs on load", () => {
    const fabricated =
      "https://prulite.com/downloads/specs/p43pstdflshled4sorperplanstmwawld1rwtwscx3bunvdm01.pdf";
    const model =
      "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW SC X3B UNV DM01";

    const sanitized = sanitizePersistedSpecFindResult(
      {
        fixtureId: "l4a",
        tag: "L4A",
        status: "found",
        manufacturer: "Prudential Lighting",
        manufacturerDomain: "prulite.com",
        specSheetUrl: fabricated,
        searchAttempts: [],
        rejectedSources: [],
        evidence: [],
        confidence: { score: 0.9, reasons: [] },
        officialSource: true,
      },
      model
    );

    expect(sanitized.specSheetUrl).toBe(
      "https://www.prulite.com/wp-content/uploads/2015/12/P43_Perimeter_LED_Spec.pdf"
    );
    expect(sanitized.status).toBe("found");
  });

  it("keeps verified extensionless PDF URLs from manufacturer sites", () => {
    const url = "https://www.stoanelighting.com/variant/report/std-000411-0078-mushroom";
    const sanitized = sanitizePersistedSpecFindResult({
      fixtureId: "l12",
      tag: "L12",
      status: "found",
      manufacturer: "Stoane Lighting",
      manufacturerDomain: "stoanelighting.com",
      specSheetUrl: url,
      fetchedSource: {
        url,
        domain: "stoanelighting.com",
        title: "Product Variant Report",
        mimeType: "application/pdf",
        text: "STD-000411-0078 Mushroom spike ordering guide",
        pdfText: "STD-000411-0078 Mushroom spike ordering guide",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_pdf",
      },
      searchAttempts: [],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.9, reasons: [] },
      officialSource: true,
    });

    expect(sanitized.status).toBe("found");
    expect(sanitized.specSheetUrl).toBe(url);
  });

  it("repairs stale local PDF-save failures when the fetched source was valid", () => {
    const url =
      "https://api.we-ef.com/v3/public/luminaires/flc220-led-%5Bgp%5D/pdf/flc220-led-%5Bgp%5D.pdf?locale=en-US";
    const sanitized = sanitizePersistedSpecFindResult({
      fixtureId: "l1",
      tag: "L1",
      status: "needs_review",
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
      specSheetUrl: url,
      fetchedSource: {
        url,
        domain: "api.we-ef.com",
        title: "",
        mimeType: "application/pdf",
        text: "FLC220 LED GOBO PROJECTOR 139-2512 configurations",
        pdfText: "FLC220 LED GOBO PROJECTOR 139-2512 configurations",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_pdf",
      },
      searchAttempts: [
        {
          query: url,
          source: "local-spec-sheet-save",
          results: [],
          timestamp: "",
          success: false,
          notes:
            "Found a candidate spec sheet for L1, but it could not be downloaded and saved.",
        },
      ],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.4, reasons: [] },
      officialSource: true,
      failureReason:
        "Found a candidate spec sheet for L1, but it could not be downloaded and saved. Could not download spec sheet for L1.",
    });

    expect(sanitized.status).toBe("found");
    expect(sanitized.failureReason).toBeUndefined();
    expect(sanitized.specSheetUrl).toBe(url);
  });

  it("clears stale local PDF-save failures for product-page evidence without promoting it", () => {
    const url = "https://www.led-linear.com/products/xooline-ip67/lighting-source/static-white/category/2";
    const sanitized = sanitizePersistedSpecFindResult({
      fixtureId: "l13",
      tag: "L13",
      status: "needs_review",
      manufacturer: "LED Linear",
      manufacturerDomain: "led-linear.com",
      specSheetUrl: url,
      fetchedSource: {
        url,
        domain: "led-linear.com",
        title: "XOOLINE IP67",
        mimeType: "text/html",
        text: "XOOLINE IP67 product page",
        html: "<h1>XOOLINE IP67</h1>",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_product_page",
      },
      searchAttempts: [
        {
          query: url,
          source: "local-spec-sheet-save",
          results: [],
          timestamp: "",
          success: false,
          notes:
            "Found a candidate spec sheet for L13, but it could not be downloaded and saved.",
        },
      ],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.4, reasons: [] },
      officialSource: true,
      failureReason:
        "Found a candidate spec sheet for L13, but it could not be downloaded and saved. Could not download spec sheet for L13.",
    });

    expect(sanitized.status).toBe("needs_review");
    expect(sanitized.failureReason).toBeUndefined();
    expect(sanitized.specSheetUrl).toBeUndefined();
  });

  it("fills missing product pages from official search results", () => {
    const sanitized = sanitizePersistedSpecFindResult({
      fixtureId: "l15",
      tag: "L15",
      status: "found",
      manufacturer: "Lumenpulse",
      manufacturerDomain: "lumenpulse.com",
      specSheetUrl:
        "https://storage.googleapis.com/lumenpulse-medias/prod/document/products-5155-specsheet-fullspecsheet-na-en-imperial.pdf",
      fetchedSource: {
        url: "https://storage.googleapis.com/lumenpulse-medias/prod/document/products-5155-specsheet-fullspecsheet-na-en-imperial.pdf",
        domain: "storage.googleapis.com",
        title: "LFM-CR Spec",
        mimeType: "application/pdf",
        text: "Specification Sheet Lumenfacade Max Continuous Run LFM-CR",
        pdfText: "Specification Sheet Lumenfacade Max Continuous Run LFM-CR",
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_pdf",
      },
      searchAttempts: [
        {
          query: "Lumenpulse LFM-CR",
          source: "test",
          timestamp: "",
          success: true,
          results: [
            {
              title: "Lumenfacade Max Continuous Run",
              url: "https://www.lumenpulse.com/products/5300/lumenfacade-max-continuous-run?unit=metric",
              snippet: "LFM-CR product page",
              domain: "lumenpulse.com",
              rank: 1,
              sourceTypeGuess: "manufacturer_product_page",
              confidence: 0.9,
            },
          ],
        },
      ],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.9, reasons: [] },
      officialSource: true,
    });

    expect(sanitized.status).toBe("found");
    expect(sanitized.productPageUrl).toContain("/products/5300/lumenfacade-max-continuous-run");
  });

  it("ignores malformed search-result URLs instead of failing the row", async () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l17",
      tag: "L17",
      manufacturerNormalized: "Acme Lighting",
      modelNumberRaw: "139-2391",
      description: "FLC210 LED",
      manufacturerDomainHints: ["acme.example"],
    };
    const provider = new StubWebSearchProvider(
      {},
      [
        {
          title: "Malformed result",
          url: undefined as unknown as string,
          snippet: "missing citation URL",
          domain: "acme.example",
          rank: 1,
          sourceTypeGuess: "manufacturer_product_page",
          confidence: 0.7,
        },
      ]
    );

    const result = await findOneFixture(
      fixture,
      {
        maxConcurrency: 1,
        maxSearchAttemptsPerFixture: 1,
        maxFetchedSourcesPerFixture: 4,
        maxOfficialDomainSearches: 1,
        maxDistributorClueSearches: 1,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
        maxHeadlessPdfAttempts: 0,
        fastBatchMode: false,
      },
      provider,
      new InMemorySpecSearcherCache(),
      async () => {
        throw new Error("Malformed search result should not be fetched.");
      }
    );

    expect(result.failureReason).toBeUndefined();
    expect(result.status).toBe("needs_review");
  });

  it("sanitizes malformed fetched source payloads without trim errors", () => {
    const url = "https://api.we-ef.com/v3/public/luminaires/flc210-led/pdf/flc210-led.pdf";
    const sanitized = sanitizePersistedSpecFindResult({
      fixtureId: "l17",
      tag: "L17",
      status: "found",
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
      specSheetUrl: url,
      fetchedSource: {
        url: undefined,
        domain: "api.we-ef.com",
        title: "FLC210 LED spec",
        mimeType: "application/pdf",
        text: undefined,
        pdfText: undefined,
        fetchedAt: new Date().toISOString(),
        fetchStatus: "ok",
        sourceType: "manufacturer_pdf",
      } as unknown as FetchedSource,
      searchAttempts: [],
      rejectedSources: [],
      evidence: [],
      confidence: { score: 0.9, reasons: [] },
      officialSource: true,
    });

    expect(sanitized.status).toBe("found");
    expect(sanitized.failureReason ?? "").not.toMatch(/trim|Cannot read/i);
  });
});
