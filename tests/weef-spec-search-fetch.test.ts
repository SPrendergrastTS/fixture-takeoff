import { describe, expect, it, vi } from "vitest";

import { normalizeWeEfSpecSheetPdfUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import { weEfDirectSpecUrlGuesses } from "@/lib/services/spec-searcher/fixture-intake-context";
import { processSearchCandidate } from "@/lib/services/spec-searcher/evidence-drilldown";
import { fetchSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const weefFixture: SpecSearchInput = {
  fixtureId: "weef-l1",
  tag: "L1",
  manufacturerRaw: "WE-EF",
  manufacturerNormalized: "WE-EF",
  modelNumberRaw: "139-2512",
  description: "FLC220 LED (GP)",
  intakeEvidence: [
    {
      field: "productName",
      value: "FLC220 LED (GP)",
      sourceFileId: "doc",
      sourceFileName: "schedule.pdf",
      evidenceText: "FLC220 LED (GP) Luminaire code: 139-2512",
      confidence: 0.9,
    },
  ],
};

describe("WE-EF spec fetch", () => {
  it("normalizes bare family PDF URLs before fetch", () => {
    const bare = "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf";
    expect(normalizeWeEfSpecSheetPdfUrl(bare)).toContain("locale=en-US");
  });

  it(
    "fetches and parses FLC220 ordering guide from api.we-ef.com",
    async () => {
      const accumulator = {
        bestSource: null as import("@/lib/services/spec-searcher/types").FetchedSource | null,
        guide: null,
        evidence: [],
        validation: { segments: [], unresolvedPlaceholders: [], finalTokens: [] },
      };

      const url = "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf";
      const outcome = await processSearchCandidate(url, {
        fixture: weefFixture,
        manufacturer: "WE-EF",
        manufacturerDomain: "we-ef.com",
        rankTokens: ["139-2512", "FLC220"],
        accumulator,
        fetchOfficial: fetchSearchResultSource,
        parseGuide: async (source) => {
          const { parseOrderingGuide } = await import(
            "@/lib/services/spec-searcher/ordering-guide-parser"
          );
          const { detectOrderingGuidePageNumbers } = await import(
            "@/lib/services/fixtureManufacturerModelConfiguration.service"
          );
          const guide = parseOrderingGuide(source);
          return {
            guide,
            orderingGuidePageNumbers: detectOrderingGuidePageNumbers(
              source.pdfText ?? source.text
            ),
          };
        },
        extractEvidence: vi.fn(() => []),
        validateGuide: vi.fn(() => ({
          segments: [],
          unresolvedPlaceholders: [],
          finalTokens: [],
        })),
      });

      expect(outcome).toBe("accepted");
      expect(accumulator.specSheetUrl).toContain("locale=en-US");
      expect(accumulator.bestSource?.fetchStatus).toBe("ok");
      expect(accumulator.guide?.segments.length ?? 0).toBeGreaterThan(1);
      expect(accumulator.guide?.segments.some((s) => s.name === "Catalog Number")).toBe(true);
    },
    60_000
  );

  it(
    "fetches and parses FLC210 ordering guide from flc210-led-gp slug",
    async () => {
      const fixture: SpecSearchInput = {
        fixtureId: "weef-l17",
        tag: "L17",
        manufacturerRaw: "WE-EF",
        manufacturerNormalized: "WE-EF",
        modelNumberRaw: "139-2391",
        description: "FLC210 LED",
        intakeEvidence: [
          {
            field: "productName",
            value: "FLC210 LED",
            sourceFileId: "doc",
            sourceFileName: "schedule.pdf",
            evidenceText: "FLC210 LED Luminaire code: 139-2391",
            confidence: 0.9,
          },
        ],
      };

      const accumulator = {
        bestSource: null as import("@/lib/services/spec-searcher/types").FetchedSource | null,
        guide: null,
        evidence: [],
        validation: { segments: [], unresolvedPlaceholders: [], finalTokens: [] },
      };

      for (const url of weEfDirectSpecUrlGuesses("FLC210 LED", "139-2391")) {
        const outcome = await processSearchCandidate(url, {
          fixture,
          manufacturer: "WE-EF",
          manufacturerDomain: "we-ef.com",
          rankTokens: ["139-2391", "FLC210"],
          accumulator,
          fetchOfficial: fetchSearchResultSource,
          parseGuide: async (source) => {
            const { parseOrderingGuide } = await import(
              "@/lib/services/spec-searcher/ordering-guide-parser"
            );
            const { detectOrderingGuidePageNumbers } = await import(
              "@/lib/services/fixtureManufacturerModelConfiguration.service"
            );
            const guide = parseOrderingGuide(source);
            return {
              guide,
              orderingGuidePageNumbers: detectOrderingGuidePageNumbers(
                source.pdfText ?? source.text
              ),
            };
          },
          extractEvidence: vi.fn(() => []),
          validateGuide: vi.fn(() => ({
            segments: [],
            unresolvedPlaceholders: [],
            finalTokens: [],
          })),
        });
        if (outcome === "accepted") break;
      }

      expect(accumulator.specSheetUrl).toContain("flc210-led-gp");
      expect(accumulator.bestSource?.fetchStatus).toBe("ok");
      expect(accumulator.guide?.segments.length ?? 0).toBeGreaterThan(1);
    },
    60_000
  );
});
