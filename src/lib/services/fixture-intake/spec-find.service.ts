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
    loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
    projectContextLines?: readonly string[];
  }
): Promise<SpecSearchInput[]> {
  return Promise.all(
    seeds.map(async (seed) => {
      const input = mapFixtureSeedToSpecSearchInput(seed);
      const projectContextLines = normalizeProjectContextLines(options?.projectContextLines);
      if (projectContextLines.length > 0) {
        input.projectContextLines = projectContextLines;
      }
      const image = await loadFixtureReferenceImagePng({
        fixture: input,
        scheduleProductImageFileId: seed.scheduleProductImageFileId,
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
    loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
    projectContextLines?: readonly string[];
    deepSearch?: boolean;
  }
): Promise<SpecFindBatchResult> {
  const fixtures = await mapSeedsToSpecSearchInputs(seeds, options);
  const searchProvider = createDeterministicWebSearchProvider(fixtures);
  const deepSearch = options?.deepSearch ?? false;

  return runSpecFinder({
    fixtures,
    options: {
      requireOfficialSource: false,
      fastBatchMode: true,
      maxConcurrency: 8,
      maxSearchAttemptsPerFixture: deepSearch ? 12 : 5,
      maxFetchedSourcesPerFixture: deepSearch ? 10 : 4,
      maxOfficialDomainSearches: deepSearch ? 6 : 2,
      maxHeadlessPdfAttempts: deepSearch ? 3 : 1,
      useOpenAiWebSearchFallback: deepSearch,
    },
    runtime: {
      searchProvider,
      onProgress: options?.onProgress,
    },
  });
}

function normalizeProjectContextLines(lines: readonly string[] | undefined): string[] {
  if (!lines?.length) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const trimmed = line.replace(/\s+/g, " ").trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed.slice(0, 700));
    if (out.length >= 160) break;
  }
  return out;
}

export function flattenSpecFindResults(batch: SpecFindBatchResult): SpecFindResult[] {
  return [...batch.found, ...batch.partial, ...batch.needsReview, ...batch.notFound];
}
