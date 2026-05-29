import { describe, expect, it } from "vitest";

import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { createDeterministicWebSearchProvider } from "@/lib/services/spec-searcher/deterministic-web-search-provider";
import { fetchSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import { findOneFixture } from "@/lib/services/spec-searcher/spec-finder-agent";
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

describe("BPR L4A Prudential spec find (live)", () => {
  it.skipIf(!process.env.RUN_LIVE_SPEC_TESTS?.trim())(
    "resolves P43-PSTD spec from prulite.com",
    async () => {
      const provider = createDeterministicWebSearchProvider([L4A_FIXTURE]);
      const result = await findOneFixture(
        L4A_FIXTURE,
        {
          maxConcurrency: 1,
          maxSearchAttemptsPerFixture: 12,
          maxFetchedSourcesPerFixture: 12,
          maxOfficialDomainSearches: 8,
          maxDistributorClueSearches: 1,
          requireOfficialSource: false,
          useOpenAiWebSearchFallback: false,
          maxHeadlessPdfAttempts: 2,
          fastBatchMode: true,
        },
        provider,
        new InMemorySpecSearcherCache(),
        fetchSearchResultSource
      );

      console.log(
        JSON.stringify(
          {
            status: result.status,
            specSheetUrl: result.specSheetUrl,
            productPageUrl: result.productPageUrl,
            rejected: result.rejectedSources,
            attempts: result.searchAttempts?.map((a) => ({
              source: a.source,
              success: a.success,
              notes: a.notes,
              urls: a.results.slice(0, 3).map((r) => r.url),
            })),
          },
          null,
          2
        )
      );

      expect(result.status).not.toBe("not_found");
      expect(result.specSheetUrl).toContain("P43_Perimeter_LED_Spec.pdf");
      expect(result.specSheetUrl).not.toContain("/downloads/specs/p43pstd");
    },
    120_000
  );
});
