import { fetchSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import {
  configureOneFixture,
  type ModelConfigureProgressCallback,
} from "@/lib/services/spec-searcher/model-config-agent";
import {
  findOneFixture,
  type SpecFindProgressCallback,
} from "@/lib/services/spec-searcher/spec-finder-agent";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { createNoOpWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import type {
  ResolvedFixture,
  SpecSearchBatchResult,
  SpecSearchInput,
  SpecSearchOptions,
  WebSearchProvider,
} from "@/lib/services/spec-searcher/types";
import { DEFAULT_SPEC_SEARCH_OPTIONS as DEFAULT_OPTIONS } from "@/lib/services/spec-searcher/types";

export type SpecSearchProgressEvent = {
  fixtureId: string;
  tag?: string;
  phase: "pending" | "searching" | "validating" | "done" | "error";
  detail?: string;
  resolved?: ResolvedFixture;
};

export type SpecSearchProgressCallback = (
  event: SpecSearchProgressEvent
) => void | Promise<void>;

export type SpecSearcherRuntime = {
  searchProvider?: WebSearchProvider;
  cache?: InMemorySpecSearcherCache;
  fetchSource?: typeof fetchSearchResultSource;
  onProgress?: SpecSearchProgressCallback;
};

export async function runSpecSearcher(input: {
  projectId?: string;
  fixtures: SpecSearchInput[];
  options?: SpecSearchOptions;
  runtime?: SpecSearcherRuntime;
}): Promise<SpecSearchBatchResult> {
  const options = { ...DEFAULT_OPTIONS, ...input.options };
  const runtime = input.runtime ?? {};
  const provider = runtime.searchProvider ?? createNoOpWebSearchProvider();
  const cache = runtime.cache ?? new InMemorySpecSearcherCache();
  const fetchSource = runtime.fetchSource ?? fetchSearchResultSource;

  const resolved: ResolvedFixture[] = [];
  const resolvedPartial: ResolvedFixture[] = [];
  const needsReview: ResolvedFixture[] = [];
  const notFound: ResolvedFixture[] = [];

  for (const fixture of input.fixtures) {
    const tag = fixture.tag?.trim() || fixture.fixtureId;
    await runtime.onProgress?.({
      fixtureId: fixture.fixtureId,
      tag,
      phase: "searching",
      detail: "Planning OEM search queries…",
    });

    const specFind = await findOneFixture(fixture, options, provider, cache, fetchSource);

    await runtime.onProgress?.({
      fixtureId: fixture.fixtureId,
      tag,
      phase: "validating",
      detail: "Validating model against ordering guide…",
    });

    const result = await configureOneFixture(fixture, specFind, options);

    await runtime.onProgress?.({
      fixtureId: fixture.fixtureId,
      tag,
      phase:
        result.status === "not_found"
          ? "error"
          : result.status === "needs_review" || result.status === "conflicting_sources"
            ? "validating"
            : "done",
      detail:
        result.status === "resolved"
          ? "Spec sheet matched"
          : result.status === "resolved_partial"
            ? "Partial OEM match"
            : result.status === "not_found"
              ? "No OEM spec found"
              : "Needs review",
      resolved: result,
    });

    switch (result.status) {
      case "resolved":
        resolved.push(result);
        break;
      case "resolved_partial":
        resolvedPartial.push(result);
        break;
      case "needs_review":
      case "conflicting_sources":
        needsReview.push(result);
        break;
      default:
        notFound.push(result);
    }
  }

  const all = [...resolved, ...resolvedPartial, ...needsReview, ...notFound];
  const averageConfidence =
    all.length > 0 ? all.reduce((sum, r) => sum + r.confidenceScore, 0) / all.length : 0;

  return {
    projectId: input.projectId,
    resolved,
    resolvedPartial,
    needsReview,
    notFound,
    summary: {
      total: all.length,
      resolved: resolved.length,
      resolvedPartial: resolvedPartial.length,
      needsReview: needsReview.length,
      notFound: notFound.length,
      averageConfidence,
    },
  };
}

export type {
  SpecSearchInput,
  ResolvedFixture,
  SpecSearchBatchResult,
  SpecFindResult,
  SpecFindBatchResult,
} from "@/lib/services/spec-searcher/types";

export { DEFAULT_OPTIONS as DEFAULT_SPEC_SEARCH_OPTIONS };
export { runSpecFinder, findOneFixture } from "@/lib/services/spec-searcher/spec-finder-agent";
export type { SpecFindProgressCallback, SpecFinderRuntime } from "@/lib/services/spec-searcher/spec-finder-agent";
export {
  runModelConfigurer,
  configureOneFixture,
  isSpecFindReadyForModelConfigure,
} from "@/lib/services/spec-searcher/model-config-agent";
export type {
  ModelConfigureInput,
  ModelConfigureProgressCallback,
} from "@/lib/services/spec-searcher/model-config-agent";
