import { describe, expect, it } from "vitest";

import { findOneFixture, sanitizePersistedSpecFindResult } from "@/lib/services/spec-searcher/spec-finder-agent";
import { isSpecFindReadyForModelConfigure } from "@/lib/services/spec-searcher/model-config-agent";
import { StubWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

describe("spec finder agent", () => {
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
});
