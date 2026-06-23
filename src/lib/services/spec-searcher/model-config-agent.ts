import { fetchSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import { mapWithConcurrency } from "@/lib/services/spec-searcher/concurrency";
import { parseOrderingGuide } from "@/lib/services/spec-searcher/ordering-guide-parser";
import {
  enrichOrderingGuideFromVision,
  orderingGuideNeedsVisionEnrichment,
} from "@/lib/services/spec-searcher/ordering-guide-vision";
import { detectOrderingGuidePageNumbers } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { extractSpecFacts } from "@/lib/services/spec-searcher/spec-extractor";
import { validateModelAgainstOrderingGuide } from "@/lib/services/spec-searcher/model-validator";
import { buildResolvedFixture } from "@/lib/services/spec-searcher/resolution-builder";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import type {
  FetchedSource,
  OrderingGuide,
  ResolvedFixture,
  SpecFindResult,
  SpecSearchBatchResult,
  SpecSearchInput,
  SpecSearchOptions,
} from "@/lib/services/spec-searcher/types";
import { DEFAULT_SPEC_SEARCH_OPTIONS as DEFAULT_OPTIONS } from "@/lib/services/spec-searcher/types";
import { isSpecFindReadyForModelConfigure } from "@/lib/fixture-intake/model-configure-gates";

export { isSpecFindReadyForModelConfigure };

export type ModelConfigureInput = {
  fixture: SpecSearchInput;
  specFind: SpecFindResult;
};

export type ModelConfigureProgressEvent = {
  fixtureId: string;
  tag?: string;
  phase: "pending" | "parsing" | "validating" | "done" | "error";
  detail?: string;
  resolved?: ResolvedFixture;
};

export type ModelConfigureProgressCallback = (
  event: ModelConfigureProgressEvent
) => void | Promise<void>;

export async function runModelConfigurer(input: {
  projectId?: string;
  items: ModelConfigureInput[];
  options?: SpecSearchOptions;
  onProgress?: ModelConfigureProgressCallback;
}): Promise<SpecSearchBatchResult> {
  const options = { ...DEFAULT_OPTIONS, ...input.options };

  const resolved: ResolvedFixture[] = [];
  const resolvedPartial: ResolvedFixture[] = [];
  const needsReview: ResolvedFixture[] = [];
  const notFound: ResolvedFixture[] = [];

  const results = await mapWithConcurrency(
    input.items,
    options.maxConcurrency,
    async (item) => {
      const tag = item.fixture.tag?.trim() || item.fixture.fixtureId;

      await input.onProgress?.({
        fixtureId: item.fixture.fixtureId,
        tag,
        phase: "parsing",
        detail: "Parsing ordering guide from spec sheet…",
      });

      const result = await configureOneFixture(item.fixture, item.specFind, options);

      await input.onProgress?.({
        fixtureId: item.fixture.fixtureId,
        tag,
        phase:
          result.status === "not_found"
            ? "error"
            : result.status === "needs_review" || result.status === "conflicting_sources"
              ? "validating"
              : "done",
        detail:
          result.status === "resolved"
            ? "Order code confirmed"
            : result.status === "resolved_partial"
              ? "Partial order code match"
              : result.status === "not_found"
                ? "Could not configure model"
                : "Needs review",
        resolved: result,
      });

      return result;
    }
  );

  for (const result of results) {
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

export async function configureOneFixture(
  fixture: SpecSearchInput,
  specFind: SpecFindResult,
  _options: Required<SpecSearchOptions>
): Promise<ResolvedFixture> {
  void _options;

  const source = await loadSpecSheetPdfSource(specFind);

  const { guide, orderingGuidePageNumbers } = await enrichOrderingGuideFromSource(
    source,
    source?.url ?? specFind.savedSpecSheetOriginalUrl ?? specFind.specSheetUrl,
    source ? (specFind.orderingGuidePreview ?? null) : null,
    specFind.orderingGuidePageNumbers
  );

  const sourceText = sourceTextFromSpecSheetPdf(source);
  const validation = validateModelAgainstOrderingGuide({
    fixture,
    guide,
    sourceText,
  });

  const evidence = source ? extractSpecFacts(source, fixture.modelNumberRaw).evidence : [];

  return buildResolvedFixture({
    fixture,
    manufacturer: specFind.manufacturer,
    manufacturerDomain: specFind.manufacturerDomain,
    source,
    productPageUrl: specFind.productPageUrl,
    productImageUrl: specFind.productImageUrl ?? fixture.productImageUrl,
    specSheetUrl: specFind.savedSpecSheetUrl ?? specFind.specSheetUrl,
    guide,
    orderingGuidePageNumbers,
    validation,
    evidence,
    searchAttempts: specFind.searchAttempts,
    rejectedSources: specFind.rejectedSources,
    officialSource: specFind.officialSource,
  });
}

async function loadSpecSheetPdfSource(specFind: SpecFindResult): Promise<FetchedSource | null> {
  if (isUsableSpecSheetPdfSource(specFind.fetchedSource)) {
    return specFind.fetchedSource;
  }

  const candidates = [
    specFind.savedSpecSheetOriginalUrl,
    specFind.specSheetUrl,
    fetchedPdfSourceUrl(specFind.fetchedSource),
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const url = candidate?.trim();
    if (!url || seen.has(url) || !/^https?:\/\//i.test(url)) continue;
    seen.add(url);
    try {
      const fetched = await fetchSearchResultSource(url);
      if (isUsableSpecSheetPdfSource(fetched)) {
        return fetched;
      }
    } catch (error) {
      rethrowIfKeyVaultSecretError(error);
    }
  }

  return null;
}

function fetchedPdfSourceUrl(source: FetchedSource | null | undefined): string | undefined {
  return source?.mimeType === "application/pdf" ? source.url : undefined;
}

function isUsableSpecSheetPdfSource(source: FetchedSource | null | undefined): source is FetchedSource {
  if (!source || source.fetchStatus !== "ok" || source.mimeType !== "application/pdf") {
    return false;
  }
  return sourceTextFromSpecSheetPdf(source).trim().length > 0;
}

function sourceTextFromSpecSheetPdf(source: FetchedSource | null | undefined): string {
  if (!source || source.mimeType !== "application/pdf") return "";
  return source.pdfText ?? source.text ?? "";
}

async function enrichOrderingGuideFromSource(
  source: FetchedSource | null,
  specSheetUrl: string | undefined,
  preview: OrderingGuide | null,
  pageNumbers: number[] | undefined
): Promise<{ guide: OrderingGuide | null; orderingGuidePageNumbers: number[] }> {
  if (!source || source.fetchStatus !== "ok") {
    return {
      guide: preview,
      orderingGuidePageNumbers: pageNumbers ?? [],
    };
  }

  const specText = source.pdfText ?? source.text;
  let guide = preview ?? parseOrderingGuide(source);
  const orderingGuidePageNumbers =
    pageNumbers && pageNumbers.length > 0
      ? pageNumbers
      : detectOrderingGuidePageNumbers(specText);

  if (!guide || !orderingGuideNeedsVisionEnrichment(guide)) {
    return { guide, orderingGuidePageNumbers };
  }

  const pdfUrl =
    specSheetUrl ?? (source.mimeType === "application/pdf" ? source.url : null);
  if (!pdfUrl) return { guide, orderingGuidePageNumbers };

  try {
    guide = await enrichOrderingGuideFromVision({
      specSheetUrl: pdfUrl,
      pageNumber: orderingGuidePageNumbers[0] ?? 1,
      guide,
      specText,
    });
  } catch (error) {
    rethrowIfKeyVaultSecretError(error);
    throw error;
  }

  return { guide, orderingGuidePageNumbers };
}
