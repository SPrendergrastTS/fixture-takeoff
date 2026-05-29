import { resolveManufacturer } from "@/lib/services/spec-searcher/manufacturer-resolver";
import {
  fetchSearchResultSource,
  fetchOfficialSearchResultSource,
} from "@/lib/services/spec-searcher/page-fetcher";
import { parseOrderingGuide } from "@/lib/services/spec-searcher/ordering-guide-parser";
import { detectOrderingGuidePageNumbers } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { extractSpecFacts } from "@/lib/services/spec-searcher/spec-extractor";
import { rankSearchResults, guessResultSourceType } from "@/lib/services/spec-searcher/result-ranker";
import { searchManufacturerSourcesWithOpenAi } from "@/lib/services/spec-searcher/openai-web-search";
import { isOpenAiConfigured } from "@/lib/env";
import { resolveOfficialManufacturerSite } from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { lightProjectsDirectUrlGuesses, prudentialDirectSpecUrlGuesses } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import {
  fixtureProductName,
  intakeDrivenSearchQueries,
  intakeScheduleEvidenceLines,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import { runIntakeFirstSpecResearch, runIntakeOpenAiSpecSearch, runIntakeReverseImageSpecSearch, tryPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/intake-spec-research";
import {
  applyValidatedSource,
  collectPriorityDirectSpecUrls,
  drillSpecSheetFromProductPage,
  guessProductPageUrls,
  isOemEvidenceComplete,
  isQualifyingProductPageUrl,
  hasUsableSpecEvidence,
  processSearchCandidate,
  type EvidenceAccumulator,
} from "@/lib/services/spec-searcher/evidence-drilldown";
import {
  rankLightProjectsDirectUrlGuesses,
  scoreLightProjectsSpecUrlForSchedule,
  hasUsableSpecSheetText,
  isFabricatedPruliteSpecUrl,
} from "@/lib/services/spec-searcher/spec-sheet-identity";
import {
  modelSearchTokens,
  productNameSearchQueries,
  allowedDomainsForBrand,
  hostnameFromUrl,
  isLikelySpecDocumentUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import { mapWithConcurrency } from "@/lib/services/spec-searcher/concurrency";
import { createNoOpWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import { scoreResolutionConfidence } from "@/lib/services/spec-searcher/confidence-scorer";
import type {
  FetchedSource,
  OrderingGuide,
  SearchAttempt,
  SearchResult,
  SpecEvidence,
  SpecFindBatchResult,
  SpecFindResult,
  SpecFindStatus,
  SpecSearchInput,
  SpecSearchOptions,
  WebSearchProvider,
} from "@/lib/services/spec-searcher/types";
import { DEFAULT_SPEC_SEARCH_OPTIONS as DEFAULT_OPTIONS } from "@/lib/services/spec-searcher/types";

export type SpecFindProgressEvent = {
  fixtureId: string;
  tag?: string;
  phase: "pending" | "searching" | "validating" | "done" | "error";
  detail?: string;
  result?: SpecFindResult;
};

export type SpecFindProgressCallback = (event: SpecFindProgressEvent) => void | Promise<void>;

export type SpecFinderRuntime = {
  searchProvider?: WebSearchProvider;
  cache?: InMemorySpecSearcherCache;
  fetchSource?: typeof fetchSearchResultSource;
  onProgress?: SpecFindProgressCallback;
};

const NOOP_VALIDATION = {
  segments: [],
  finalTokens: [] as string[],
  unresolvedPlaceholders: [] as Array<{ segment: string; reason: string }>,
};

export async function runSpecFinder(input: {
  projectId?: string;
  fixtures: SpecSearchInput[];
  options?: SpecSearchOptions;
  runtime?: SpecFinderRuntime;
}): Promise<SpecFindBatchResult> {
  const options = { ...DEFAULT_OPTIONS, ...input.options };
  const runtime = input.runtime ?? {};
  const provider = runtime.searchProvider ?? createNoOpWebSearchProvider();
  const cache = runtime.cache ?? new InMemorySpecSearcherCache();
  const fetchSource = runtime.fetchSource ?? fetchSearchResultSource;

  const found: SpecFindResult[] = [];
  const partial: SpecFindResult[] = [];
  const needsReview: SpecFindResult[] = [];
  const notFound: SpecFindResult[] = [];

  const results = await mapWithConcurrency(
    input.fixtures,
    options.maxConcurrency,
    async (fixture) => {
      const tag = fixture.tag?.trim() || fixture.fixtureId;
      await runtime.onProgress?.({
        fixtureId: fixture.fixtureId,
        tag,
        phase: "searching",
        detail: "Planning OEM search queries…",
      });

      const result = await findOneFixture(fixture, options, provider, cache, fetchSource);

      await runtime.onProgress?.({
        fixtureId: fixture.fixtureId,
        tag,
        phase:
          result.status === "not_found"
            ? "error"
            : result.status === "needs_review"
              ? "validating"
              : "done",
        detail:
          result.status === "found"
            ? "Spec sheet located"
            : result.status === "partial"
              ? "Partial OEM evidence"
              : result.status === "not_found"
                ? "No OEM spec found"
                : "Needs review",
        result,
      });

      return result;
    }
  );

  for (const result of results) {
    switch (result.status) {
      case "found":
        found.push(result);
        break;
      case "partial":
        partial.push(result);
        break;
      case "needs_review":
        needsReview.push(result);
        break;
      default:
        notFound.push(result);
    }
  }

  const all = [...found, ...partial, ...needsReview, ...notFound];
  const averageConfidence =
    all.length > 0 ? all.reduce((sum, r) => sum + r.confidence.score, 0) / all.length : 0;

  return {
    projectId: input.projectId,
    found,
    partial,
    needsReview,
    notFound,
    summary: {
      total: all.length,
      found: found.length,
      partial: partial.length,
      needsReview: needsReview.length,
      notFound: notFound.length,
      averageConfidence,
    },
  };
}

export function isOfficialManufacturerDomain(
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

export async function findOneFixture(
  fixture: SpecSearchInput,
  options: Required<SpecSearchOptions>,
  provider: WebSearchProvider,
  cache: InMemorySpecSearcherCache,
  fetchSource: typeof fetchSearchResultSource
): Promise<SpecFindResult> {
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

  const queries = intakeDrivenSearchQueries({
    fixture,
    manufacturer: manufacturerResolution.manufacturer,
    manufacturerDomain,
  }).slice(0, options.fastBatchMode ? 12 : 24);
  const searchAttempts: SearchAttempt[] = [];
  const rejectedSources: string[] = [];
  let ranked: SearchResult[] = [];
  let officialAttempts = 0;

  const rankTokens = [
    ...(fixture.modelNumberRaw?.trim() ? modelSearchTokens(fixture.modelNumberRaw) : []),
    ...(fixture.description?.trim()
      ? productNameSearchQueries(fixture.description).slice(0, 4)
      : []),
    ...(fixtureProductName(fixture)
      ? productNameSearchQueries(fixtureProductName(fixture)!).slice(0, 4)
      : []),
  ];

  const acc: EvidenceAccumulator = {
    bestSource: null,
    guide: null,
    orderingGuidePageNumbers: undefined,
    productPageUrl: undefined,
    specSheetUrl: undefined,
    evidence: [],
    validation: NOOP_VALIDATION,
  };

  const applyBase = {
    fixture,
    accumulator: acc,
    parseGuide: parseOrderingGuidePreviewOnly,
    extractEvidence: (source: FetchedSource) =>
      extractSpecFacts(source, fixture.modelNumberRaw).evidence,
    validateGuide: () => NOOP_VALIDATION,
  };

  const processBase = {
    ...applyBase,
    manufacturer: manufacturerResolution.manufacturer,
    manufacturerDomain,
    rankTokens,
    fetchOfficial,
  };

  const intakeResearchInput = {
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
  };

  if (options.fastBatchMode) {
    await tryPriorityDirectSpecUrls({ ...intakeResearchInput, fastLimit: 8 });
    if (!isOemEvidenceComplete(acc) && options.useOpenAiWebSearchFallback && isOpenAiConfigured()) {
      await runIntakeOpenAiSpecSearch(intakeResearchInput);
    }
    if (
      !isOemEvidenceComplete(acc) &&
      options.useOpenAiWebSearchFallback &&
      isOpenAiConfigured() &&
      fixture.referenceImagePng &&
      fixture.referenceImagePng.length > 0
    ) {
      await runIntakeReverseImageSpecSearch({
        ...intakeResearchInput,
        imagePng: Buffer.from(fixture.referenceImagePng),
      });
    }
  } else if (options.useOpenAiWebSearchFallback && isOpenAiConfigured()) {
    await runIntakeFirstSpecResearch(intakeResearchInput);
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
    !options.fastBatchMode &&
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
      },
      tryCandidateUrl,
      searchAttempts,
    });
  }

  const productPageCandidates = (): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (url: string | null | undefined) => {
      const trimmed = url?.trim();
      if (!trimmed || seen.has(trimmed) || !isQualifyingProductPageUrl(trimmed)) return;
      seen.add(trimmed);
      out.push(trimmed);
    };
    add(acc.productPageUrl);
    for (const candidate of candidates) add(candidate.url);
    for (const url of guessProductPageUrls(fixture, manufacturerDomain)) add(url);
    return out;
  };

  const drillFromProductPage = async (stage: string): Promise<void> => {
    for (const pageUrl of productPageCandidates()) {
      if (isOemEvidenceComplete(acc)) return;
      acc.productPageUrl = pageUrl;

      const drilled = await drillSpecSheetFromProductPage({
        fixture,
        productPageUrl: pageUrl,
        manufacturer: manufacturerResolution.manufacturer,
        manufacturerDomain,
        rankTokens,
        allowedDomains,
        fetchOfficial,
        useLlmBrowse: options.useOpenAiWebSearchFallback && isOpenAiConfigured(),
      });

      if (drilled?.source && drilled.specSheetUrl) {
        const applied = await applyValidatedSource({
          ...applyBase,
          workingSource: drilled.source,
          productPageUrl: pageUrl,
          specSheetUrl: drilled.specSheetUrl,
        });
        if (applied) {
          searchAttempts.push({
            query: `${stage}:${pageUrl}`,
            source: stage.startsWith("headless") ? "headless-preview" : "deterministic-oem",
            results: [],
            timestamp: new Date().toISOString(),
            success: true,
            notes: drilled.notes ?? "Spec PDF resolved from product page drill-down",
          });
          return;
        }
      }

      const pageFetched = await fetchOfficial(pageUrl);
      if (pageFetched.fetchStatus === "ok" && pageFetched.mimeType === "text/html") {
        const applied = await applyValidatedSource({
          ...applyBase,
          workingSource: pageFetched,
          productPageUrl: pageUrl,
          specSheetUrl: undefined,
        });
        if (applied) {
          searchAttempts.push({
            query: `${stage}-html:${pageUrl}`,
            source: "deterministic-oem",
            results: [],
            timestamp: new Date().toISOString(),
            success: true,
            notes: "Spec evidence accepted from OEM product page HTML",
          });
          return;
        }
      }
    }
  };

  if (!isOemEvidenceComplete(acc)) {
    await drillFromProductPage(
      options.fastBatchMode ? "fast-batch-product-page-drill" : "product-page-drill"
    );
  }

  if (!options.fastBatchMode && !isOemEvidenceComplete(acc) && allowedDomains.length > 0 && isLightProjects) {
    const tried = new Set(candidates.map((candidate) => candidate.url));
    const rescueUrls = rankLightProjectsDirectUrlGuesses(
      lightProjectsDirectUrlGuesses(fixture.description, fixture.modelNumberRaw).filter(
        (url) => !tried.has(url)
      ),
      fixture.description,
      fixture.modelNumberRaw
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

  return buildSpecFindResult({
    fixture,
    manufacturer: manufacturerResolution.manufacturer,
    manufacturerDomain: manufacturerDomain ?? undefined,
    acc,
    searchAttempts,
    rejectedSources,
    officialSource,
  });
}

function buildSpecFindResult(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string;
  acc: EvidenceAccumulator;
  searchAttempts: SearchAttempt[];
  rejectedSources: string[];
  officialSource: boolean;
}): SpecFindResult {
  const evidenceComplete = isOemEvidenceComplete(input.acc);
  const usableSpec = hasUsableSpecEvidence(input.acc, input.fixture);
  const hasPartialEvidence = Boolean(
    input.acc.specSheetUrl ||
      input.acc.fallbackSpecSheetUrl ||
      input.acc.productPageUrl ||
      (input.acc.guide?.segments.length ?? 0) > 0
  );

  let status: SpecFindStatus = "not_found";
  if (evidenceComplete && usableSpec && input.officialSource) {
    status = "found";
  } else if (evidenceComplete && usableSpec && !input.officialSource) {
    status = "needs_review";
  } else if (hasPartialEvidence) {
    status = "partial";
  } else if (input.searchAttempts.length > 0) {
    status = "needs_review";
  }

  const confidence = scoreResolutionConfidence({
    fixture: input.fixture,
    manufacturerDomain: input.manufacturerDomain,
    source: input.acc.bestSource,
    guide: input.acc.guide,
    evidence: input.acc.evidence,
    officialSource: input.officialSource,
  });

  return {
    fixtureId: input.fixture.fixtureId,
    tag: input.fixture.tag,
    status,
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain,
    ...publicSpecFindUrls(status, input.acc, usableSpec),
    orderingGuidePreview: input.acc.guide ?? undefined,
    orderingGuidePageNumbers: input.acc.orderingGuidePageNumbers,
    searchAttempts: input.searchAttempts,
    rejectedSources: input.rejectedSources,
    evidence: input.acc.evidence,
    confidence,
    officialSource: input.officialSource,
  };
}

function publicSpecFindUrls(
  status: SpecFindStatus,
  acc: EvidenceAccumulator,
  usableSpec: boolean
): Pick<SpecFindResult, "productPageUrl" | "specSheetUrl" | "fetchedSource"> {
  const hasGuide = (acc.guide?.segments.length ?? 0) > 0;
  const validated = usableSpec || hasGuide;
  const specUrl = acc.specSheetUrl?.trim();
  const exposeSpec =
    validated &&
    status === "found" &&
    Boolean(specUrl) &&
    (isLikelySpecDocumentUrl(specUrl) || acc.urlOnlySpecAccepted);
  const exposeProductPage =
    validated &&
    status === "found" &&
    !exposeSpec &&
    isQualifyingProductPageUrl(acc.productPageUrl) &&
    Boolean(specUrl);

  return {
    productPageUrl: undefined,
    specSheetUrl: exposeSpec ? specUrl : exposeProductPage ? acc.productPageUrl : undefined,
    fetchedSource: exposeSpec || exposeProductPage ? acc.bestSource ?? undefined : undefined,
  };
}

/** Strip stale or unvalidated URLs from persisted Agent 2 results. */
export function sanitizePersistedSpecFindResult(
  result: SpecFindResult,
  scheduleModel?: string | null
): SpecFindResult {
  let specSheetUrl = result.specSheetUrl;
  if (specSheetUrl && isFabricatedPruliteSpecUrl(specSheetUrl, scheduleModel)) {
    const repair = prudentialDirectSpecUrlGuesses(scheduleModel)[0];
    specSheetUrl = repair ?? undefined;
  }

  const working: SpecFindResult = specSheetUrl === result.specSheetUrl ? result : { ...result, specSheetUrl };
  const hasGuide = (working.orderingGuidePreview?.segments.length ?? 0) > 0;
  const urlOnlySpec =
    Boolean(working.specSheetUrl?.trim()) &&
    isLikelySpecDocumentUrl(working.specSheetUrl) &&
    !hasUsableSpecSheetText(working.fetchedSource) &&
    working.officialSource;
  const usableSpec =
    hasGuide ||
    hasUsableSpecSheetText(working.fetchedSource) ||
    urlOnlySpec;

  let status = working.status;
  if (status === "found" && !usableSpec) {
    status = working.searchAttempts.length > 0 ? "needs_review" : "not_found";
  }
  if ((status === "partial" || status === "needs_review") && !usableSpec && !hasGuide) {
    const hadPromisingAttempt = working.searchAttempts.some(
      (attempt) => attempt.success && attempt.results.length > 0
    );
    if (status === "needs_review" && hadPromisingAttempt) {
      // Keep needs_review when search found OEM candidates even if PDF identity did not validate.
    } else {
      status = "not_found";
    }
  }

  const acc: EvidenceAccumulator = {
    bestSource: working.fetchedSource ?? null,
    guide: working.orderingGuidePreview ?? null,
    orderingGuidePageNumbers: working.orderingGuidePageNumbers,
    productPageUrl: undefined,
    specSheetUrl: working.specSheetUrl,
    fallbackSpecSheetUrl: undefined,
    urlOnlySpecAccepted: urlOnlySpec,
    evidence: working.evidence,
    validation: NOOP_VALIDATION,
  };

  return {
    ...working,
    status,
    ...publicSpecFindUrls(status, acc, usableSpec),
  };
}

async function parseOrderingGuidePreviewOnly(
  source: FetchedSource,
  _specSheetUrl?: string | null
): Promise<{ guide: OrderingGuide | null; orderingGuidePageNumbers: number[] }> {
  const specText = source.pdfText ?? source.text;
  const guide = parseOrderingGuide(source);
  const orderingGuidePageNumbers = detectOrderingGuidePageNumbers(specText);
  return { guide, orderingGuidePageNumbers };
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

export function buildSortedSearchCandidates(input: {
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
  const productName = fixtureProductName(input.fixture) ?? input.fixture.description ?? null;
  const pageUrls = [
    input.acc.productPageUrl,
    ...guessProductPageUrls(input.fixture, input.manufacturerDomain),
  ].filter((url): url is string => Boolean(url?.trim() && isQualifyingProductPageUrl(url)));

  const seen = new Set<string>();
  for (const pageUrl of pageUrls) {
    if (isOemEvidenceComplete(input.acc)) return;
    if (seen.has(pageUrl)) continue;
    seen.add(pageUrl);
    input.acc.productPageUrl = pageUrl;

    const llmBrowse = await resolveSpecSheetViaLlmBrowse({
      url: pageUrl,
      manufacturer: input.manufacturer,
      model: input.fixture.modelNumberRaw ?? null,
      productName,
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
      if (isOemEvidenceComplete(input.acc)) return;
    }
  }
}
