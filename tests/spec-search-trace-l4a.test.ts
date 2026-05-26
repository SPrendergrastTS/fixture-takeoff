import { describe, it } from "vitest";

import { createDeterministicWebSearchProvider } from "@/lib/services/spec-searcher/deterministic-web-search-provider";
import { runSpecSearcher } from "@/lib/services/spec-searcher/searcher-agent";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const fixture: SpecSearchInput = {
  fixtureId: "trace-l4a",
  tag: "L4A",
  manufacturerRaw: "Light Projects",
  manufacturerNormalized: "Light Projects",
  modelNumberRaw: "4531 0 00 1 0 - 927 70",
  description: "LEDSTAR Mini spotlight",
  searchHints: [],
};

describe("spec search trace L4A", () => {
  it.skipIf(!process.env.OPENAI_API_KEY?.trim())(
    "prints full agent trace for Light Projects 4531 mini",
    async () => {
      const fetchLog: string[] = [];
      const provider = createDeterministicWebSearchProvider([fixture]);
      const batch = await runSpecSearcher({
        fixtures: [fixture],
        options: {
          requireOfficialSource: false,
          maxSearchAttemptsPerFixture: 14,
          maxFetchedSourcesPerFixture: 14,
          maxHeadlessPdfAttempts: 12,
          useOpenAiWebSearchFallback: true,
        },
        runtime: {
          searchProvider: provider,
          onProgress: async (event) => {
            if (event.detail) fetchLog.push(`progress: ${event.detail}`);
          },
        },
      });

      const result =
        batch.resolved[0] ??
        batch.resolvedPartial[0] ??
        batch.needsReview[0] ??
        batch.notFound[0];

      console.log("\n=== FETCH LOG ===");
      for (const line of fetchLog) console.log(line);

      console.log("\n=== RESULT ===", JSON.stringify({
        status: result?.status,
        confidence: result?.confidenceScore,
        productPageUrl: result?.productPageUrl,
        specSheetUrl: result?.specSheetUrl,
        rejectedCount: result?.rejectedSources.length,
        attemptCount: result?.searchAttempts.length,
      }, null, 2));

      console.log("\n=== SEARCH ATTEMPTS ===");
      for (const attempt of result?.searchAttempts ?? []) {
        console.log(JSON.stringify({
          source: attempt.source,
          success: attempt.success,
          notes: attempt.notes,
          query: attempt.query.slice(0, 200),
          resultUrls: attempt.results.map((r) => r.url).slice(0, 8),
        }, null, 2));
      }

      console.log("\n=== REJECTED ===", result?.rejectedSources);
      console.log("\n=== NEXT ACTIONS ===", result?.nextActions);
    },
    180_000
  );
});
