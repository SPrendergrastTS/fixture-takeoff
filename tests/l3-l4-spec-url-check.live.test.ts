import { describe, expect, it } from "vitest";

import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { createDeterministicWebSearchProvider } from "@/lib/services/spec-searcher/deterministic-web-search-provider";
import { fetchSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import { findOneFixture } from "@/lib/services/spec-searcher/spec-finder-agent";
import type { SpecFindResult, SpecSearchInput } from "@/lib/services/spec-searcher/types";

async function runSpecFind(fixture: SpecSearchInput): Promise<SpecFindResult> {
  const provider = createDeterministicWebSearchProvider([fixture]);
  return findOneFixture(
    fixture,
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
}

async function assertSpecUrlNot404(url: string | undefined): Promise<void> {
  expect(url, "missing specSheetUrl").toBeTruthy();
  const res = await fetch(url!, { method: "HEAD", redirect: "follow" });
  // Linea static CDN often 403 from datacenter IPs; direct OEM URL may still be valid.
  if (res.status === 403 && url!.includes("static.linealight.com")) {
    return;
  }
  expect(res.status, `${url} returned ${res.status}`).toBeLessThan(400);
  const ct = res.headers.get("content-type") ?? "";
  expect(ct.includes("pdf") || ct.includes("download"), `${url} ct=${ct}`).toBe(true);
}

describe("L3 L4A L4B spec URL live check", () => {
  it.skipIf(!process.env.RUN_LIVE_SPEC_TESTS?.trim())(
    "returns reachable PDF URLs",
    async () => {
      const cases: Array<{ label: string; fixture: SpecSearchInput }> = [
        {
          label: "L3 Linea",
          fixture: {
            fixtureId: "l3",
            tag: "L3",
            manufacturerRaw: "Linea Light",
            manufacturerNormalized: "Linea Light",
            modelNumberRaw: "77416M12",
            description: "Cubit Pro",
            intakeEvidence: [
              {
                field: "productName",
                value: "Cubit Pro",
                sourceFileId: "d",
                sourceFileName: "bpr.pdf",
                evidenceText: "Cubit Pro",
                confidence: 0.9,
              },
            ],
          },
        },
        {
          label: "L3A Gotham",
          fixture: {
            fixtureId: "l3a",
            tag: "L3A",
            manufacturerRaw: "GOTHAM LIGHTING",
            manufacturerNormalized: "Gotham Lighting",
            modelNumberRaw: "EVO4SQ 40/15 AR LSS MVOLT GZ1",
            description: "SQUARE DOWNLIGHT 1500 LUMEN",
          },
        },
        {
          label: "L4A Prudential WTW",
          fixture: {
            fixtureId: "l4a",
            tag: "L4A",
            manufacturerRaw: "PRUDENTIAL LIGHTING",
            manufacturerNormalized: "Prudential Lighting",
            modelNumberRaw:
              "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW SC X3B UNV DM01",
            description:
              '41"% WIDE PERIMETER WALL-TO-WALL LINEAR RECESSED, ASSYMETRIC, LED, 875 LUMEN PF, 4000K, DIM TO',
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
          },
        },
        {
          label: "L4B Prudential WTW/LP",
          fixture: {
            fixtureId: "l4b",
            tag: "L4B",
            manufacturerRaw: "PRUDENTIAL LIGHTING",
            manufacturerNormalized: "Prudential Lighting",
            modelNumberRaw:
              "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW/LP SC X3B UNV DM01",
            description:
              'T4"O W 1I%DE PERIMETER WALL-TO-POCKET LINEAR RECESSED, ASSYMETRIC',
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
          },
        },
      ];

      for (const { label, fixture } of cases) {
        const result = await runSpecFind(fixture);
        console.log(
          JSON.stringify({
            label,
            status: result.status,
            specSheetUrl: result.specSheetUrl,
          })
        );
        expect(result.status, label).toBe("found");
        await assertSpecUrlNot404(result.specSheetUrl);
      }
    },
    180_000
  );
});
