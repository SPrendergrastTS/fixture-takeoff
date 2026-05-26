import { describe, expect, it } from "vitest";

import {
  formatSearchAttemptSource,
  summarizeSpecSearchTrace,
} from "@/lib/services/spec-searcher/spec-search-trace";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";

function baseResult(overrides: Partial<ResolvedFixture>): ResolvedFixture {
  return {
    fixtureId: "f1",
    status: "needs_review",
    unresolvedPlaceholders: [{ segment: "ordering_guide", reason: "missing" }],
    specSheetSegments: [],
    resolvedAttributes: {},
    unresolvedAttributes: {},
    confidenceScore: 0.32,
    confidenceLabel: "needs_review",
    evidence: [],
    rejectedSources: ["https://example.com/wrong.pdf"],
    searchAttempts: [
      {
        query: "site:designlightprojects.co.uk lp-ms-12",
        source: "proactive-openai-web-search",
        results: [{ url: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf", title: "", snippet: "", domain: "", rank: 1, sourceTypeGuess: "manufacturer_pdf", confidence: 0.9 }],
        timestamp: new Date().toISOString(),
        success: true,
      },
    ],
    nextActions: ["Find the cut-sheet PDF"],
    ...overrides,
  };
}

describe("spec search trace", () => {
  it("summarizes missing spec sheet with product page", () => {
    const summary = summarizeSpecSearchTrace(
      baseResult({
        productPageUrl: "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
      })
    );
    expect(summary.hasProductPage).toBe(true);
    expect(summary.hasSpecSheet).toBe(false);
    expect(summary.failureHeadline).toMatch(/no spec sheet PDF/i);
    expect(summary.topCandidateUrls[0]).toMatch(/lp-ms-12/);
  });

  it("formats attempt source labels", () => {
    expect(formatSearchAttemptSource("proactive-openai-web-search")).toMatch(/OpenAI/i);
    expect(formatSearchAttemptSource("openai-llm-browse")).toMatch(/LLM browse/i);
  });
});
