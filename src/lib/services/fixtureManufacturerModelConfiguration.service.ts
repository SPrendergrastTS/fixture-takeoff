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

const ORDERING_GUIDE_COLUMN_PHRASES: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "Nominal Lumens", pattern: /\bNominal\s+Lumens\b/i },
  { label: "Color Temperature", pattern: /\bColor\s+Temperature\b/i },
  { label: "Aperture/Trim Color", pattern: /\bAperture\s*\/\s*Trim\s+Color\b/i },
  { label: "Distribution", pattern: /\bDistribution\b/i },
  { label: "Mounting", pattern: /\bMounting\b/i },
  { label: "Length", pattern: /\bLength\b/i },
  { label: "Series", pattern: /\bSeries\b/i },
  { label: "Type", pattern: /\bType\b/i },
  { label: "Voltage", pattern: /\bVoltage\b/i },
  { label: "Options", pattern: /\bOptions\b/i },
  { label: "Finish", pattern: /\bFinish\b/i },
  { label: "CRI", pattern: /\bCRI\b/i },
  { label: "Driver", pattern: /\bdriver\b/i },
  { label: "Dimming", pattern: /\bdimming\b/i },
  { label: "Source", pattern: /\bsource\b/i },
];

/** Gotham EVO catalog configuration bar: finish → voltage → driver → options. */
export const EVO_CONFIGURATION_GUIDE_COLUMNS = [
  "Finish",
  "Voltage",
  "Driver",
  "Options",
] as const;

/** Detect the EVO LED catalog finish / voltage / driver / options header row. */
export function parseEvoConfigurationGuideColumnsFromSpecText(specText: string): string[] | null {
  const text = specText.slice(0, 20000);
  const finishIdx = text.search(/\bfinish\b/i);
  const voltageIdx = text.search(/\bvoltage\b/i);
  const driverIdx = text.search(/\bdriver\b/i);
  const optionsIdx = text.search(/\boptions\b/i);

  if (
    finishIdx < 0 ||
    voltageIdx <= finishIdx ||
    driverIdx <= voltageIdx ||
    optionsIdx <= driverIdx ||
    optionsIdx - finishIdx > 900
  ) {
    return null;
  }

  return [...EVO_CONFIGURATION_GUIDE_COLUMNS];
}

const ORDERING_GUIDE_SECTION_RE =
  /\b(order(?:ing)?\s*(?:guide|code|number)|catalog\s*(?:number|#|no\.?)|model\s*(?:number|#|no\.?|code)|configuration\s*(?:guide|chart|table)|how\s+to\s+order|product\s+code)\b/i;

function orderingGuideSectionText(specText: string): string {
  const idx = specText.search(ORDERING_GUIDE_SECTION_RE);
  if (idx < 0) return specText.slice(0, 4000);
  return specText.slice(Math.max(0, idx - 120), idx + 2200);
}

/** Parse OEM ordering-guide column headers in spec-sheet document order. */
export function parseOrderingGuideColumnsFromSpecText(specText: string): string[] {
  const evoConfig = parseEvoConfigurationGuideColumnsFromSpecText(specText);
  if (evoConfig) return evoConfig;

  const section = orderingGuideSectionText(specText);
  const found: { label: string; index: number }[] = [];

  for (const phrase of ORDERING_GUIDE_COLUMN_PHRASES) {
    const match = section.match(phrase.pattern);
    if (match?.index != null) {
      found.push({ label: phrase.label, index: match.index });
    }
  }

  found.sort((a, b) => a.index - b.index);

  const seen = new Set<string>();
  const columns: string[] = [];
  for (const item of found) {
    if (seen.has(item.label)) continue;
    seen.add(item.label);
    columns.push(item.label);
  }

  return columns;
}

/** Fallback column order when spec text did not yield a header row. */
export function defaultOrderingGuideColumnsForSchedule(scheduleModel: string): string[] {
  const upper = scheduleModel.trim().toUpperCase();
  if (/^EVO\b/.test(upper)) {
    return [...EVO_CONFIGURATION_GUIDE_COLUMNS];
  }
  if (/^OPM4\b|^OPM\b/.test(upper)) {
    return [
      "Series",
      "Length",
      "Distribution",
      "Source",
      "CRI",
      "Color Temperature",
      "Mounting",
      "Voltage",
      "Options",
    ];
  }
  if (/^BPRO?\d|^BPR\d|^P\d{2}\b/.test(upper)) {
    return [
      "Series",
      "Type",
      "Distribution",
      "Source",
      "Nominal Lumens",
      "Finish",
      "Mounting",
      "Voltage",
      "Options",
    ];
  }
  return [];
}

/** PDF body text that is spectral / LM-79 data — not an ordering-guide spec sheet. */
export function isNonOrderingSpecPdfText(specText: string): boolean {
  const text = specText.trim();
  if (!text) return false;

  const head = text.slice(0, 8000);
  const hasOrderingGuide =
    ORDERING_GUIDE_SECTION_RE.test(text) ||
    parseOrderingGuideColumnsFromSpecText(text).length >= 3 ||
    /\b(order(?:ing)?\s*guide|catalog\s*(?:number|#)|how\s+to\s+order)\b/i.test(head);
  if (hasOrderingGuide) return false;

  return (
    /\bspectral\s+data\s+report\b/i.test(head) ||
    /\blm[\s-]?79(?:[\s-]?08)?\s+test\s+report\b/i.test(head) ||
    /\bspectral\s+flux\b/i.test(head) ||
    /\bchromaticity\s+coordinates\b/i.test(head) ||
    /\bmelanopic\s+ratio\b/i.test(head) ||
    (/\biesna\b/i.test(head) && /\btest\s+report\b/i.test(head))
  );
}

/** Pages in extracted spec text (`--- Page N ---`) that contain ordering-guide content. */
export function detectOrderingGuidePageNumbers(specText: string): number[] {
  const pages: number[] = [];
  const chunks = specText.split(/\n--- Page (\d+) ---\n/);
  if (chunks.length <= 1) {
    return ORDERING_GUIDE_SECTION_RE.test(specText) ? [1] : [1];
  }

  for (let i = 1; i < chunks.length; i += 2) {
    const pageNum = Number(chunks[i]);
    const body = chunks[i + 1] ?? "";
    if (!Number.isFinite(pageNum) || pageNum < 1) continue;
    if (ORDERING_GUIDE_SECTION_RE.test(body)) {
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
  /** Column headers from the OEM spec ordering guide, in document order. */
  orderingGuideColumns: string[];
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
  if (isNonOrderingSpecPdfText(input.specText)) {
    return {
      completeness: 0,
      confirmedSegments: [],
      reviewSegments: [],
      unconfirmedSegments: [],
      orderingGuidePageNumbers: [1],
      orderingGuideColumns: [],
    };
  }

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
    orderingGuideColumns: parseOrderingGuideColumnsFromSpecText(input.specText),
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
