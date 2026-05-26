import { resolveManufacturer } from "@/lib/services/spec-searcher/manufacturer-resolver";
import { planSearchQueries } from "@/lib/services/spec-searcher/query-planner";
import { fetchSearchResultSource, fetchOfficialSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import { parseOrderingGuide } from "@/lib/services/spec-searcher/ordering-guide-parser";
import {
  enrichOrderingGuideFromVision,
  orderingGuideNeedsVisionEnrichment,
} from "@/lib/services/spec-searcher/ordering-guide-vision";
import { detectOrderingGuidePageNumbers } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { extractSpecFacts } from "@/lib/services/spec-searcher/spec-extractor";
import { validateModelAgainstOrderingGuide } from "@/lib/services/spec-searcher/model-validator";
import { buildResolvedFixture } from "@/lib/services/spec-searcher/resolution-builder";
import { rankSearchResults, guessResultSourceType } from "@/lib/services/spec-searcher/result-ranker";
import { searchManufacturerSourcesWithOpenAi } from "@/lib/services/spec-searcher/openai-web-search";
import { isOpenAiConfigured } from "@/lib/env";
import { resolveOfficialManufacturerSite } from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { lightProjectsDirectUrlGuesses } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import { fixtureProductName, intakeScheduleEvidenceLines } from "@/lib/services/spec-searcher/fixture-intake-context";
import { runIntakeFirstSpecResearch } from "@/lib/services/spec-searcher/intake-spec-research";
import {
  applyValidatedSource,
  collectPriorityDirectSpecUrls,
  drillSpecSheetFromProductPage,
  guessProductPageUrls,
  isOemEvidenceComplete,
  isQualifyingProductPageUrl,
  processSearchCandidate,
  type EvidenceAccumulator,
} from "@/lib/services/spec-searcher/evidence-drilldown";
import {
  rankLightProjectsDirectUrlGuesses,
  scoreLightProjectsSpecUrlForSchedule,
} from "@/lib/services/spec-searcher/spec-sheet-identity";
import {
  modelSearchTokens,
  productNameSearchQueries,
  allowedDomainsForBrand,
  hostnameFromUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { createNoOpWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import type {
  OrderingGuide,
  ResolvedFixture,
  SearchAttempt,
  SearchResult,
  SpecEvidence,
  SpecSearchBatchResult,
  SpecSearchInput,
  SpecSearchOptions,
  WebSearchProvider,
  FetchedSource,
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
  manufacturer: string,
  manufacturerDomain: string | null | undefined
): boolean {
  if (!manufacturerDomain) return true;
  const src = sourceDomain.replace(/^www\./, "").toLowerCase();
  const allowed = allowedDomainsForBrand(manufacturer, manufacturerDomain);
  if (
    allowed.some((domain) => {
      const d = domain.replace(/^www\./, "").toLowerCase();
      return src === d || src.endsWith(`.${d}`);
    })
  ) {
    return true;
  }
  if (src.includes("acuitybrands.com") && manufacturerDomain.includes("acuitybrands.com")) {
    return true;
  }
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
  let manufacturerDomain = cachedDomain ?? manufacturerResolution.domain;

  if (!manufacturerDomain && options.useOpenAiWebSearchFallback && isOpenAiConfigured()) {
    const site = await resolveOfficialManufacturerSite(manufacturerResolution.manufacturer);
    if (site?.officialDomain) {
      manufacturerDomain = site.officialDomain.replace(/^www\./, "");
    }
  }

  if (manufacturerDomain && !cachedDomain) {
    await cache.setManufacturerDomain(manufacturerResolution.manufacturer, manufacturerDomain);
  }

  const allowedDomains = manufacturerDomain
    ? allowedDomainsForBrand(manufacturerResolution.manufacturer, manufacturerDomain)
    : [];
  const fetchBudget: { remainingHeadlessPdfAttempts: number } = {
    remainingHeadlessPdfAttempts: options.maxHeadlessPdfAttempts,
  };
  const fetchOfficial = (url: string) => {
    if (fetchSource !== fetchSearchResultSource) {
      return fetchSource(url);
    }
    return fetchOfficialSearchResultSource(url, allowedDomains, fetchBudget);
  };

  const queries = planSearchQueries({
    fixture,
    manufacturerDomain,
    manufacturer: manufacturerResolution.manufacturer,
  });
  const searchAttempts: SearchAttempt[] = [];
  const rejectedSources: string[] = [];
  let ranked: SearchResult[] = [];
  let officialAttempts = 0;
  let distributorAttempts = 0;

  const rankTokens = [
    ...(fixture.modelNumberRaw?.trim()
      ? modelSearchTokens(fixture.modelNumberRaw)
      : []),
    ...(fixture.description?.trim()
      ? productNameSearchQueries(fixture.description).slice(0, 4)
      : []),
    ...(fixtureProductName(fixture)
      ? productNameSearchQueries(fixtureProductName(fixture)!).slice(0, 4)
      : []),
  ];

  const acc = {
    bestSource: null as FetchedSource | null,
    guide: null as OrderingGuide | null,
    orderingGuidePageNumbers: undefined as number[] | undefined,
    productPageUrl: undefined as string | undefined,
    specSheetUrl: undefined as string | undefined,
    evidence: [] as SpecEvidence[],
    validation: validateModelAgainstOrderingGuide({
      fixture,
      guide: null,
      sourceText: "",
    }),
  };

  const applyBase = {
    fixture,
    accumulator: acc,
    parseGuide: parseOrderingGuideForSource,
    extractEvidence: (source: FetchedSource) =>
      extractSpecFacts(source, fixture.modelNumberRaw).evidence,
    validateGuide: (guide: OrderingGuide | null, sourceText: string) =>
      validateModelAgainstOrderingGuide({ fixture, guide, sourceText }),
  };

  const processBase = {
    ...applyBase,
    manufacturer: manufacturerResolution.manufacturer,
    manufacturerDomain,
    rankTokens,
    fetchOfficial,
  };

  if (options.useOpenAiWebSearchFallback && isOpenAiConfigured()) {
    await runIntakeFirstSpecResearch({
      fixture,
      manufacturer: manufacturerResolution.manufacturer,
      manufacturerDomain,
      allowedDomains,
      accumulator: acc,
      searchAttempts,
      rejectedSources,
      fetchOfficial,
      parseGuide: applyBase.parseGuide,
      extractEvidence: applyBase.extractEvidence,
      validateGuide: applyBase.validateGuide,
    });
  }

  for (const query of queries) {
    if (isOemEvidenceComplete(acc)) break;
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
  }

  if (
    !isOemEvidenceComplete(acc) &&
    options.useOpenAiWebSearchFallback &&
    isOpenAiConfigured()
  ) {
    ranked = await mergeOpenAiWebSearchResults({
      fixture,
      manufacturer: manufacturerResolution.manufacturer,
      manufacturerDomain,
      queries: queries.slice(0, 8),
      ranked,
      searchAttempts,
      stage: "proactive-openai-web-search",
      notes: "OpenAI web_search merged with deterministic OEM candidates.",
      intakeScheduleLines: intakeScheduleEvidenceLines(fixture),
    });
  }

  let candidates = buildSortedSearchCandidates({
    ranked,
    fixture,
    manufacturerDomain,
    maxFetched: options.maxFetchedSourcesPerFixture,
  });
  const isLightProjects =
    (manufacturerDomain ?? "").replace(/^www\./, "").toLowerCase() ===
    "designlightprojects.co.uk";

  const tryCandidateUrl = async (url: string): Promise<void> => {
    if (isOemEvidenceComplete(acc)) return;
    if (
      options.requireOfficialSource &&
      !isOfficialManufacturerDomain(
        hostnameFromUrl(url) ?? "",
        manufacturerResolution.manufacturer,
        manufacturerDomain
      )
    ) {
      rejectedSources.push(url);
      return;
    }
    const outcome = await processSearchCandidate(url, processBase);
    if (outcome === "identity_rejected") rejectedSources.push(url);
  };

  for (const candidate of candidates) {
    await tryCandidateUrl(candidate.url);
    if (isOemEvidenceComplete(acc)) break;
  }

  if (
    !isOemEvidenceComplete(acc) &&
    options.useOpenAiWebSearchFallback &&
    isOpenAiConfigured()
  ) {
    ranked = await mergeOpenAiWebSearchResults({
      fixture,
      manufacturer: manufacturerResolution.manufacturer,
      manufacturerDomain,
      queries: [
        ...queries.slice(0, 4),
        `${manufacturerResolution.manufacturer} ${fixture.modelNumberRaw ?? ""} official spec sheet pdf`.trim(),
        manufacturerDomain
          ? `site:${manufacturerDomain} ${fixture.modelNumberRaw ?? fixture.description ?? ""} ordering guide pdf`
          : "",
      ].filter(Boolean),
      ranked,
      searchAttempts,
      stage: "extended-openai-web-search",
      notes: "Extended OpenAI web_search after initial OEM fetches were incomplete.",
    });
    candidates = buildSortedSearchCandidates({
      ranked,
      fixture,
      manufacturerDomain,
      maxFetched: options.maxFetchedSourcesPerFixture,
    });
    for (const candidate of candidates) {
      if (isOemEvidenceComplete(acc)) break;
      await tryCandidateUrl(candidate.url);
    }
  }

  if (
    !isOemEvidenceComplete(acc) &&
    options.useOpenAiWebSearchFallback &&
    isOpenAiConfigured()
  ) {
    await runLlmBrowseSpecRescue({
      fixture,
      manufacturer: manufacturerResolution.manufacturer,
      manufacturerDomain,
      allowedDomains,
      acc,
      ensureProductPage: () => {
        if (isQualifyingProductPageUrl(acc.productPageUrl)) return;
        for (const url of guessProductPageUrls(fixture, manufacturerDomain)) {
          acc.productPageUrl = url;
          break;
        }
        if (!acc.productPageUrl && manufacturerDomain) {
          acc.productPageUrl = `https://${manufacturerDomain.replace(/^www\./, "")}/`;
        }
      },
      tryCandidateUrl,
      searchAttempts,
    });
  }

  const ensureProductPage = (): void => {
    if (isQualifyingProductPageUrl(acc.productPageUrl)) return;
    for (const url of guessProductPageUrls(fixture, manufacturerDomain)) {
      acc.productPageUrl = url;
      break;
    }
  };

  const drillFromProductPage = async (stage: string): Promise<void> => {
    ensureProductPage();
    if (!isQualifyingProductPageUrl(acc.productPageUrl) || acc.specSheetUrl) return;

    const drilled = await drillSpecSheetFromProductPage({
      fixture,
      productPageUrl: acc.productPageUrl!,
      manufacturer: manufacturerResolution.manufacturer,
      manufacturerDomain,
      rankTokens,
      allowedDomains,
      fetchOfficial,
      useLlmBrowse: options.useOpenAiWebSearchFallback && isOpenAiConfigured(),
    });

    if (!drilled?.source || !drilled.specSheetUrl) return;

    const applied = await applyValidatedSource({
      ...applyBase,
      workingSource: drilled.source,
      productPageUrl: acc.productPageUrl,
      specSheetUrl: drilled.specSheetUrl,
    });
    if (!applied) return;

    searchAttempts.push({
      query: `${stage}:${acc.productPageUrl}`,
      source: stage.startsWith("headless") ? "headless-preview" : "deterministic-oem",
      results: [],
      timestamp: new Date().toISOString(),
      success: true,
      notes: drilled.notes ?? `Spec PDF resolved from product page drill-down`,
    });
  };

  if (!isOemEvidenceComplete(acc)) {
    await drillFromProductPage("product-page-drill");
  }

  if (!isOemEvidenceComplete(acc) && allowedDomains.length > 0 && isLightProjects) {
    const tried = new Set(candidates.map((candidate) => candidate.url));
    const rescueUrls = rankLightProjectsDirectUrlGuesses(
      fixture.description,
      fixture.modelNumberRaw,
      lightProjectsDirectUrlGuesses(fixture.description, fixture.modelNumberRaw).filter(
        (url) => !tried.has(url)
      )
    );

    for (const url of rescueUrls.slice(0, 8)) {
      if (isOemEvidenceComplete(acc)) break;
      await tryCandidateUrl(url);
      if (!acc.specSheetUrl && isQualifyingProductPageUrl(url)) {
        acc.productPageUrl = acc.productPageUrl ?? url;
      }
      if (!isOemEvidenceComplete(acc) && isQualifyingProductPageUrl(acc.productPageUrl)) {
        await drillFromProductPage(`direct-guess:${url}`);
      }
    }
  }

  if (!isOemEvidenceComplete(acc)) {
    await drillFromProductPage("final-product-page-drill");
  }

  ensureProductPage();

  const officialSource = Boolean(
    (acc.bestSource &&
      isOfficialManufacturerDomain(
        acc.bestSource.domain,
        manufacturerResolution.manufacturer,
        manufacturerDomain
      )) ||
      (acc.productPageUrl &&
        isOfficialManufacturerDomain(
          hostnameFromUrl(acc.productPageUrl) ?? "",
          manufacturerResolution.manufacturer,
          manufacturerDomain
        )) ||
      (acc.specSheetUrl &&
        isOfficialManufacturerDomain(
          hostnameFromUrl(acc.specSheetUrl) ?? "",
          manufacturerResolution.manufacturer,
          manufacturerDomain
        ))
  );

  return buildResolvedFixture({
    fixture,
    manufacturer: manufacturerResolution.manufacturer,
    manufacturerDomain,
    source: acc.bestSource,
    productPageUrl: acc.productPageUrl,
    specSheetUrl: acc.specSheetUrl ?? acc.fallbackSpecSheetUrl,
    guide: acc.guide,
    orderingGuidePageNumbers: acc.orderingGuidePageNumbers,
    validation: acc.validation,
    evidence: acc.evidence,
    searchAttempts,
    rejectedSources,
    officialSource,
  });
}

async function mergeOpenAiWebSearchResults(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
  queries: readonly string[];
  ranked: SearchResult[];
  searchAttempts: SearchAttempt[];
  stage: string;
  notes: string;
  intakeScheduleLines?: readonly string[];
}): Promise<SearchResult[]> {
  const rescued = await searchManufacturerSourcesWithOpenAi({
    manufacturer: input.manufacturer,
    model: input.fixture.modelNumberRaw,
    description: fixtureProductName(input.fixture) ?? input.fixture.description,
    manufacturerDomain: input.manufacturerDomain,
    queries: input.queries,
    intakeScheduleLines:
      input.intakeScheduleLines ?? intakeScheduleEvidenceLines(input.fixture),
  });
  if (rescued.length === 0) return input.ranked;

  input.searchAttempts.push({
    query: input.queries.join(" | "),
    source: input.stage,
    results: rescued,
    timestamp: new Date().toISOString(),
    success: true,
    notes: input.notes,
  });

  return rankSearchResults([
    ...input.ranked,
    ...rescued.map((result, index) => ({
      ...result,
      rank: input.ranked.length + index + 1,
      sourceTypeGuess:
        result.sourceTypeGuess ?? guessResultSourceType(result.url, result.snippet),
    })),
  ]);
}

function buildSortedSearchCandidates(input: {
  ranked: SearchResult[];
  fixture: SpecSearchInput;
  manufacturerDomain?: string | null;
  maxFetched: number;
}): SearchResult[] {
  const isLightProjects =
    (input.manufacturerDomain ?? "").replace(/^www\./, "").toLowerCase() ===
    "designlightprojects.co.uk";
  const priorityUrls = collectPriorityDirectSpecUrls(input.fixture, input.manufacturerDomain);
  const seen = new Set<string>();
  const merged: SearchResult[] = [];

  for (const url of priorityUrls) {
    if (seen.has(url)) continue;
    seen.add(url);
    merged.push({
      title: decodeURIComponent(url.split("/").pop() ?? "OEM source").replace(/[-_+]/g, " "),
      url,
      snippet: "Priority direct OEM URL",
      domain: hostnameFromUrl(url)?.replace(/^www\./, "") ?? "",
      rank: merged.length + 1,
      sourceTypeGuess: guessResultSourceType(url, url),
      confidence: /\.pdf(?:\?|#|$)/i.test(url) ? 0.95 : 0.9,
    });
  }

  for (const result of input.ranked) {
    if (seen.has(result.url)) continue;
    seen.add(result.url);
    merged.push({ ...result, rank: merged.length + 1 });
  }

  const sorted = [...merged].sort((a, b) => {
    if (isLightProjects && input.fixture.modelNumberRaw?.trim()) {
      const lpDiff =
        scoreLightProjectsSpecUrlForSchedule(
          b.url,
          input.fixture.modelNumberRaw,
          input.fixture.description
        ) -
        scoreLightProjectsSpecUrlForSchedule(
          a.url,
          input.fixture.modelNumberRaw,
          input.fixture.description
        );
      if (lpDiff !== 0) return lpDiff;
    }
    const pdfScore = (url: string) =>
      /\.pdf(?:\?|#|$)|\/downloads\/specs\//i.test(url) ? 1 : 0;
    const pdfDiff = pdfScore(b.url) - pdfScore(a.url);
    if (pdfDiff !== 0) return pdfDiff;
    return a.rank - b.rank;
  });

  return sorted.slice(0, input.maxFetched);
}

async function runLlmBrowseSpecRescue(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
  allowedDomains: readonly string[];
  acc: EvidenceAccumulator;
  ensureProductPage: () => void;
  tryCandidateUrl: (url: string) => Promise<void>;
  searchAttempts: SearchAttempt[];
}): Promise<void> {
  input.ensureProductPage();
  const pageUrl =
    input.acc.productPageUrl ??
    guessProductPageUrls(input.fixture, input.manufacturerDomain)[0] ??
    (input.manufacturerDomain
      ? `https://${input.manufacturerDomain.replace(/^www\./, "")}/`
      : null);
  if (!pageUrl) return;

  const llmBrowse = await resolveSpecSheetViaLlmBrowse({
    url: pageUrl,
    manufacturer: input.manufacturer,
    model: input.fixture.modelNumberRaw ?? null,
    productName: input.fixture.description ?? null,
    allowedDomains: input.allowedDomains,
  });

  input.searchAttempts.push({
    query: `llm-browse:${pageUrl}`,
    source: "openai-llm-browse",
    results: llmBrowse.allDownloads.map((download, index) => ({
      title: download.label,
      url: download.url,
      snippet: download.kind,
      domain: hostnameFromUrl(download.url)?.replace(/^www\./, "") ?? "",
      rank: index + 1,
      sourceTypeGuess: "manufacturer_pdf" as const,
      confidence: 0.8,
    })),
    timestamp: new Date().toISOString(),
    success: Boolean(llmBrowse.pdfFinalUrl),
    notes: llmBrowse.pdfFinalUrl
      ? `LLM browse verified PDF at ${llmBrowse.pdfFinalUrl}`
      : "LLM browse did not verify a spec PDF",
  });

  if (llmBrowse.pdfFinalUrl) {
    await input.tryCandidateUrl(llmBrowse.pdfFinalUrl);
  }

  for (const attempt of llmBrowse.attempts) {
    if (attempt.outcome !== "pdf" || !attempt.finalUrl) continue;
    if (attempt.finalUrl === llmBrowse.pdfFinalUrl) continue;
    await input.tryCandidateUrl(attempt.finalUrl);
    if (isOemEvidenceComplete(input.acc)) break;
  }
}

async function parseOrderingGuideForSource(
  source: FetchedSource,
  specSheetUrl?: string | null
): Promise<{ guide: OrderingGuide | null; orderingGuidePageNumbers: number[] }> {
  const specText = source.pdfText ?? source.text;
  let guide = parseOrderingGuide(source);
  const orderingGuidePageNumbers = detectOrderingGuidePageNumbers(specText);

  if (!guide || !orderingGuideNeedsVisionEnrichment(guide) || !isOpenAiConfigured()) {
    return { guide, orderingGuidePageNumbers };
  }

  const pdfUrl =
    specSheetUrl ??
    (source.mimeType === "application/pdf" ? source.url : null);
  if (!pdfUrl) return { guide, orderingGuidePageNumbers };

  try {
    guide = await enrichOrderingGuideFromVision({
      specSheetUrl: pdfUrl,
      pageNumber: orderingGuidePageNumbers[0] ?? 1,
      guide,
      specText,
    });
  } catch {
    /* keep text-parsed guide */
  }

  return { guide, orderingGuidePageNumbers };
}

export type {
  SpecSearchInput,
  ResolvedFixture,
  SpecSearchBatchResult,
} from "@/lib/services/spec-searcher/types";

export { DEFAULT_OPTIONS as DEFAULT_SPEC_SEARCH_OPTIONS };
