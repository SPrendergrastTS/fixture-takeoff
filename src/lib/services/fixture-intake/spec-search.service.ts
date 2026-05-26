import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search-input.mapper";
import { runSpecSearcher } from "@/lib/services/spec-searcher/searcher-agent";
import type { SpecSearchProgressCallback } from "@/lib/services/spec-searcher/searcher-agent";
import { createDeterministicWebSearchProvider } from "@/lib/services/spec-searcher/deterministic-web-search-provider";
import type {
  ResolvedFixture,
  SpecSearchBatchResult,
} from "@/lib/services/spec-searcher/types";

export { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search-input.mapper";

export async function runFixtureIntakeSpecSearch(
  seeds: FixtureSeed[],
  options?: { onProgress?: SpecSearchProgressCallback }
): Promise<SpecSearchBatchResult> {
  const fixtures = seeds.map(mapFixtureSeedToSpecSearchInput);
  const searchProvider = createDeterministicWebSearchProvider(fixtures);

  return runSpecSearcher({
    fixtures,
    options: {
      requireOfficialSource: false,
      maxSearchAttemptsPerFixture: 14,
      maxFetchedSourcesPerFixture: 14,
      maxOfficialDomainSearches: 8,
      maxHeadlessPdfAttempts: 12,
      useOpenAiWebSearchFallback: true,
    },
    runtime: {
      searchProvider,
      onProgress: options?.onProgress,
    },
  });
}

export function flattenResolvedFixtures(
  batch: SpecSearchBatchResult
): ResolvedFixture[] {
  return [
    ...batch.resolved,
    ...batch.resolvedPartial,
    ...batch.needsReview,
    ...batch.notFound,
  ];
}
