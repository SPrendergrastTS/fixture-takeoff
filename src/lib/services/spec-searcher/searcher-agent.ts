import { resolveManufacturer } from "@/lib/services/spec-searcher/manufacturer-resolver";
import { planSearchQueries } from "@/lib/services/spec-searcher/query-planner";
import { fetchSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import { parseOrderingGuide } from "@/lib/services/spec-searcher/ordering-guide-parser";
import { extractSpecFacts } from "@/lib/services/spec-searcher/spec-extractor";
import { validateModelAgainstOrderingGuide } from "@/lib/services/spec-searcher/model-validator";
import { buildResolvedFixture } from "@/lib/services/spec-searcher/resolution-builder";
import { rankSearchResults, guessResultSourceType } from "@/lib/services/spec-searcher/result-ranker";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { createNoOpWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import type {
  ResolvedFixture,
  SearchAttempt,
  SearchResult,
  SpecEvidence,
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

    const result = await searchOneFixture(fixture, options, provider, cache, fetchSource);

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

function isOfficialManufacturerDomain(
  sourceDomain: string,
  manufacturerDomain: string | null | undefined
): boolean {
  if (!manufacturerDomain) return true;
  const src = sourceDomain.replace(/^www\./, "").toLowerCase();
  const mfr = manufacturerDomain.replace(/^www\./, "").toLowerCase();
  if (src === mfr || src.endsWith(`.${mfr}`) || src.includes(mfr)) return true;
  if (src.includes("acuitybrands.com") && mfr.includes("acuitybrands.com")) return true;
  return false;
}

async function searchOneFixture(
  fixture: SpecSearchInput,
  options: Required<SpecSearchOptions>,
  provider: WebSearchProvider,
  cache: InMemorySpecSearcherCache,
  fetchSource: typeof fetchSearchResultSource
): Promise<ResolvedFixture> {
  const manufacturerResolution = resolveManufacturer(fixture);
  const cachedDomain = await cache.getManufacturerDomain(manufacturerResolution.manufacturer);
  const manufacturerDomain = cachedDomain ?? manufacturerResolution.domain;

  if (manufacturerDomain && !cachedDomain) {
    await cache.setManufacturerDomain(manufacturerResolution.manufacturer, manufacturerDomain);
  }

  const queries = planSearchQueries({ fixture, manufacturerDomain });
  const searchAttempts: SearchAttempt[] = [];
  const rejectedSources: string[] = [];
  let ranked: SearchResult[] = [];
  let officialAttempts = 0;
  let distributorAttempts = 0;

  for (const query of queries) {
    if (searchAttempts.length >= options.maxSearchAttemptsPerFixture) break;
    if (officialAttempts >= options.maxOfficialDomainSearches && !query.includes("site:")) {
      continue;
    }

    const rawResults = await provider.searchWeb(query);
    const enriched = rawResults.map((result, index) => ({
      ...result,
      rank: index + 1,
      sourceTypeGuess: result.sourceTypeGuess ?? guessResultSourceType(result.url, result.snippet),
    }));
    ranked = rankSearchResults([...ranked, ...enriched]);

    searchAttempts.push({
      query,
      source: provider.name,
      results: enriched,
      timestamp: new Date().toISOString(),
      success: enriched.length > 0,
    });

    if (query.includes("site:")) officialAttempts += 1;
    else if (/distributor|supply|wholesale/i.test(query)) distributorAttempts += 1;

    const top = ranked[0];
    if (top && top.confidence >= 0.85 && top.sourceTypeGuess === "manufacturer_pdf") {
      break;
    }
  }

  const candidates = ranked.slice(0, options.maxFetchedSourcesPerFixture);
  let bestSource = null;
  let guide = null;
  let evidence: SpecEvidence[] = [];
  let validation = validateModelAgainstOrderingGuide({
    fixture,
    guide: null,
    sourceText: "",
  });

  for (const candidate of candidates) {
    const fetched = await fetchSource(candidate.url);
    if (fetched.fetchStatus !== "ok") {
      rejectedSources.push(candidate.url);
      continue;
    }

    const officialSource = isOfficialManufacturerDomain(fetched.domain, manufacturerDomain);

    if (options.requireOfficialSource && !officialSource) {
      rejectedSources.push(candidate.url);
      continue;
    }

    const facts = extractSpecFacts(fetched, fixture.modelNumberRaw);
    guide = parseOrderingGuide(fetched);
    validation = validateModelAgainstOrderingGuide({
      fixture,
      guide,
      sourceText: fetched.text,
    });
    evidence = facts.evidence;
    bestSource = fetched;

    if (guide && validation.unresolvedPlaceholders.length === 0) break;
    if (facts.evidence.some((e) => e.field === "modelNumberRaw")) break;
  }

  const officialSource = Boolean(
    bestSource && isOfficialManufacturerDomain(bestSource.domain, manufacturerDomain)
  );

  return buildResolvedFixture({
    fixture,
    manufacturer: manufacturerResolution.manufacturer,
    manufacturerDomain,
    source: bestSource,
    guide,
    validation,
    evidence,
    searchAttempts,
    rejectedSources,
    officialSource,
  });
}

export type {
  SpecSearchInput,
  ResolvedFixture,
  SpecSearchBatchResult,
} from "@/lib/services/spec-searcher/types";

export { DEFAULT_OPTIONS as DEFAULT_SPEC_SEARCH_OPTIONS };
