import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { loadFixtureReferenceImagePng } from "@/lib/services/fixture-intake/intake-schedule-image.service";
import { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search-input.mapper";
import { createDeterministicWebSearchProvider } from "@/lib/services/spec-searcher/deterministic-web-search-provider";
import { runSpecFinder } from "@/lib/services/spec-searcher/spec-finder-agent";
import type { SpecFindProgressCallback } from "@/lib/services/spec-searcher/spec-finder-agent";
import type { SpecFindBatchResult, SpecFindResult, SpecSearchInput } from "@/lib/services/spec-searcher/types";

async function mapSeedsToSpecSearchInputs(
  seeds: FixtureSeed[],
  options?: {
    pdfBytes?: Uint8Array;
    loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
  }
): Promise<SpecSearchInput[]> {
  return Promise.all(
    seeds.map(async (seed) => {
      const input = mapFixtureSeedToSpecSearchInput(seed);
      const image = await loadFixtureReferenceImagePng({
        fixture: input,
        scheduleProductImageFileId: seed.scheduleProductImageFileId,
        pdfBytes: options?.pdfBytes,
        loadFileBytes: options?.loadFileBytes,
      });
      if (image) input.referenceImagePng = new Uint8Array(image);
      return input;
    })
  );
}

export async function runFixtureIntakeSpecFind(
  seeds: FixtureSeed[],
  options?: {
    onProgress?: SpecFindProgressCallback;
    pdfBytes?: Uint8Array;
    loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
  }
): Promise<SpecFindBatchResult> {
  const fixtures = await mapSeedsToSpecSearchInputs(seeds, options);
  const searchProvider = createDeterministicWebSearchProvider(fixtures);

  return runSpecFinder({
    fixtures,
    options: {
      requireOfficialSource: false,
      fastBatchMode: true,
      maxConcurrency: 8,
      maxSearchAttemptsPerFixture: 12,
      maxFetchedSourcesPerFixture: 10,
      maxOfficialDomainSearches: 6,
      maxHeadlessPdfAttempts: 3,
      useOpenAiWebSearchFallback: true,
    },
    runtime: {
      searchProvider,
      onProgress: options?.onProgress,
    },
  });
}

export function flattenSpecFindResults(batch: SpecFindBatchResult): SpecFindResult[] {
  return [...batch.found, ...batch.partial, ...batch.needsReview, ...batch.notFound];
}
