/**
 * Assess how completely the agent configured a schedule order code against an OEM
 * spec sheet ordering guide (page 1 on most spec PDFs).
 */

import {
  matchScheduleConfigTokensOnDocument,
  scheduleModelConfigTokens,
  unmatchedScheduleConfigTokens,
  type CatalogMatchEvaluation,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { shouldFlagCatalogGapForReview } from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import type { FixtureManufacturerFilledFields } from "@/schemas/fixtureManufacturerEnrichment";

/** Schedule segments confirmed — below this stays low_confidence. */
export const MODEL_CONFIG_INCOMPLETE_THRESHOLD = 0.5;

const ORDERING_GUIDE_PAGE_RE =
  /\b(order(?:ing)?\s*(?:guide|code|number)|catalog\s*(?:number|#|no\.?)|model\s*(?:number|#|no\.?|code)|configuration\s*(?:guide|chart|table)|how\s+to\s+order|product\s+code)\b/i;

/** Pages in extracted spec text (`--- Page N ---`) that contain ordering-guide content. */
export function detectOrderingGuidePageNumbers(specText: string): number[] {
  const pages: number[] = [];
  const chunks = specText.split(/\n--- Page (\d+) ---\n/);
  if (chunks.length <= 1) {
    return ORDERING_GUIDE_PAGE_RE.test(specText) ? [1] : [1];
  }

  for (let i = 1; i < chunks.length; i += 2) {
    const pageNum = Number(chunks[i]);
    const body = chunks[i + 1] ?? "";
    if (!Number.isFinite(pageNum) || pageNum < 1) continue;
    if (ORDERING_GUIDE_PAGE_RE.test(body)) {
      pages.push(pageNum);
    }
  }

  if (pages.length === 0) pages.push(1);
  return [...new Set(pages)].slice(0, 3);
}

export type ModelConfigurationAssessment = {
  /** 0–1 share of schedule config segments confirmed on the OEM document. */
  completeness: number;
  confirmedSegments: string[];
  /** Segments that failed validation and need human review (not schedule tokens missing from PDF text). */
  reviewSegments: string[];
  /** Unmatched on document — used for completeness scoring only. */
  unconfirmedSegments: string[];
  orderingGuidePageNumbers: number[];
};

function scheduleFieldTokens(
  filledFields?: FixtureManufacturerFilledFields | null
): string[] {
  const out: string[] = [];
  const add = (val: string | null | undefined) => {
    const t = val?.trim();
    if (t && t.length >= 2) out.push(t);
  };
  add(filledFields?.wattage);
  add(filledFields?.load);
  add(filledFields?.wattsPerFoot);
  add(filledFields?.voltage);
  add(filledFields?.colorTemp);
  add(filledFields?.mounting);
  add(filledFields?.dimming);
  add(filledFields?.lumens);
  add(filledFields?.driver);
  add(filledFields?.lampType);
  return out;
}

/**
 * Score how much of the schedule order code is confirmed against the spec sheet
 * ordering guide, using model tokens plus schedule row field values.
 */
export function assessModelConfiguration(input: {
  scheduleModel: string;
  specText: string;
  urls?: Array<string | null | undefined>;
  filledFields?: FixtureManufacturerFilledFields | null;
  unknownConfigurationItems?: readonly string[];
  catalogEval?: CatalogMatchEvaluation;
}): ModelConfigurationAssessment {
  const scheduleModel = input.scheduleModel.trim();
  const tokens = scheduleModelConfigTokens(scheduleModel);
  const urls = input.urls ?? [];
  const hayParts = [input.specText, ...scheduleFieldTokens(input.filledFields)];

  const tokenMatch = matchScheduleConfigTokensOnDocument(scheduleModel, urls, ...hayParts);
  const unmatched = unmatchedScheduleConfigTokens(scheduleModel, urls, ...hayParts);

  let confirmedSegments = tokens.filter((t) => !unmatched.includes(t));
  let reviewSegments: string[] = [];

  if (input.catalogEval?.tier === "configurable") {
    reviewSegments = unmatched.filter((token) =>
      shouldFlagCatalogGapForReview(token, scheduleModel, "configurable")
    );
  } else if (input.catalogEval?.gapTokens?.length) {
    for (const gap of input.catalogEval.gapTokens) {
      const token = gap.replace(/^Spec sheet ordering guide — confirm:\s*/i, "").trim();
      if (
        token &&
        shouldFlagCatalogGapForReview(token, scheduleModel, input.catalogEval.tier)
      ) {
        reviewSegments.push(token);
      }
      confirmedSegments = confirmedSegments.filter(
        (c) => c.toUpperCase() !== token.toUpperCase()
      );
    }
  } else {
    reviewSegments = unmatched.filter((token) =>
      shouldFlagCatalogGapForReview(token, scheduleModel, input.catalogEval?.tier ?? "none")
    );
  }

  if (input.unknownConfigurationItems?.length) {
    for (const item of input.unknownConfigurationItems) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      const tokenFromItem = trimmed.replace(/^Spec sheet ordering guide — confirm:\s*/i, "").trim();
      const tokenMatch = tokens.find(
        (t) =>
          trimmed.toUpperCase().includes(t.toUpperCase()) ||
          tokenFromItem.toUpperCase() === t.toUpperCase()
      );
      if (
        tokenMatch &&
        shouldFlagCatalogGapForReview(
          tokenMatch,
          scheduleModel,
          input.catalogEval?.tier ?? "none"
        ) &&
        !reviewSegments.includes(tokenMatch)
      ) {
        reviewSegments.push(tokenMatch);
      }
    }
  }

  const unconfirmedSegments = [...unmatched];

  const totalCount = tokenMatch.totalCount || tokens.length;
  const completeness =
    totalCount > 0
      ? Math.min(1, Math.max(0, tokenMatch.matchedCount / totalCount))
      : 0;

  return {
    completeness,
    confirmedSegments: [...new Set(confirmedSegments)],
    reviewSegments: [...new Set(reviewSegments)],
    unconfirmedSegments: [...new Set(unconfirmedSegments)],
    orderingGuidePageNumbers: detectOrderingGuidePageNumbers(input.specText),
  };
}

export function isModelConfigurationComplete(assessment: ModelConfigurationAssessment): boolean {
  return (
    assessment.completeness >= 1 ||
    (assessment.reviewSegments.length === 0 &&
      assessment.completeness >= MODEL_CONFIG_INCOMPLETE_THRESHOLD)
  );
}

export function isModelConfigurationIncomplete(assessment: ModelConfigurationAssessment): boolean {
  return (
    assessment.completeness >= MODEL_CONFIG_INCOMPLETE_THRESHOLD &&
    !isModelConfigurationComplete(assessment)
  );
}

export function modelConfigurationStatusLabel(completeness: number): string {
  const pct = Math.round(completeness * 100);
  if (pct >= 100) return "Fully configured";
  if (pct >= MODEL_CONFIG_INCOMPLETE_THRESHOLD * 100) {
    return `Incomplete (${pct}% configured)`;
  }
  return `Low confidence (${pct}% configured)`;
}
