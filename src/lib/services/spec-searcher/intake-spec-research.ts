/**
 * Intake-first spec resolution: use schedule PDF evidence to drive OpenAI web
 * research before deterministic OEM fetches (which often fail on bot-protected sites).
 */

import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import { isOpenAiConfigured } from "@/lib/env";
import {
  fixtureProductName,
  intakeDrivenSearchQueries,
  intakeScheduleEvidenceLines,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import {
  collectPriorityDirectSpecUrls,
  guessProductPageUrls,
  isOemEvidenceComplete,
  processSearchCandidate,
  type EvidenceAccumulator,
} from "@/lib/services/spec-searcher/evidence-drilldown";
import { searchManufacturerSourcesWithOpenAi } from "@/lib/services/spec-searcher/openai-web-search";
import { rankSearchResults } from "@/lib/services/spec-searcher/result-ranker";
import type {
  FetchedSource,
  OrderingGuide,
  SearchAttempt,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";

function pdfFirst(urls: readonly string[]): string[] {
  return [...urls].sort((a, b) => {
    const aPdf = /\.pdf(?:\?|#|$)|api\.we-ef\.com.*\/pdf/i.test(a) ? 1 : 0;
    const bPdf = /\.pdf(?:\?|#|$)|api\.we-ef\.com.*\/pdf/i.test(b) ? 1 : 0;
    return bPdf - aPdf;
  });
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
};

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

  const priorityUrls = collectPriorityDirectSpecUrls(input.fixture, input.manufacturerDomain);
  if (priorityUrls.length > 0) {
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
    for (const url of priorityUrls.slice(0, 10)) {
      await tryUrl(url);
      if (isOemEvidenceComplete(input.accumulator)) return;
    }
  }

  if (isOpenAiConfigured() && queries.length > 0) {
    const researched = await searchManufacturerSourcesWithOpenAi({
      manufacturer: input.manufacturer,
      model: input.fixture.modelNumberRaw,
      description: productName ?? input.fixture.description,
      manufacturerDomain: input.manufacturerDomain,
      queries,
      intakeScheduleLines: intakeLines,
    });

    input.searchAttempts.push({
      query: queries.join(" | "),
      source: "intake-openai-research",
      results: researched,
      timestamp: new Date().toISOString(),
      success: researched.length > 0,
      notes:
        intakeLines.length > 0
          ? `OpenAI web research using ${intakeLines.length} intake evidence line(s) from schedule PDF.`
          : "OpenAI web research using schedule model and manufacturer.",
    });

    const urls = pdfFirst(researched.map((result) => result.url));
    for (const url of urls.slice(0, 10)) {
      await tryUrl(url);
      if (isOemEvidenceComplete(input.accumulator)) return;
    }
  }

  if (isOemEvidenceComplete(input.accumulator) || !isOpenAiConfigured()) return;

  for (const pageUrl of guessProductPageUrls(input.fixture, input.manufacturerDomain)) {
    input.accumulator.productPageUrl = input.accumulator.productPageUrl ?? pageUrl;
    break;
  }

  const browseUrl =
    input.accumulator.productPageUrl ??
    guessProductPageUrls(input.fixture, input.manufacturerDomain)[0] ??
    (input.manufacturerDomain
      ? `https://${input.manufacturerDomain.replace(/^www\./, "")}/`
      : null);

  if (!browseUrl) return;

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
