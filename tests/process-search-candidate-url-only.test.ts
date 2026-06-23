import { describe, expect, it, vi } from "vitest";

import { processSearchCandidate } from "@/lib/services/spec-searcher/evidence-drilldown";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const fixture: SpecSearchInput = {
  fixtureId: "lp-mini",
  manufacturerRaw: "Light Projects",
  manufacturerNormalized: "Light Projects",
  modelNumberRaw: "4531 0 00 1 0 - 927 70",
  description: "LEDSTAR Mini spotlight",
};

describe("processSearchCandidate URL-only acceptance", () => {
  it("records a strong OEM PDF URL when fetch fails", async () => {
    const accumulator = {
      bestSource: null,
      guide: null,
      evidence: [],
      validation: { segments: [], unresolvedPlaceholders: [], finalTokens: [] },
    };

    const outcome = await processSearchCandidate(
      "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
      {
        fixture,
        manufacturer: "Light Projects",
        manufacturerDomain: "designlightprojects.co.uk",
        rankTokens: [],
        accumulator,
        fetchOfficial: vi.fn(async () => ({
          url: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
          domain: "designlightprojects.co.uk",
          title: "",
          mimeType: "application/pdf",
          text: "",
          fetchedAt: new Date().toISOString(),
          fetchStatus: "error" as const,
          sourceType: "manufacturer_pdf" as const,
        })),
        parseGuide: vi.fn(async () => ({ guide: null, orderingGuidePageNumbers: [] })),
        extractEvidence: vi.fn(() => []),
        validateGuide: vi.fn(() => ({
          segments: [],
          unresolvedPlaceholders: [],
          finalTokens: [],
        })),
      }
    );

    expect(outcome).toBe("fetch_failed");
    expect(accumulator.fallbackSpecSheetUrl).toBe(
      "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf"
    );
    expect(accumulator.specSheetUrl).toBeUndefined();
    expect(accumulator.productPageUrl).toContain("ledstar-ultimate-mini-spotlight");
  });
});
