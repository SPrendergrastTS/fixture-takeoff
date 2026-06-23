import type {
  FetchedSource,
  OrderingGuide,
  ResolvedFixtureStatus,
  SpecEvidence,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";
import type { ModelValidationResult } from "@/lib/services/spec-searcher/model-validator";
import { isLikelySpecDocumentUrl } from "@/lib/services/fixtureManufacturerWeb.service";

export type ConfidenceBreakdown = {
  score: number;
  label: "high" | "medium" | "low" | "needs_review";
  factors: string[];
};

export function scoreResolutionConfidence(input: {
  fixture: SpecSearchInput;
  manufacturerDomain?: string | null;
  source?: FetchedSource | null;
  guide?: OrderingGuide | null;
  validation?: ModelValidationResult;
  evidence: SpecEvidence[];
  officialSource: boolean;
  specSheetUrl?: string | null;
  urlOnlySpecAccepted?: boolean;
}): ConfidenceBreakdown {
  let score = 0;
  const factors: string[] = [];
  const specSheetUrl = input.specSheetUrl?.trim();
  const acceptedUrlOnlySpec =
    input.officialSource &&
    input.urlOnlySpecAccepted === true &&
    specSheetUrl !== undefined &&
    isLikelySpecDocumentUrl(specSheetUrl);

  if (input.officialSource) {
    score += 0.2;
    factors.push("Official manufacturer source (+0.20)");
  }
  if (input.source?.sourceType === "manufacturer_pdf") {
    score += 0.2;
    factors.push("Official PDF spec sheet (+0.20)");
  } else if (acceptedUrlOnlySpec) {
    score += 0.4;
    factors.push("Official PDF URL matched schedule identity (+0.40)");
  }
  if (input.source?.sourceType === "manufacturer_product_page") {
    score += 0.12;
    factors.push("Official product page (+0.12)");
  }
  if (input.guide && input.guide.segments.length >= 3) {
    score += 0.15;
    factors.push("Ordering guide parsed (+0.15)");
  }

  const raw = input.fixture.modelNumberRaw ?? "";
  const hay = `${input.source?.text ?? ""}`.toUpperCase();
  if (raw && hay.includes(raw.toUpperCase())) {
    score += 0.2;
    factors.push("Raw model appears in source (+0.20)");
  }

  const matchedAttrs = Object.keys(input.fixture.technicalAttributes ?? {}).length;
  if (matchedAttrs > 0) {
    score += Math.min(0.12, matchedAttrs * 0.03);
    factors.push(`Matched intake attributes (+${Math.min(0.12, matchedAttrs * 0.03).toFixed(2)})`);
  }

  const unresolved = input.validation?.unresolvedPlaceholders.length ?? 0;
  if (unresolved > 0) {
    score -= unresolved * 0.1;
    factors.push(`Unresolved required segments (-${(unresolved * 0.1).toFixed(2)})`);
  }

  if (input.source?.sourceType === "distributor_page") {
    score -= 0.15;
    factors.push("Distributor-only evidence (-0.15)");
  }

  if ((!input.source || input.source.fetchStatus !== "ok") && !acceptedUrlOnlySpec) {
    score -= 0.2;
    factors.push("No usable fetched source (-0.20)");
  }

  score = Math.max(0, Math.min(1, score));
  return { score, label: labelForScore(score), factors };
}

function labelForScore(score: number): ConfidenceBreakdown["label"] {
  if (score >= 0.85) return "high";
  if (score >= 0.7) return "medium";
  if (score >= 0.5) return "low";
  return "needs_review";
}

export function statusFromConfidence(
  score: number,
  unresolvedCount: number,
  hasOfficialSource: boolean
): ResolvedFixtureStatus {
  if (!hasOfficialSource) return "not_found";
  if (unresolvedCount > 0 && score >= 0.45) return "resolved_partial";
  if (score >= 0.85 && unresolvedCount === 0) return "resolved";
  if (score >= 0.5) return "needs_review";
  return "needs_review";
}
