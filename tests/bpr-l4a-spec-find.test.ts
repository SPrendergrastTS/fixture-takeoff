import { describe, expect, it } from "vitest";

import { prudentialDirectSpecUrlGuesses } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { findOneFixture } from "@/lib/services/spec-searcher/spec-finder-agent";
import { collectPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/evidence-drilldown";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { StubWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const L4A_FIXTURE: SpecSearchInput = {
  fixtureId: "6e25376a-d362-4ad9-8b45-48158fa2d7d6",
  tag: "L4A",
  manufacturerRaw: "PRUDENTIAL LIGHTING",
  manufacturerNormalized: "Prudential Lighting",
  modelNumberRaw: "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW SC X3B UNV DM01",
  description:
    '41"% WIDE PERIMETER WALL-TO-WALL LINEAR RECESSED, ASSYMETRIC, LED, 875 LUMEN PF, 4000K, DIM TO',
  intakeEvidence: [
    {
      field: "productName",
      value: "P43",
      sourceFileId: "d",
      sourceFileName: "bpr.pdf",
      evidenceText: "P43",
      confidence: 0.9,
    },
  ],
};

const PERIMETER_SPEC =
  "https://www.prulite.com/wp-content/uploads/2015/12/P43_Perimeter_LED_Spec.pdf";

const L4B_FIXTURE: SpecSearchInput = {
  fixtureId: "462ad67e-9528-4773-a3de-dc8865c85c4c",
  tag: "L4B",
  manufacturerRaw: "PRUDENTIAL LIGHTING",
  manufacturerNormalized: "Prudential Lighting",
  modelNumberRaw:
    "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW/LP SC X3B UNV DM01",
  description: 'T4"O W 1I%DE PERIMETER WALL-TO-POCKET LINEAR RECESSED, ASSYMETRIC',
  intakeEvidence: [
    {
      field: "productName",
      value: "P43",
      sourceFileId: "d",
      sourceFileName: "e71.pdf",
      evidenceText: "P43",
      confidence: 0.9,
    },
  ],
};

describe("BPR L4A Prudential spec find", () => {
  it("prioritizes P43 perimeter spec over compact-model slug guesses", () => {
    const urls = collectPriorityDirectSpecUrls(L4A_FIXTURE, "prulite.com");
    expect(urls[0]).toBe(PERIMETER_SPEC);
    expect(prudentialDirectSpecUrlGuesses(L4A_FIXTURE.modelNumberRaw)).toContain(PERIMETER_SPEC);
  });

  it("finds perimeter spec PDF and rejects fabricated /downloads/specs/ slug", async () => {
    const fakeSlug =
      "https://prulite.com/downloads/specs/p43pstdflshled4sorperplanstmwawld1rwtwscx3bunvdm01.pdf";

    const provider = new StubWebSearchProvider(
      {},
      [
        {
          title: "P43 Perimeter",
          url: PERIMETER_SPEC,
          snippet: "P43-PSTD AWL D1R WTW",
          domain: "prulite.com",
          rank: 1,
          sourceTypeGuess: "manufacturer_pdf",
          confidence: 0.95,
        },
        {
          title: "Fake slug",
          url: fakeSlug,
          snippet: "guess",
          domain: "prulite.com",
          rank: 2,
          sourceTypeGuess: "manufacturer_pdf",
          confidence: 0.4,
        },
      ]
    );

    const perimeterPdfText =
      "P43-PSTD FLSH LED4 AWL D1R WTW X3B 875 lumens 4000K perimeter wall to wall";

    const result = await findOneFixture(
      L4A_FIXTURE,
      {
        maxConcurrency: 1,
        maxSearchAttemptsPerFixture: 8,
        maxFetchedSourcesPerFixture: 8,
        maxOfficialDomainSearches: 6,
        maxDistributorClueSearches: 1,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
        maxHeadlessPdfAttempts: 0,
        fastBatchMode: true,
      },
      provider,
      new InMemorySpecSearcherCache(),
      async (url) => {
        if (url === fakeSlug || url.includes("/downloads/specs/p43pstd")) {
          return {
            url,
            domain: "prulite.com",
            title: "404",
            mimeType: "text/html",
            html: "<html><body>404</body></html>",
            text: "404",
            fetchedAt: new Date().toISOString(),
            fetchStatus: "error",
            sourceType: "manufacturer_pdf",
          };
        }
        if (url.includes("P43_Perimeter_LED_Spec.pdf")) {
          return {
            url,
            domain: "prulite.com",
            title: "P43 Perimeter",
            mimeType: "application/pdf",
            text: perimeterPdfText,
            pdfText: perimeterPdfText,
            fetchedAt: new Date().toISOString(),
            fetchStatus: "ok",
            sourceType: "manufacturer_pdf",
          };
        }
        return {
          url,
          domain: "prulite.com",
          title: "P43",
          mimeType: "text/html",
          html: `<a href="${PERIMETER_SPEC}">Spec</a>`,
          text: "P43 perimeter AWL D1R",
          fetchedAt: new Date().toISOString(),
          fetchStatus: "ok",
          sourceType: "manufacturer_page",
        };
      }
    );

    expect(result.status, JSON.stringify(result, null, 2)).not.toBe("not_found");
    expect(result.specSheetUrl).toContain("P43_Perimeter_LED_Spec.pdf");
    expect(result.specSheetUrl).not.toContain("/downloads/specs/p43pstd");
  }, 30_000);

  it("prioritizes same perimeter spec for L4B WTW/LP variant", () => {
    const urls = collectPriorityDirectSpecUrls(L4B_FIXTURE, "prulite.com");
    expect(urls[0]).toBe(PERIMETER_SPEC);
    expect(prudentialDirectSpecUrlGuesses(L4B_FIXTURE.modelNumberRaw)).toContain(PERIMETER_SPEC);
  });
});
