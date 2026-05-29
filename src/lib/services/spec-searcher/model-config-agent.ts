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
import { isOpenAiConfigured } from "@/lib/env";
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
  if (!isSpecFindReadyForModelConfigure(specFind)) {
    return buildResolvedFixture({
      fixture,
      manufacturer: specFind.manufacturer,
      manufacturerDomain: specFind.manufacturerDomain,
      source: specFind.fetchedSource ?? null,
      productPageUrl: specFind.productPageUrl,
      specSheetUrl: specFind.specSheetUrl,
      guide: specFind.orderingGuidePreview ?? null,
      orderingGuidePageNumbers: specFind.orderingGuidePageNumbers,
      validation: validateModelAgainstOrderingGuide({
        fixture,
        guide: specFind.orderingGuidePreview ?? null,
        sourceText: specFind.fetchedSource?.text ?? "",
      }),
      evidence: specFind.evidence,
      searchAttempts: specFind.searchAttempts,
      rejectedSources: specFind.rejectedSources,
      officialSource: specFind.officialSource,
    });
  }

  let source = specFind.fetchedSource ?? null;
  if (!source && specFind.specSheetUrl) {
    source = await fetchSearchResultSource(specFind.specSheetUrl);
  }

  const { guide, orderingGuidePageNumbers } = await enrichOrderingGuideFromSource(
    source,
    specFind.specSheetUrl,
    specFind.orderingGuidePreview ?? null,
    specFind.orderingGuidePageNumbers
  );

  const sourceText = source?.pdfText ?? source?.text ?? "";
  const validation = validateModelAgainstOrderingGuide({
    fixture,
    guide,
    sourceText,
  });

  const evidence =
    source && source.fetchStatus === "ok"
      ? extractSpecFacts(source, fixture.modelNumberRaw).evidence
      : specFind.evidence;

  return buildResolvedFixture({
    fixture,
    manufacturer: specFind.manufacturer,
    manufacturerDomain: specFind.manufacturerDomain,
    source,
    productPageUrl: specFind.productPageUrl,
    specSheetUrl: specFind.specSheetUrl,
    guide,
    orderingGuidePageNumbers,
    validation,
    evidence,
    searchAttempts: specFind.searchAttempts,
    rejectedSources: specFind.rejectedSources,
    officialSource: specFind.officialSource,
  });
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

  if (!guide || !orderingGuideNeedsVisionEnrichment(guide) || !isOpenAiConfigured()) {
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
  } catch {
    /* keep text-parsed guide */
  }

  return { guide, orderingGuidePageNumbers };
}
