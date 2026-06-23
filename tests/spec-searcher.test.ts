import { describe, expect, it } from "vitest";

import { planSearchQueries, modelMutations } from "@/lib/services/spec-searcher/query-planner";
import { resolveManufacturer } from "@/lib/services/spec-searcher/manufacturer-resolver";
import { rankSearchResults } from "@/lib/services/spec-searcher/result-ranker";
import { buildResolvedFixture } from "@/lib/services/spec-searcher/resolution-builder";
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
    expect(validation.unresolvedPlaceholders.find((p) => p.segment === "Mounting")?.allowedValues).toEqual([
      "REC",
      "SURF",
    ]);
    expect(validation.finalTokens.join(" ")).toContain(formatUnresolvedPlaceholder("Mounting"));
  });

  it("confirms an exact model number found in the OEM source when no guide parses", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "1",
        modelNumberRaw: "12007306D30",
      },
      guide: null,
      sourceText:
        "PRODUCT SPECIFICATION EFFEKT/POWER KELVIN CRI Cognac/Cognac Dali 12007306D30",
    });

    expect(validation.unresolvedPlaceholders).toHaveLength(0);
    expect(validation.finalTokens).toEqual(["12007306D30"]);
    expect(validation.segments).toEqual([
      expect.objectContaining({
        segment: "Model Number",
        resolvedToken: "12007306D30",
        status: "confirmed",
      }),
    ]);
  });

  it("turns unknown schedule tokens into placeholders even when an option matches", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "1",
        modelNumberRaw: "CPX 2X4 XXX",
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
            name: "Finish",
            position: 1,
            allowedValues: ["WH", "BK", "XXX"],
            required: true,
            evidence: "Finish column",
          },
        ],
      },
      sourceText: "CPX 2X4 XXX ordering guide Finish WH BK",
    });

    expect(validation.segments.find((segment) => segment.segment === "Finish")).toEqual(
      expect.objectContaining({
        status: "unresolved",
        intakeToken: "XXX",
        resolvedToken: formatUnresolvedPlaceholder("Finish"),
      })
    );
    expect(validation.finalTokens).not.toContain("XXX");
    expect(validation.unresolvedPlaceholders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          segment: "Finish",
          allowedValues: ["WH", "BK", "XXX"],
        }),
      ])
    );
  });

  it("does not confirm exact models containing unknown placeholders without a guide", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "1",
        modelNumberRaw: "ABC-XXX",
      },
      guide: null,
      sourceText: "ABC-XXX appears in the product text",
    });

    expect(validation.finalTokens).toEqual([]);
    expect(validation.unresolvedPlaceholders).toEqual([
      expect.objectContaining({ segment: "ordering_guide" }),
    ]);
  });

  it("includes spec sheet segment evidence on resolved fixtures", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: { fixtureId: "1", modelNumberRaw: "CPX 2X4 ALO8" },
      guide: {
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
      sourceText: "CPX 2X4 ALO8 ordering guide Size 2X4",
    });

    const resolved = buildResolvedFixture({
      fixture: { fixtureId: "1", modelNumberRaw: "CPX 2X4 ALO8" },
      manufacturer: "Lithonia",
      validation,
      evidence: [],
      searchAttempts: [],
      rejectedSources: [],
      officialSource: true,
    });

    expect(resolved.specSheetSegments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ segment: "Size", token: "2X4", status: "confirmed" }),
      ])
    );
  });

  it("resolves CRI from schedule technicalAttributes when model token is absent", () => {
    const validation = validateModelAgainstOrderingGuide({
      fixture: {
        fixtureId: "1",
        modelNumberRaw: "BPR 2X4",
        technicalAttributes: {
          cri: "80",
          colorTemp: "4000K",
        },
      },
      guide: {
        segments: [
          {
            name: "CRI",
            position: 0,
            allowedValues: ["80CRI", "90CRI"],
            required: true,
            evidence: "CRI column",
          },
          {
            name: "Color Temperature",
            position: 1,
            allowedValues: ["35K", "40K"],
            required: true,
            evidence: "Color temp column",
          },
        ],
      },
      sourceText: "BPR 2X4 ordering guide 80CRI 40K",
    });

    expect(validation.segments.find((segment) => segment.segment === "CRI")?.resolvedToken).toBe(
      "80CRI"
    );
    expect(
      validation.segments.find((segment) => segment.segment === "Color Temperature")?.resolvedToken
    ).toBe("40K");
    expect(validation.unresolvedPlaceholders).toHaveLength(0);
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
      options: {
        fastBatchMode: true,
        maxHeadlessPdfAttempts: 0,
        maxSearchAttemptsPerFixture: 4,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
      },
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
