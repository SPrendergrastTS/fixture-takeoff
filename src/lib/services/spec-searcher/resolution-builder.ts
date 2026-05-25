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

export function buildResolvedFixture(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
  source?: FetchedSource | null;
  guide?: OrderingGuide | null;
  validation: ModelValidationResult;
  evidence: SpecEvidence[];
  searchAttempts: SearchAttempt[];
  rejectedSources: string[];
  officialSource: boolean;
}): ResolvedFixture {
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
  const status = statusFromConfidence(
    confidence.score,
    unresolvedCount,
    input.officialSource
  );

  const finalModelNumber = input.validation.finalTokens.join(" ").trim() || undefined;
  const nextActions = buildNextActions(status, input.validation, input.manufacturerDomain);

  return {
    fixtureId: input.fixture.fixtureId,
    tag: input.fixture.tag,
    status,
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain ?? undefined,
    productFamily: input.guide?.productFamily,
    specSheetUrl:
      input.source?.sourceType === "manufacturer_pdf" ? input.source.url : undefined,
    productPageUrl:
      input.source?.sourceType === "manufacturer_product_page" ? input.source.url : undefined,
    finalModelNumber,
    modelNumberRaw: input.fixture.modelNumberRaw,
    unresolvedPlaceholders: input.validation.unresolvedPlaceholders,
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
  domain?: string | null
): string[] {
  const actions: string[] = [];
  if (status === "not_found") {
    actions.push("Paste official product page or spec sheet URL.");
    if (domain) actions.push(`Search ${domain} Downloads for the cut sheet PDF.`);
    return actions;
  }
  for (const unresolved of validation.unresolvedPlaceholders) {
    actions.push(`Ask user for ${unresolved.segment} option.`);
  }
  if (status === "needs_review") {
    actions.push("Review conflicting or low-confidence segments against the OEM ordering guide.");
  }
  return actions.slice(0, 6);
}
