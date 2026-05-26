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
  /\b(order(?:ing)?\s*(?:guide|code|number)|catalog\s*(?:number|#|no\.?)|model\s*(?:number|#|no\.?|code)|configuration\s*(?:guide|chart|table)|how\s+to\s+order|product\s+code|example\s+specification)\b/i;

const EXAMPLE_SPECIFICATION_RE = /\bEXAMPLE\s+SPECIFICATION\b/i;

const SUPPLEMENTARY_SPEC_SECTION_RE =
  /\b(?:DRIVERS|ACCESSORIES|FACTORY\s+FITTED\s+OPTIONS)\b/i;

function orderingGuideSectionText(specText: string): string {
  const idx = specText.search(ORDERING_GUIDE_SECTION_RE);
  if (idx < 0) return specText.slice(0, 4000);
  return specText.slice(Math.max(0, idx - 120), idx + 2200);
}

export { orderingGuideSectionText };

function parseOrderingGuideHeaderRowColumns(section: string): string[] {
  const lines = section.split(/\n/);
  for (const line of lines) {
    const found: { label: string; index: number }[] = [];
    for (const phrase of ORDERING_GUIDE_COLUMN_PHRASES) {
      const match = line.match(phrase.pattern);
      if (match?.index != null) {
        found.push({ label: phrase.label, index: match.index });
      }
    }
    if (found.length < 3) continue;

    found.sort((a, b) => a.index - b.index);
    const seen = new Set<string>();
    const columns: string[] = [];
    for (const item of found) {
      if (seen.has(item.label)) continue;
      seen.add(item.label);
      columns.push(item.label);
    }
    if (columns.length >= 3) return columns;
  }
  return [];
}

/** Parse OEM ordering-guide column headers in spec-sheet document order. */
export function parseOrderingGuideColumnsFromSpecText(specText: string): string[] {
  const evoConfig = parseEvoConfigurationGuideColumnsFromSpecText(specText);
  if (evoConfig) return evoConfig;

  const section = orderingGuideSectionText(specText);
  const headerRow = parseOrderingGuideHeaderRowColumns(section);
  if (headerRow.length >= 3) return headerRow;

  return [];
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

/** Labels common on segment-style OEM ordering guides (e.g. Light Projects). */
const SEGMENT_TABLE_LABEL_RES =
  /\b(?:CABLE\s+TYPE|BEAM|FINISH|LED\s+SOURCE|LUMENS\s*\/\s*COLOUR|COLOR\s+TEMPERATURE|HOUSING|OPTIC|DRIVER\s+TYPE|MOUNTING)\b/i;

function countSegmentTableLabels(text: string): number {
  const labels = [
    /\bCABLE\s+TYPE\b/i,
    /\bBEAM\b/i,
    /\bFINISH\b/i,
    /\bLED\s+SOURCE\b/i,
    /\bLUMENS\s*\/\s*COLOUR\b/i,
    /\bCOLOR\s+TEMPERATURE\b/i,
    /\bHOUSING\b/i,
    /\bOPTIC\b/i,
  ];
  return labels.filter((pattern) => pattern.test(text)).length;
}

/** Score how strongly a PDF page contains a model/configuration ordering guide (not narrative-only). */
function scoreOrderingGuidePage(body: string): number {
  const text = body.trim();
  if (!text) return 0;

  let score = 0;

  if (EXAMPLE_SPECIFICATION_RE.test(text)) score += 48;

  const segmentTables = countSegmentTableLabels(text);
  if (segmentTables >= 3) score += 26;
  else if (segmentTables >= 2) score += 14;

  if (
    /\b\d{4,8}\s*[-–]\s*[\dA-Z]{1,4}\s*[-–]\s*\d{3}\s*[-–]\s*[\dA-Z]{1,4}/i.test(text)
  ) {
    score += 18;
  }

  if (/\bproduct\s+code\b/i.test(text) && segmentTables >= 2) score += 10;

  if (/\bConfigurations\b/i.test(text) && /\bPart ID\b/i.test(text)) score += 25;
  if (/\bConfigurations\b/i.test(text) && /\b\d{3}-\d{4}(?:_us)?\b/.test(text)) score += 20;
  if (
    /\bOptions\b/i.test(text) &&
    /\bColor temperature\b/i.test(text) &&
    /\bLight distribution\b/i.test(text)
  ) {
    score += 18;
  }
  if (parseOrderingGuideHeaderRowColumns(text).length >= 3) score += 15;
  if (/\bCatalog Number Configuration Guide\b/i.test(text)) score += 14;
  if (/\bOrdering Guide\b/i.test(text)) score += 10;

  const catalogRows = text.match(/\b\d{3}-\d{4}(?:_us)?\b/g)?.length ?? 0;
  if (catalogRows >= 2) score += 12;

  const finishSwatches = text.match(/\bRAL\d{4}\b/g)?.length ?? 0;
  if (finishSwatches >= 2) score += 8;

  const genericExampleOnly =
    /Specify product with \d+\s*Digit product code/i.test(text) &&
    catalogRows === 0 &&
    !/\bConfigurations\b/i.test(text) &&
    !/\bOptions\b/i.test(text);

  if (genericExampleOnly) {
    score += 1;
  } else if (ORDERING_GUIDE_SECTION_RE.test(text)) {
    score += 4;
  }

  const accessoryHeavy =
    SUPPLEMENTARY_SPEC_SECTION_RE.test(text) &&
    (/\bDRIVERS\b/i.test(text) || /\bACCESSORIES\b/i.test(text));
  if (accessoryHeavy && !EXAMPLE_SPECIFICATION_RE.test(text) && segmentTables < 2) {
    score -= 40;
  }

  if (
    /\bDRIVERS\b/i.test(text) &&
    segmentTables === 0 &&
    !EXAMPLE_SPECIFICATION_RE.test(text) &&
    !SEGMENT_TABLE_LABEL_RES.test(text)
  ) {
    score -= 20;
  }

  return score;
}

/** Pages in extracted spec text (`--- Page N ---`) that contain ordering-guide content. Best page first. */
export function detectOrderingGuidePageNumbers(specText: string): number[] {
  const chunks = specText.split(/\n--- Page (\d+) ---\n/);
  if (chunks.length <= 1) {
    return ORDERING_GUIDE_SECTION_RE.test(specText) ? [1] : [1];
  }

  const scored: Array<{ page: number; score: number }> = [];
  const exampleSpecPages: number[] = [];
  for (let i = 1; i < chunks.length; i += 2) {
    const pageNum = Number(chunks[i]);
    const body = chunks[i + 1] ?? "";
    if (!Number.isFinite(pageNum) || pageNum < 1) continue;
    if (EXAMPLE_SPECIFICATION_RE.test(body)) exampleSpecPages.push(pageNum);
    const score = scoreOrderingGuidePage(body);
    if (score > 0) scored.push({ page: pageNum, score });
  }

  if (exampleSpecPages.length > 0) {
    return [...new Set(exampleSpecPages.sort((a, b) => a - b))].slice(0, 3);
  }

  if (scored.length === 0) return [1];

  scored.sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) <= 4) return a.page - b.page;
    return scoreDiff;
  });
  return [...new Set(scored.map((entry) => entry.page))].slice(0, 3);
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
