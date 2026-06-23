/**
 * OEM evidence resolution: keep drilling (search → product page → spec PDF)
 * until both URLs are verified, or every stage is exhausted.
 */

import {
  lightProjectsDirectUrlGuesses,
  prudentialDirectSpecUrlGuesses,
  pruliteProductSlugsFromModel,
} from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import {
  fixtureProductName,
  ledLinearConfiguratorPageUrlGuesses,
  ledLinearProductPageUrlGuesses,
  lightGraphixProductPageUrlGuesses,
  lineaLightDirectSpecUrlGuesses,
  lineaLightProductPageUrlGuesses,
  santaColeProductPageUrlGuesses,
  stoaneDirectSpecUrlGuesses,
  stoaneProductPageUrlGuesses,
  zeroLightingDirectSpecUrlGuesses,
  zeroLightingProductPageUrlGuesses,
  weEfDirectSpecUrlGuesses,
  weEfProductPageUrlGuesses,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import {
  rankLightProjectsDirectUrlGuesses,
} from "@/lib/services/spec-searcher/spec-sheet-identity";
import { discoverEvidenceViaHeadlessPreview } from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import {
  isLikelySpecDocumentUrl,
  isManufacturerHtmlErrorPage,
  isManufacturerSearchResultsUrl,
  normalizeManufacturerCatalogUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { buildFetchedPdfSource } from "@/lib/services/spec-searcher/page-fetcher";
import { enrichSourceWithDiscoveredSpecSheet } from "@/lib/services/spec-searcher/spec-sheet-discovery";
import {
  hasUsableSpecSheetText,
  specSheetMatchesScheduleFixture,
} from "@/lib/services/spec-searcher/spec-sheet-identity";
import type {
  FetchedSource,
  OrderingGuide,
  SpecEvidence,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";
import type { ModelValidationResult } from "@/lib/services/spec-searcher/model-validator";

export type EvidenceAccumulator = {
  productPageUrl?: string;
  specSheetUrl?: string;
  /** Last OEM PDF URL that matched identity when bytes could not be fetched. */
  fallbackSpecSheetUrl?: string;
  /** Official spec URL matched schedule identity but CDN/WAF blocked download. */
  urlOnlySpecAccepted?: boolean;
  bestSource: FetchedSource | null;
  guide: OrderingGuide | null;
  orderingGuidePageNumbers?: number[];
  evidence: SpecEvidence[];
  validation: ModelValidationResult;
};

function isManufacturerSiteLandingUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    if (path === "/") return true;
    return /^\/(?:en(?:-[a-z]{2})?|default|home)$/i.test(path);
  } catch {
    return false;
  }
}

export function isQualifyingProductPageUrl(url: string | null | undefined): boolean {
  const trimmed = url?.trim();
  if (!trimmed) return false;
  if (isManufacturerSearchResultsUrl(trimmed)) return false;
  if (isLikelySpecDocumentUrl(trimmed)) return false;
  if (isManufacturerSiteLandingUrl(trimmed)) return false;
  return true;
}

export function isErrorPageFetchedSource(source: FetchedSource): boolean {
  if (source.fetchStatus !== "ok" || source.mimeType !== "text/html") return false;
  return isManufacturerHtmlErrorPage(source.html ?? source.text ?? "");
}

export function hasUsableSpecEvidence(state: Pick<
  EvidenceAccumulator,
  "guide" | "bestSource" | "specSheetUrl" | "fallbackSpecSheetUrl" | "productPageUrl" | "urlOnlySpecAccepted"
>, fixture?: SpecSearchInput): boolean {
  if ((state.guide?.segments.length ?? 0) > 0) return true;
  const specUrl = state.specSheetUrl ?? state.fallbackSpecSheetUrl;
  if (state.urlOnlySpecAccepted && Boolean(specUrl?.trim())) return true;
  if (hasUsableSpecSheetText(state.bestSource) && Boolean(specUrl?.trim())) return true;

  if (!fixture || !state.bestSource || state.bestSource.mimeType !== "text/html") {
    return false;
  }
  const pageUrl = state.productPageUrl ?? state.bestSource.url;
  if (!isQualifyingProductPageUrl(pageUrl)) return false;
  const text = (state.bestSource.text ?? state.bestSource.html ?? "").trim();
  if (text.length < 40) return false;
  return fetchedSpecMatchesSchedule(fixture, state.bestSource, specUrl ?? pageUrl);
}

/** Both official product page and identity-valid spec PDF are required to stop drilling. */
export function isOemEvidenceComplete(
  state: Pick<
    EvidenceAccumulator,
    "productPageUrl" | "specSheetUrl" | "guide" | "bestSource" | "urlOnlySpecAccepted"
  >
): boolean {
  if ((state.guide?.segments.length ?? 0) > 0) return true;
  if (!state.specSheetUrl?.trim()) return false;
  if (state.urlOnlySpecAccepted) return true;
  if (state.bestSource?.fetchStatus !== "ok") return false;
  if (hasUsableSpecSheetText(state.bestSource)) return true;
  if (isQualifyingProductPageUrl(state.productPageUrl)) return true;
  return false;
}

function urlOnlySpecSource(url: string): FetchedSource {
  return {
    url,
    domain: "",
    title: "",
    mimeType: "application/pdf",
    text: "",
    fetchedAt: new Date().toISOString(),
    fetchStatus: "error",
    sourceType: "manufacturer_pdf",
  };
}

/** Accept official spec URLs when WAF blocks download but path matches schedule model. */
export function tryAcceptBlockedOfficialSpecUrl(
  fixture: SpecSearchInput,
  url: string,
  accumulator: EvidenceAccumulator,
  manufacturerDomain?: string | null
): boolean {
  if (!isLikelySpecDocumentUrl(url)) return false;
  if (
    !fetchedSpecMatchesSchedule(fixture, urlOnlySpecSource(url), url)
  ) {
    return false;
  }

  accumulator.specSheetUrl = url;
  accumulator.fallbackSpecSheetUrl = url;
  accumulator.urlOnlySpecAccepted = true;
  accumulator.productPageUrl =
    accumulator.productPageUrl ??
    guessProductPageUrls(fixture, manufacturerDomain)[0];
  return true;
}

export function resolvedSpecSheetUrl(
  source: FetchedSource,
  specSheetUrl?: string | null
): string | undefined {
  return specSheetUrl ?? (source.mimeType === "application/pdf" ? source.url : undefined);
}

export function fetchedSpecMatchesSchedule(
  fixture: SpecSearchInput,
  source: FetchedSource,
  specSheetUrl?: string | null
): boolean {
  return specSheetMatchesScheduleFixture({
    scheduleModel: fixture.modelNumberRaw ?? "",
    productName: fixtureProductName(fixture) ?? fixture.description,
    specText: source.pdfText ?? source.text,
    specUrl: resolvedSpecSheetUrl(source, specSheetUrl),
  });
}

/** Deterministic product-range / product-detail URLs before spec PDF rescue. */
export function guessProductPageUrls(
  fixture: SpecSearchInput,
  manufacturerDomain?: string | null
): string[] {
  const domain = (manufacturerDomain ?? "").replace(/^www\./, "").toLowerCase();
  const out: string[] = [];
  const seen = new Set<string>();

  const add = (url: string | null | undefined) => {
    const trimmed = url?.trim();
    if (!trimmed || seen.has(trimmed) || !isQualifyingProductPageUrl(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  if (domain === "lightprojects.co.uk" || domain === "designlightprojects.co.uk") {
    for (const url of lightProjectsDirectUrlGuesses(fixture.description, fixture.modelNumberRaw)) {
      if (/product-ranges/i.test(url)) add(url);
    }
  }

  if (domain === "prulite.com" || domain.endsWith(".prulite.com")) {
    for (const slug of pruliteProductSlugsFromModel(fixture.modelNumberRaw ?? "")) {
      add(`https://www.prulite.com/product/${slug}/`);
    }
  }

  if (domain.includes("we-ef.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of weEfProductPageUrlGuesses(product)) add(url);
  }

  if (domain === "santacole.com" || domain.endsWith(".santacole.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of santaColeProductPageUrlGuesses(product)) add(url);
  }

  if (domain === "stoanelighting.com" || domain.endsWith(".stoanelighting.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of stoaneProductPageUrlGuesses(product)) add(url);
  }

  if (domain === "zerolighting.com" || domain.endsWith(".zerolighting.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of zeroLightingProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
  }

  if (domain === "lightgraphix.co.uk" || domain.endsWith(".lightgraphix.co.uk")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of lightGraphixProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  if (domain.includes("linealight.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of lineaLightProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  if (domain.includes("led-linear.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of ledLinearConfiguratorPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    for (const url of ledLinearProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  return out;
}

/** High-confidence direct OEM URLs to try before generic sitemap / search noise. */
export function collectPriorityDirectSpecUrls(
  fixture: SpecSearchInput,
  manufacturerDomain?: string | null
): string[] {
  const domain = (manufacturerDomain ?? "").replace(/^www\./, "").toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (url: string | null | undefined) => {
    const trimmed = url?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  if (domain === "lightprojects.co.uk" || domain === "designlightprojects.co.uk") {
    const ranked = rankLightProjectsDirectUrlGuesses(
      lightProjectsDirectUrlGuesses(fixture.description, fixture.modelNumberRaw),
      fixture.description,
      fixture.modelNumberRaw
    );
    for (const url of ranked) add(url);
    return out;
  }

  if (domain === "prulite.com" || domain.endsWith(".prulite.com")) {
    for (const url of prudentialDirectSpecUrlGuesses(fixture.modelNumberRaw)) add(url);
    for (const slug of pruliteProductSlugsFromModel(fixture.modelNumberRaw ?? "")) {
      add(`https://www.prulite.com/product/${slug}/`);
    }
    return out;
  }

  if (domain.includes("we-ef.com") || domain === "we-ef.com") {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of weEfDirectSpecUrlGuesses(product, fixture.modelNumberRaw)) add(url);
    return out;
  }

  if (domain === "santacole.com" || domain.endsWith(".santacole.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of santaColeProductPageUrlGuesses(product)) add(url);
    return out;
  }

  if (domain === "stoanelighting.com" || domain.endsWith(".stoanelighting.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of stoaneDirectSpecUrlGuesses(product, fixture.modelNumberRaw)) add(url);
    for (const url of stoaneProductPageUrlGuesses(product)) add(url);
    return out;
  }

  if (domain === "zerolighting.com" || domain.endsWith(".zerolighting.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of zeroLightingDirectSpecUrlGuesses(product)) add(url);
    for (const url of zeroLightingProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  if (domain === "lightgraphix.co.uk" || domain.endsWith(".lightgraphix.co.uk")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of lightGraphixProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  if (domain.includes("linealight.com")) {
    for (const url of lineaLightDirectSpecUrlGuesses(fixture.modelNumberRaw)) add(url);
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of lineaLightProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  if (domain.includes("led-linear.com")) {
    const product = fixtureProductName(fixture) ?? fixture.description;
    for (const url of ledLinearConfiguratorPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    for (const url of ledLinearProductPageUrlGuesses(product, fixture.modelNumberRaw)) {
      add(url);
    }
    return out;
  }

  for (const url of guessProductPageUrls(fixture, manufacturerDomain)) add(url);
  return out;
}

export type ApplySourceInput = {
  fixture: SpecSearchInput;
  workingSource: FetchedSource;
  productPageUrl?: string | null;
  specSheetUrl?: string | null;
  accumulator: EvidenceAccumulator;
  parseGuide: (
    source: FetchedSource,
    specSheetUrl?: string | null
  ) => Promise<{ guide: OrderingGuide | null; orderingGuidePageNumbers: number[] }>;
  extractEvidence: (source: FetchedSource) => SpecEvidence[];
  validateGuide: (
    guide: OrderingGuide | null,
    sourceText: string
  ) => ModelValidationResult;
};

/** Merge a fetched/enriched source into accumulator when the spec identity matches. */
export async function applyValidatedSource(input: ApplySourceInput): Promise<boolean> {
  const activeSpecSheetUrl = resolvedSpecSheetUrl(input.workingSource, input.specSheetUrl);
  if (!fetchedSpecMatchesSchedule(input.fixture, input.workingSource, activeSpecSheetUrl)) {
    return false;
  }

  const productPageUrl = isQualifyingProductPageUrl(input.productPageUrl)
    ? input.productPageUrl!.trim()
    : input.accumulator.productPageUrl;

  if (productPageUrl) input.accumulator.productPageUrl = productPageUrl;
  if (activeSpecSheetUrl) {
    input.accumulator.specSheetUrl = activeSpecSheetUrl;
  } else if (
    input.workingSource.mimeType === "text/html" &&
    isQualifyingProductPageUrl(productPageUrl)
  ) {
    input.accumulator.specSheetUrl = productPageUrl!;
  }

  const { guide, orderingGuidePageNumbers } = await input.parseGuide(
    input.workingSource,
    input.accumulator.specSheetUrl
  );

  if (
    input.workingSource.mimeType === "application/pdf" &&
    (guide?.segments.length ?? 0) === 0 &&
    !hasUsableSpecSheetText(input.workingSource)
  ) {
    return false;
  }

  input.accumulator.guide = guide;
  input.accumulator.orderingGuidePageNumbers = orderingGuidePageNumbers;
  input.accumulator.validation = input.validateGuide(guide, input.workingSource.text);
  input.accumulator.evidence = input.extractEvidence(input.workingSource);
  input.accumulator.bestSource = input.workingSource;
  return true;
}

export type DrillSpecSheetInput = {
  fixture: SpecSearchInput;
  productPageUrl: string;
  manufacturer: string;
  manufacturerDomain?: string | null;
  rankTokens: readonly string[];
  allowedDomains: readonly string[];
  fetchOfficial: (url: string) => Promise<FetchedSource>;
  useLlmBrowse: boolean;
};

/** Product page → HTML links → headless Downloads → optional LLM browse. */
export async function drillSpecSheetFromProductPage(
  input: DrillSpecSheetInput
): Promise<{
  specSheetUrl?: string;
  source?: FetchedSource;
  notes?: string;
} | null> {
  const pageFetched = await input.fetchOfficial(input.productPageUrl);

  if (pageFetched.fetchStatus === "ok") {
    const enriched = await enrichSourceWithDiscoveredSpecSheet({
      fetched: pageFetched,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
      rankTokens: input.rankTokens,
      productName: fixtureProductName(input.fixture) ?? input.fixture.description,
      fetchSource: input.fetchOfficial,
    });

    if (enriched.specSheetUrl && enriched.source.fetchStatus === "ok") {
      const activeSpecSheetUrl = resolvedSpecSheetUrl(enriched.source, enriched.specSheetUrl);
      if (fetchedSpecMatchesSchedule(input.fixture, enriched.source, activeSpecSheetUrl)) {
        return {
          specSheetUrl: activeSpecSheetUrl,
          source: enriched.source,
          notes: "Spec PDF from product page HTML",
        };
      }
    }
  }

  const headless = await discoverEvidenceViaHeadlessPreview({
    url: input.productPageUrl,
    allowedDomains: input.allowedDomains,
    scheduleModel: input.fixture.modelNumberRaw,
  });

  if (headless?.kind === "spec_pdf" && headless.pdfUrl) {
    const fetched =
      headless.pdfBytes && headless.pdfBytes.length > 0
        ? await buildFetchedPdfSource(headless.pdfUrl, headless.pdfBytes)
        : await input.fetchOfficial(headless.pdfUrl);
    if (fetched.fetchStatus === "ok") {
      const activeSpecSheetUrl = resolvedSpecSheetUrl(fetched, headless.pdfUrl);
      if (fetchedSpecMatchesSchedule(input.fixture, fetched, activeSpecSheetUrl)) {
        return {
          specSheetUrl: activeSpecSheetUrl,
          source: fetched,
          notes: headless.notes ?? "Spec PDF via headless Downloads",
        };
      }
    }
  }

  if (input.useLlmBrowse) {
    const llmBrowse = await resolveSpecSheetViaLlmBrowse({
      url: input.productPageUrl,
      manufacturer: input.manufacturer,
      model: input.fixture.modelNumberRaw ?? null,
      productName: fixtureProductName(input.fixture) ?? input.fixture.description ?? null,
      allowedDomains: input.allowedDomains,
    });
    if (llmBrowse.pdfFinalUrl) {
      const fetched = await input.fetchOfficial(llmBrowse.pdfFinalUrl);
      if (fetched.fetchStatus === "ok") {
        const activeSpecSheetUrl = resolvedSpecSheetUrl(fetched, llmBrowse.pdfFinalUrl);
        if (fetchedSpecMatchesSchedule(input.fixture, fetched, activeSpecSheetUrl)) {
          return {
            specSheetUrl: activeSpecSheetUrl,
            source: fetched,
            notes: `Spec PDF via LLM browse: ${llmBrowse.pdfFinalUrl}`,
          };
        }
      }
    }
  }

  return null;
}

export type ProcessCandidateInput = ApplySourceInput & {
  manufacturer: string;
  manufacturerDomain?: string | null;
  rankTokens: readonly string[];
  fetchOfficial: (url: string) => Promise<FetchedSource>;
};

export type ProcessCandidateOutcome = "accepted" | "fetch_failed" | "identity_rejected";

/** Fetch one search candidate, enrich, and merge when identity-valid. */
export async function processSearchCandidate(
  candidateUrl: string,
  input: Omit<ProcessCandidateInput, "workingSource" | "productPageUrl" | "specSheetUrl">
): Promise<ProcessCandidateOutcome> {
  const fetchUrl = normalizeManufacturerCatalogUrl(candidateUrl) ?? candidateUrl;
  const fetched = await input.fetchOfficial(fetchUrl);
  if (fetched.fetchStatus !== "ok") {
    if (
      fetched.fetchStatus === "blocked" &&
      tryAcceptBlockedOfficialSpecUrl(
        input.fixture,
        fetchUrl,
        input.accumulator,
        input.manufacturerDomain
      )
    ) {
      return "accepted";
    }
    const canUseUrlOnlyFallback = fetched.fetchStatus === "blocked" || fetched.fetchStatus === "error";
    const looksLikeSpecPdf = isLikelySpecDocumentUrl(fetchUrl);
    if (
      canUseUrlOnlyFallback &&
      looksLikeSpecPdf &&
      fetchedSpecMatchesSchedule(
        input.fixture,
        urlOnlySpecSource(fetchUrl),
        fetchUrl
      )
    ) {
      input.accumulator.fallbackSpecSheetUrl =
        input.accumulator.fallbackSpecSheetUrl ?? fetchUrl;
      input.accumulator.productPageUrl =
        input.accumulator.productPageUrl ??
        guessProductPageUrls(input.fixture, input.manufacturerDomain)[0];
    }
    return "fetch_failed";
  }

  if (isErrorPageFetchedSource(fetched)) {
    return "identity_rejected";
  }

  if (fetched.mimeType === "application/pdf") {
    const productPageUrl =
      input.accumulator.productPageUrl ??
      guessProductPageUrls(input.fixture, input.manufacturerDomain)[0];
    const accepted = await applyValidatedSource({
      ...input,
      workingSource: fetched,
      specSheetUrl: fetched.url,
      productPageUrl,
    });
    return accepted ? "accepted" : "identity_rejected";
  }

  const enriched = await enrichSourceWithDiscoveredSpecSheet({
    fetched,
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain,
    rankTokens: input.rankTokens,
    productName: fixtureProductName(input.fixture) ?? input.fixture.description,
    fetchSource: input.fetchOfficial,
  });

  const productPageUrl =
    enriched.productPageUrl ??
    (isQualifyingProductPageUrl(fetched.url) ? fetched.url : input.accumulator.productPageUrl);

  const accepted = await applyValidatedSource({
    ...input,
    workingSource: enriched.source,
    productPageUrl,
    specSheetUrl: enriched.specSheetUrl ?? input.accumulator.specSheetUrl,
  });
  return accepted ? "accepted" : "identity_rejected";
}
