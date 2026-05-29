import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search-input.mapper";
import { runModelConfigurer } from "@/lib/services/spec-searcher/model-config-agent";
import type { ModelConfigureProgressCallback } from "@/lib/services/spec-searcher/model-config-agent";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";

export async function runFixtureIntakeModelConfigure(
  items: Array<{ seed: FixtureSeed; specFind: SpecFindResult }>,
  options?: { onProgress?: ModelConfigureProgressCallback }
): Promise<ReturnType<typeof runModelConfigurer>> {
  return runModelConfigurer({
    items: items.map(({ seed, specFind }) => ({
      fixture: mapFixtureSeedToSpecSearchInput(seed),
      specFind,
    })),
    options: {
      maxConcurrency: 4,
    },
    onProgress: options?.onProgress,
  });
}

export function flattenModelConfigureResults(batch: {
  resolved: ResolvedFixture[];
  resolvedPartial: ResolvedFixture[];
  needsReview: ResolvedFixture[];
  notFound: ResolvedFixture[];
}): ResolvedFixture[] {
  return [
    ...batch.resolved,
    ...batch.resolvedPartial,
    ...batch.needsReview,
    ...batch.notFound,
  ];
}
