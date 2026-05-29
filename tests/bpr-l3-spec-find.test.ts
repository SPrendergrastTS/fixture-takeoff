import { describe, expect, it } from "vitest";

import { findOneFixture } from "@/lib/services/spec-searcher/spec-finder-agent";
import { collectPriorityDirectSpecUrls, processSearchCandidate } from "@/lib/services/spec-searcher/evidence-drilldown";
import { lineaLightProductPageUrlGuesses } from "@/lib/services/spec-searcher/fixture-intake-context";
import { specSheetMatchesScheduleFixture } from "@/lib/services/spec-searcher/spec-sheet-identity";
import { StubWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const L3_FIXTURE: SpecSearchInput = {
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
};

describe("BPR L3 Linea Light spec find", () => {
  it("guesses Linea group path with cubit group slug", () => {
    const urls = lineaLightProductPageUrlGuesses("Cubit Pro", "77416M12");
    expect(urls[0]).toBe("https://www.linealight.com/en/group_cubit/cubit-pro/77416M12");
  });

  it("includes direct datasheet in priority URLs", () => {
    const urls = collectPriorityDirectSpecUrls(L3_FIXTURE, "linealight.com");
    expect(urls[0]).toBe(
      "https://static.linealight.com/attachment/datasheet/en-GB/77416M12"
    );
  });

  it("accepts Linea datasheet text for 77416M12", () => {
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "77416M12",
        productName: "Cubit Pro",
        specText: "Cubit Pro Spot 77416M12 LED downlight technical datasheet",
        specUrl: "https://static.linealight.com/attachment/datasheet/en-GB/77416M12",
      })
    ).toBe(true);
  });

  it("finds spec via direct Linea datasheet URL without OpenAI", async () => {
    const provider = new StubWebSearchProvider({}, []);

    const result = await findOneFixture(
      L3_FIXTURE,
      {
        maxConcurrency: 1,
        maxSearchAttemptsPerFixture: 4,
        maxFetchedSourcesPerFixture: 6,
        maxOfficialDomainSearches: 4,
        maxDistributorClueSearches: 1,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
        maxHeadlessPdfAttempts: 0,
        fastBatchMode: true,
      },
      provider,
      new InMemorySpecSearcherCache(),
      async (url) => ({
        url,
        domain: url.includes("static.linealight.com") ? "static.linealight.com" : "linealight.com",
        title: "Cubit Pro datasheet",
        mimeType: "application/pdf",
        text: "",
        pdfText: "",
        fetchedAt: new Date().toISOString(),
        fetchStatus: url.includes("static.linealight.com") ? "blocked" : "ok",
        sourceType: "manufacturer_pdf",
      })
    );

    expect(result.status, JSON.stringify(result, null, 2)).not.toBe("not_found");
    expect(result.specSheetUrl).toContain("77416M12");
  }, 30_000);
});
