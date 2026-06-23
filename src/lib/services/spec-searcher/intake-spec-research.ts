/**
 * Intake-first spec resolution: try deterministic OEM URLs first, then use
 * schedule PDF evidence to drive OpenAI web research when direct evidence is incomplete.
 */

import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import {
  fixtureProductName,
  intakeDrivenSearchQueries,
  intakeScheduleEvidenceLines,
} from "@/lib/services/spec-searcher/fixture-intake-context";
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
  buildOpenAiManufacturerSearchPromptTrace,
  searchManufacturerSourcesWithOpenAi,
} from "@/lib/services/spec-searcher/openai-web-search";
import {
  buildReferenceImageSpecSearchPromptTrace,
  searchManufacturerSourcesWithReferenceImage,
} from "@/lib/services/spec-searcher/reverse-image-spec-search";
import { rankSearchResults } from "@/lib/services/spec-searcher/result-ranker";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import type {
  FetchedSource,
  OrderingGuide,
  SearchAttempt,
  SearchResult,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";

function pdfFirst(urls: readonly string[]): string[] {
  return [...urls].sort((a, b) => {
    const aPdf = /\.pdf(?:\?|#|$)|api\.we-ef\.com.*\/pdf/i.test(a) ? 1 : 0;
    const bPdf = /\.pdf(?:\?|#|$)|api\.we-ef\.com.*\/pdf/i.test(b) ? 1 : 0;
    return bPdf - aPdf;
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "Unknown error.");
}

function isOpenAiCredentialError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /OpenAI .*HTTP (401|403)|OpenAI API key|Azure Key Vault/i.test(error.message);
}

export type IntakeSpecResearchInput = {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
  allowedDomains: readonly string[];
  accumulator: EvidenceAccumulator;
  searchAttempts: SearchAttempt[];
  rejectedSources: string[];
  fetchOfficial: (url: string) => Promise<FetchedSource>;
  parseGuide: (
    source: FetchedSource,
    specSheetUrl?: string | null
  ) => Promise<{ guide: OrderingGuide | null; orderingGuidePageNumbers: number[] }>;
  extractEvidence: (source: FetchedSource) => import("@/lib/services/spec-searcher/types").SpecEvidence[];
  validateGuide: (
    guide: OrderingGuide | null,
    sourceText: string
  ) => import("@/lib/services/spec-searcher/model-validator").ModelValidationResult;
  fastLimit?: number;
};

async function followOpenAiProductPages(
  input: IntakeSpecResearchInput,
  researched: SearchResult[],
  productName: string | null
): Promise<void> {
  const useLlmBrowse = true;
  for (const result of researched) {
    if (isOemEvidenceComplete(input.accumulator)) return;
    if (!isQualifyingProductPageUrl(result.url)) continue;

    input.accumulator.productPageUrl = input.accumulator.productPageUrl ?? result.url;
    const drilled = await drillSpecSheetFromProductPage({
      fixture: input.fixture,
      productPageUrl: result.url,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
      rankTokens: productName ? [productName] : [],
      allowedDomains: input.allowedDomains,
      fetchOfficial: input.fetchOfficial,
      useLlmBrowse,
    });
    if (!drilled?.source || !drilled.specSheetUrl) continue;

    await applyValidatedSource({
      fixture: input.fixture,
      workingSource: drilled.source,
      productPageUrl: result.url,
      specSheetUrl: drilled.specSheetUrl,
      accumulator: input.accumulator,
      parseGuide: input.parseGuide,
      extractEvidence: input.extractEvidence,
      validateGuide: input.validateGuide,
    });
  }
}

/** Try deterministic OEM PDF URLs before slower web research. */
export async function tryPriorityDirectSpecUrls(input: IntakeSpecResearchInput): Promise<void> {
  const tryUrl = async (url: string): Promise<void> => {
    if (isOemEvidenceComplete(input.accumulator)) return;
    const outcome = await processSearchCandidate(url, {
      fixture: input.fixture,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
      rankTokens: [],
      fetchOfficial: input.fetchOfficial,
      accumulator: input.accumulator,
      parseGuide: input.parseGuide,
      extractEvidence: input.extractEvidence,
      validateGuide: input.validateGuide,
    });
    if (outcome === "identity_rejected") input.rejectedSources.push(url);
  };

  const priorityUrls = collectPriorityDirectSpecUrls(input.fixture, input.manufacturerDomain);
  if (priorityUrls.length === 0) return;

  input.searchAttempts.push({
    query: priorityUrls.slice(0, 4).join(" | "),
    source: "intake-priority-oem-urls",
    results: priorityUrls.map((url, index) => ({
      title: url.split("/").pop() ?? "OEM PDF",
      url,
      snippet: "Priority direct OEM URL from schedule intake",
      domain: "",
      rank: index + 1,
      sourceTypeGuess: "manufacturer_pdf" as const,
      confidence: 0.95,
    })),
    timestamp: new Date().toISOString(),
    success: true,
    notes: "Trying known OEM spec PDF URLs derived from schedule before web research.",
  });
  for (const url of priorityUrls.slice(0, input.fastLimit ?? 10)) {
    await tryUrl(url);
    if (isOemEvidenceComplete(input.accumulator)) return;
  }
}

/** OpenAI + LLM browse driven by intake schedule evidence; fetch + identity-validate PDFs. */
export async function runIntakeFirstSpecResearch(input: IntakeSpecResearchInput): Promise<void> {
  const productName = fixtureProductName(input.fixture);
  const intakeLines = intakeScheduleEvidenceLines(input.fixture);
  const queries = intakeDrivenSearchQueries({
    fixture: input.fixture,
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain,
  });

  const tryUrl = async (url: string): Promise<void> => {
    if (isOemEvidenceComplete(input.accumulator)) return;
    const outcome = await processSearchCandidate(url, {
      fixture: input.fixture,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
      rankTokens: [],
      fetchOfficial: input.fetchOfficial,
      accumulator: input.accumulator,
      parseGuide: input.parseGuide,
      extractEvidence: input.extractEvidence,
      validateGuide: input.validateGuide,
    });
    if (outcome === "identity_rejected") input.rejectedSources.push(url);
  };

  await tryPriorityDirectSpecUrls(input);
  if (isOemEvidenceComplete(input.accumulator)) return;

  await runIntakeOpenAiSpecSearch(input, queries, intakeLines, productName);
  if (isOemEvidenceComplete(input.accumulator)) return;

  for (const pageUrl of guessProductPageUrls(input.fixture, input.manufacturerDomain)) {
    input.accumulator.productPageUrl = input.accumulator.productPageUrl ?? pageUrl;
    break;
  }

  const browseUrl =
    input.accumulator.productPageUrl ??
    guessProductPageUrls(input.fixture, input.manufacturerDomain)[0];

  if (!browseUrl || !isQualifyingProductPageUrl(browseUrl)) return;

  const llmBrowse = await resolveSpecSheetViaLlmBrowse({
    url: browseUrl,
    manufacturer: input.manufacturer,
    model: input.fixture.modelNumberRaw ?? null,
    productName: productName ?? input.fixture.description ?? null,
    allowedDomains: input.allowedDomains,
  });

  input.searchAttempts.push({
    query: `intake-llm-browse:${browseUrl}`,
    source: "intake-openai-llm-browse",
    results: rankSearchResults(
      llmBrowse.allDownloads.map((download, index) => ({
        title: download.label,
        url: download.url,
        snippet: download.kind,
        domain: "",
        rank: index + 1,
        sourceTypeGuess: "manufacturer_pdf" as const,
        confidence: 0.85,
      }))
    ),
    timestamp: new Date().toISOString(),
    success: Boolean(llmBrowse.pdfFinalUrl),
    notes: llmBrowse.pdfFinalUrl
      ? `Intake LLM browse verified PDF at ${llmBrowse.pdfFinalUrl}`
      : "Intake LLM browse did not verify a matching spec PDF",
  });

  const browseUrls = pdfFirst([
    ...(llmBrowse.pdfFinalUrl ? [llmBrowse.pdfFinalUrl] : []),
    ...llmBrowse.attempts
      .filter((attempt) => attempt.outcome === "pdf" && attempt.finalUrl)
      .map((attempt) => attempt.finalUrl!),
  ]);

  for (const url of browseUrls) {
    await tryUrl(url);
    if (isOemEvidenceComplete(input.accumulator)) return;
  }
}

/** One OpenAI web_search pass + PDF fetches — no LLM browse or product-page guessing. */
export async function runIntakeOpenAiSpecSearch(
  input: IntakeSpecResearchInput,
  queries?: readonly string[],
  intakeLines?: readonly string[],
  productName?: string | null
): Promise<void> {
  if (isOemEvidenceComplete(input.accumulator)) return;

  const resolvedQueries =
    queries ??
    intakeDrivenSearchQueries({
      fixture: input.fixture,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
    });
  const resolvedLines = intakeLines ?? intakeScheduleEvidenceLines(input.fixture);
  const resolvedProductName = productName ?? fixtureProductName(input.fixture);

  const tryUrl = async (url: string): Promise<void> => {
    if (isOemEvidenceComplete(input.accumulator)) return;
    const outcome = await processSearchCandidate(url, {
      fixture: input.fixture,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
      rankTokens: [],
      fetchOfficial: input.fetchOfficial,
      accumulator: input.accumulator,
      parseGuide: input.parseGuide,
      extractEvidence: input.extractEvidence,
      validateGuide: input.validateGuide,
    });
    if (outcome === "identity_rejected") input.rejectedSources.push(url);
  };

  if (resolvedQueries.length === 0) {
    throw new Error("OpenAI spec search had no queries to run.");
  }

  const promptTrace = buildOpenAiManufacturerSearchPromptTrace({
    manufacturer: input.manufacturer,
    model: input.fixture.modelNumberRaw,
    description: resolvedProductName ?? input.fixture.description,
    manufacturerDomain: input.manufacturerDomain,
    queries: resolvedQueries,
    intakeScheduleLines: resolvedLines,
  });

  let researched: SearchResult[];
  try {
    researched = await searchManufacturerSourcesWithOpenAi({
      manufacturer: input.manufacturer,
      model: input.fixture.modelNumberRaw,
      description: resolvedProductName ?? input.fixture.description,
      manufacturerDomain: input.manufacturerDomain,
      queries: resolvedQueries,
      intakeScheduleLines: resolvedLines,
    });
  } catch (error) {
    rethrowIfKeyVaultSecretError(error);
    if (isOpenAiCredentialError(error)) throw error;

    input.searchAttempts.push({
      query: resolvedQueries.join(" | "),
      source: "intake-openai-research",
      results: [],
      timestamp: new Date().toISOString(),
      success: false,
      notes: `OpenAI web research ran but failed: ${errorMessage(error)}`,
      promptTrace,
    });
    return;
  }

  input.searchAttempts.push({
    query: resolvedQueries.join(" | "),
    source: "intake-openai-research",
    results: researched,
    timestamp: new Date().toISOString(),
    success: researched.length > 0,
    notes:
      resolvedLines.length > 0
        ? `OpenAI web research using ${resolvedLines.length} intake/project evidence line(s).`
        : "OpenAI web research using schedule model and manufacturer.",
    promptTrace,
  });

  const urls = pdfFirst(researched.map((result) => result.url));
  for (const url of urls.slice(0, 8)) {
    await tryUrl(url);
    if (isOemEvidenceComplete(input.accumulator)) return;
  }

  if (!isOemEvidenceComplete(input.accumulator)) {
    await followOpenAiProductPages(input, researched, resolvedProductName ?? null);
  }
}

/** Schedule crop + manufacturer → OpenAI visual web search. */
export async function runIntakeReverseImageSpecSearch(
  input: IntakeSpecResearchInput & { imagePng: Buffer }
): Promise<void> {
  if (isOemEvidenceComplete(input.accumulator)) return;

  const productName = fixtureProductName(input.fixture);
  const intakeLines = intakeScheduleEvidenceLines(input.fixture);

  const tryUrl = async (url: string): Promise<void> => {
    if (isOemEvidenceComplete(input.accumulator)) return;
    const outcome = await processSearchCandidate(url, {
      fixture: input.fixture,
      manufacturer: input.manufacturer,
      manufacturerDomain: input.manufacturerDomain,
      rankTokens: [],
      fetchOfficial: input.fetchOfficial,
      accumulator: input.accumulator,
      parseGuide: input.parseGuide,
      extractEvidence: input.extractEvidence,
      validateGuide: input.validateGuide,
    });
    if (outcome === "identity_rejected") input.rejectedSources.push(url);
  };

  const promptTrace = buildReferenceImageSpecSearchPromptTrace({
    manufacturer: input.manufacturer,
    model: input.fixture.modelNumberRaw,
    productName: productName ?? input.fixture.description,
    manufacturerDomain: input.manufacturerDomain,
    imagePng: input.imagePng,
    intakeScheduleLines: intakeLines,
  });

  let researched: SearchResult[];
  try {
    researched = await searchManufacturerSourcesWithReferenceImage({
      manufacturer: input.manufacturer,
      model: input.fixture.modelNumberRaw,
      productName: productName ?? input.fixture.description,
      manufacturerDomain: input.manufacturerDomain,
      imagePng: input.imagePng,
      intakeScheduleLines: intakeLines,
    });
  } catch (error) {
    rethrowIfKeyVaultSecretError(error);
    if (isOpenAiCredentialError(error)) throw error;

    input.searchAttempts.push({
      query: `${input.manufacturer} ${productName ?? input.fixture.modelNumberRaw ?? ""} reverse image`.trim(),
      source: "intake-reverse-image-search",
      results: [],
      timestamp: new Date().toISOString(),
      success: false,
      notes: `OpenAI image web search ran but failed: ${errorMessage(error)}`,
      promptTrace,
    });
    return;
  }

  input.searchAttempts.push({
    query: `${input.manufacturer} ${productName ?? input.fixture.modelNumberRaw ?? ""} reverse image`.trim(),
    source: "intake-reverse-image-search",
    results: researched,
    timestamp: new Date().toISOString(),
    success: researched.length > 0,
    notes: "OpenAI web search using schedule PDF crop for visual product match.",
    promptTrace,
  });

  const urls = pdfFirst(researched.map((result) => result.url));
  for (const url of urls.slice(0, 6)) {
    await tryUrl(url);
    if (isOemEvidenceComplete(input.accumulator)) return;
  }
}
