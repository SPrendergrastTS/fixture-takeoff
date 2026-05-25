import { describe, expect, it } from "vitest";

import { planSearchQueries, modelMutations } from "@/lib/services/spec-searcher/query-planner";
import { resolveManufacturer } from "@/lib/services/spec-searcher/manufacturer-resolver";
import { rankSearchResults } from "@/lib/services/spec-searcher/result-ranker";
import { validateModelAgainstOrderingGuide } from "@/lib/services/spec-searcher/model-validator";
import { runSpecSearcher } from "@/lib/services/spec-searcher/searcher-agent";
import { StubWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import type { SearchResult, SpecSearchInput } from "@/lib/services/spec-searcher/types";
import { formatUnresolvedPlaceholder } from "@/lib/services/spec-searcher/types";

describe("spec searcher agent", () => {
  it("resolves Lithonia to Acuity domain", () => {
    const resolution = resolveManufacturer({
      fixtureId: "1",
      manufacturerRaw: "Lithonia",
    });
    expect(resolution.domain).toBe("acuitybrands.com");
  });

  it("plans official-domain and mutation queries", () => {
    const queries = planSearchQueries({
      fixture: {
        fixtureId: "1",
        manufacturerNormalized: "Lithonia Lighting",
        modelNumberRaw: "CPX 2X4 ALO8 SWW7",
        searchHints: ["Lithonia CPX spec sheet"],
      },
      manufacturerDomain: "acuitybrands.com",
    });
    expect(queries.some((q) => q.includes("site:acuitybrands.com"))).toBe(true);
    expect(queries.some((q) => q.includes("CPX"))).toBe(true);
  });

  it("creates search-only model mutations", () => {
    const mutations = modelMutations("CPX 2X4 ALO8", "CPX-2X4-ALO8");
    expect(mutations).toContain("CPX 2X4 ALO8");
    expect(mutations).toContain("CPX-2X4-ALO8");
  });

  it("ranks manufacturer PDF above distributor", () => {
    const results: SearchResult[] = rankSearchResults([
      {
        title: "Distributor listing",
        url: "https://graybar.com/product/cpx",
        snippet: "Buy CPX",
        domain: "graybar.com",
        rank: 1,
        sourceTypeGuess: "distributor_page",
        confidence: 0.7,
      },
      {
        title: "CPX Spec Sheet",
        url: "https://www.acuitybrands.com/resources/pdf/cpx-spec.pdf",
        snippet: "CPX 2x4 spec sheet ordering guide",
        domain: "acuitybrands.com",
        rank: 2,
        sourceTypeGuess: "manufacturer_pdf",
        confidence: 0.8,
      },
    ]);
    expect(results[0]?.sourceTypeGuess).toBe("manufacturer_pdf");
  });

  it("uses placeholders for unresolved required segments", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "1",
        modelNumberRaw: "CPX 2X4 ALO8 SWW7",
      },
      guide: {
        segments: [
          {
            name: "Size",
            position: 0,
            allowedValues: ["2X4", "2X2"],
            required: true,
            evidence: "Size column",
          },
          {
            name: "Mounting",
            position: 1,
            allowedValues: ["REC", "SURF"],
            required: true,
            evidence: "Mounting column",
          },
        ],
      },
      sourceText: "CPX 2X4 ALO8 SWW7 recessed panel 2X4",
    });

    expect(validation.unresolvedPlaceholders.some((p) => p.segment === "Mounting")).toBe(true);
    expect(validation.finalTokens.join(" ")).toContain(formatUnresolvedPlaceholder("Mounting"));
  });

  it("runs batch search with stub provider and canned PDF source", async () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l1",
      tag: "L1",
      manufacturerNormalized: "Lithonia Lighting",
      modelNumberRaw: "CPX 2X4 ALO8 SWW7",
      modelNumberCleanGuess: "CPX-2X4-ALO8-SWW7",
      description: "2x4 LED flat panel",
      searchHints: ["Lithonia CPX 2X4 ALO8 SWW7 spec sheet PDF"],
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

    const batch = await runSpecSearcher({
      fixtures: [fixture],
      options: { requireOfficialSource: false, maxSearchAttemptsPerFixture: 4 },
      runtime: {
        searchProvider: provider,
        fetchSource: async (url) => ({
          url,
          domain: "acuitybrands.com",
          title: "CPX Spec Sheet",
          mimeType: "application/pdf",
          text: "CPX 2X4 ALO8 SWW7 ordering guide Series CPX Size 2X4 Color Temperature SWW7",
          pdfText:
            "CPX 2X4 ALO8 SWW7 ordering guide Series CPX Size 2X4 Color Temperature SWW7 Voltage MVOLT",
          fetchedAt: new Date().toISOString(),
          fetchStatus: "ok",
          sourceType: "manufacturer_pdf",
        }),
      },
    });

    expect(batch.summary.total).toBe(1);
    expect(batch.resolved.length + batch.resolvedPartial.length + batch.needsReview.length).toBeGreaterThan(0);
    const result = batch.resolved[0] ?? batch.resolvedPartial[0] ?? batch.needsReview[0];
    expect(result?.manufacturerDomain).toBe("acuitybrands.com");
    expect(result?.searchAttempts.length).toBeGreaterThan(0);
  });
});
