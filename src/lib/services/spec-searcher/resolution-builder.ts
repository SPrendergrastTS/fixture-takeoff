import type {
  FetchedSource,
  OrderingGuide,
  ResolvedFixture,
  SearchAttempt,
  SpecEvidence,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";
import type { ModelValidationResult } from "@/lib/services/spec-searcher/model-validator";
import {
  scoreResolutionConfidence,
  statusFromConfidence,
} from "@/lib/services/spec-searcher/confidence-scorer";
import { isLikelySpecDocumentUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  isOemEvidenceComplete,
  isQualifyingProductPageUrl,
} from "@/lib/services/spec-searcher/evidence-drilldown";
import { resolveProductFamily } from "@/lib/services/spec-searcher/product-family";

export function buildResolvedFixture(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
  source?: FetchedSource | null;
  specSheetUrl?: string;
  productPageUrl?: string;
  productImageUrl?: string;
  guide?: OrderingGuide | null;
  orderingGuidePageNumbers?: number[];
  validation: ModelValidationResult;
  evidence: SpecEvidence[];
  searchAttempts: SearchAttempt[];
  rejectedSources: string[];
  officialSource: boolean;
}): ResolvedFixture {
  const specSheetUrl =
    input.specSheetUrl ??
    (input.source?.mimeType === "application/pdf" ? input.source.url : undefined);
  let productPageUrl =
    input.productPageUrl ??
    (input.source?.sourceType === "manufacturer_product_page" ? input.source.url : undefined);

  if (productPageUrl && isLikelySpecDocumentUrl(productPageUrl)) {
    productPageUrl = undefined;
  }
  if (productPageUrl && !isQualifyingProductPageUrl(productPageUrl)) {
    productPageUrl = undefined;
  }

  const confidence = scoreResolutionConfidence({
    fixture: input.fixture,
    manufacturerDomain: input.manufacturerDomain,
    source: input.source,
    guide: input.guide,
    validation: input.validation,
    evidence: input.evidence,
    officialSource: input.officialSource,
  });

  const unresolvedCount = input.validation.unresolvedPlaceholders.length;
  let status = statusFromConfidence(
    confidence.score,
    unresolvedCount,
    input.officialSource
  );

  const evidenceComplete = isOemEvidenceComplete({
    productPageUrl,
    specSheetUrl,
    guide: input.guide ?? null,
    bestSource: input.source ?? null,
  });
  if (input.officialSource && input.source && !evidenceComplete) {
    status = unresolvedCount > 0 ? "resolved_partial" : "needs_review";
  } else if (input.officialSource && !input.source && !evidenceComplete) {
    status = "needs_review";
  }

  if (!input.source && input.officialSource && (productPageUrl || specSheetUrl)) {
    confidence.score = Math.max(confidence.score, specSheetUrl ? 0.45 : 0.32);
    if (confidence.label === "needs_review" && confidence.score >= 0.45) {
      confidence.label = "low";
    }
  }

  const nextActions = buildNextActions(
    status,
    input.validation,
    input.manufacturerDomain,
    evidenceComplete,
    productPageUrl,
    specSheetUrl
  );

  const finalModelNumber = input.validation.finalTokens.join(" ").trim() || undefined;
  const productFamily = resolveProductFamily({
    guide: input.guide,
    fixture: input.fixture,
    source: input.source,
    evidence: input.evidence,
    productPageUrl,
    manufacturer: input.manufacturer,
  });

  return {
    fixtureId: input.fixture.fixtureId,
    tag: input.fixture.tag,
    status,
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain ?? undefined,
    productFamily,
    specSheetUrl,
    productPageUrl,
    productImageUrl: input.productImageUrl ?? input.fixture.productImageUrl,
    finalModelNumber,
    modelNumberRaw: input.fixture.modelNumberRaw,
    unresolvedPlaceholders: input.validation.unresolvedPlaceholders,
    specSheetSegments: input.validation.segments.map((segment) => ({
      segment: segment.segment,
      token: segment.resolvedToken ?? segment.intakeToken,
      status: segment.status,
      reason: segment.reason,
    })),
    orderingGuide: input.guide ?? undefined,
    orderingGuidePageNumbers: input.orderingGuidePageNumbers,
    resolvedAttributes: collectResolvedAttributes(input.validation),
    unresolvedAttributes: collectUnresolvedAttributes(input.validation),
    confidenceScore: confidence.score,
    confidenceLabel: confidence.label,
    evidence: input.evidence,
    rejectedSources: input.rejectedSources,
    searchAttempts: input.searchAttempts,
    nextActions,
  };
}

function collectResolvedAttributes(
  validation: ModelValidationResult
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const segment of validation.segments) {
    if (
      (segment.status === "confirmed" || segment.status === "inferred_from_valid_option") &&
      segment.resolvedToken
    ) {
      out[segment.segment] = segment.resolvedToken;
    }
  }
  return out;
}

function collectUnresolvedAttributes(
  validation: ModelValidationResult
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const segment of validation.segments) {
    if (segment.status === "unresolved" || segment.status === "conflict") {
      out[segment.segment] = segment.intakeToken ?? segment.resolvedToken ?? "";
    }
  }
  return out;
}

function buildNextActions(
  status: ResolvedFixture["status"],
  validation: ModelValidationResult,
  domain?: string | null,
  evidenceComplete?: boolean,
  productPageUrl?: string,
  specSheetUrl?: string
): string[] {
  const actions: string[] = [];
  if (status === "not_found") {
    actions.push("Paste official product page or spec sheet URL.");
    if (domain) actions.push(`Search ${domain} Downloads for the cut sheet PDF.`);
    return actions;
  }
  if (evidenceComplete === false) {
    if (!productPageUrl?.trim()) {
      actions.push("Confirm the official OEM product page URL (search results are not enough).");
    }
    if (!specSheetUrl?.trim()) {
      actions.push("Find the cut-sheet PDF on the product page Downloads section.");
      if (domain) actions.push(`Search ${domain} Downloads for the spec sheet PDF.`);
    }
  }
  for (const unresolved of validation.unresolvedPlaceholders) {
    actions.push(`Select OEM ${unresolved.segment} option to complete the order code.`);
  }
  if (status === "needs_review") {
    actions.push("Review conflicting or low-confidence segments against the OEM ordering guide.");
  }
  return actions.slice(0, 6);
}
