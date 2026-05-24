/**
 * Survey phase — structural analysis of the discovered schedule pages.
 *
 * Determines the layout family, locates per-fixture zones, and records data-
 * quality flags. **Does NOT declare a schema** — Synthesize does that later
 * from real Read evidence.
 *
 * Soft-degrades to `layoutFamily: "unknown"` with `layoutConfidence: "low"`
 * when the layout can't be recognized; hard-fails only when zero tags are
 * parseable across all discovered pages.
 */

import { PdfPageRenderCache } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import {
  loadPdfPageItems,
  type PageItemsAndTsv,
} from "@/lib/services/fixtureScheduleAgent/pdfTextItems.service";
import {
  detectFixtureZones,
  type ZoneCoverage,
} from "@/lib/services/fixtureScheduleAgent/zones";
import {
  compareLuminaireScheduleTags,
  detectScheduleLayoutFromTableTsv,
  expectedTagsFromTableTsv,
  parseLuminaireTagParts,
  parseScheduleRowsFromTableTsv,
} from "@/lib/services/fixtureScheduleAgent/tools";
import {
  scheduleSurveyReportSchema,
  type ScheduleLayoutFamily,
  type ScheduleSurveyReport,
} from "@/schemas/fixtureScheduleAgent";
import type { DiscoveryReport } from "@/schemas/fixtureScheduleAgent";

export class SurveyPhaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SurveyPhaseError";
  }
}

export type SurveyPhaseInput = {
  storedPath: string;
  renderCache: PdfPageRenderCache;
  discovery: DiscoveryReport;
  scannedSchedulePageNumbers: number[];
  onStep?: (step: string) => Promise<void>;
};

export type SurveyPhaseOutput = {
  report: ScheduleSurveyReport;
  pageItems: PageItemsAndTsv[];
  zoneCoverage: ZoneCoverage;
};

const MFR_NAME_FROM_TSV = /\b(WE-EF|LITHONIA|GOTHAM|FINELITE|COOPER|ACUITY|PRESCOLITE|LED LINEAR|LIGHT(?: )?PROJECTS|LIGHT GRAPHIX|STOANE LIGHTING|LUMENPULSE|SANTA & COLE|LINEA LIGHT|ZERO LIGHTING|PEERLESS|MARK LIGHTING)\b/gi;

const PLACEHOLDER_PATTERN = /\b(N\/A|TBD|XXX|\?{2,})\b/i;
const CONFIGURATOR_PATTERN = /\/(LW\d|MB|HL|WB|GS\d|SC)\b/;
const MERGED_CELL_PATTERN = /Range:\s+.+\s+Luminaire code:/i;

/** Labels commonly seen in lighting schedules (used to hint the Read LLM about likely observation labels). */
const KNOWN_LABEL_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bDescription\b\s*:?/i, label: "Description" },
  { pattern: /\bLocation\b\s*:?/i, label: "Location" },
  { pattern: /\bControl\b\s*:?/i, label: "Control" },
  { pattern: /\bFinish\b\s*:?/i, label: "Finish" },
  { pattern: /\bIP\s*rating\b\s*:?/i, label: "IP rating" },
  { pattern: /\bWeight\b\s*:?/i, label: "Weight" },
  { pattern: /\bMounting\b\s*:?/i, label: "Mounting" },
  { pattern: /\bDriver\b\s*:?/i, label: "Driver" },
  { pattern: /\bBeam(?:\s*angle)?\b\s*:?/i, label: "Beam" },
  { pattern: /\bDimming\b\s*:?/i, label: "Dimming" },
  { pattern: /\bColou?r\s*temperature\b/i, label: "Colour temperature" },
  { pattern: /\bLumin(?:aire|ous)\s+lumens?\s+output\b/i, label: "Luminaire lumens output" },
  { pattern: /\bPower\s+consumption/i, label: "Power consumptions" },
  { pattern: /\bColou?r\s+rendering\b/i, label: "Colour rendering (CRI)" },
  { pattern: /\bDimensions?\b\s*:?/i, label: "Dimensions" },
  { pattern: /\bHeight\b\s*:?/i, label: "Height" },
  { pattern: /\bDiameter\b\s*:?/i, label: "Diameter" },
  { pattern: /\bLength\b\s*:?/i, label: "Length" },
  { pattern: /\bAccessor(?:y|ies)\b\s*:?/i, label: "Accessories" },
  { pattern: /\b(?:Catalog|Catalogue|Order|Part|Item|Model|Luminaire)\s*(?:no\.?|#|code|number)\b/i, label: "Model #" },
];

function collectObservedLabels(pageItems: PageItemsAndTsv[]): string[] {
  const found = new Map<string, string>();
  for (const page of pageItems) {
    const text = page.tableTsv;
    for (const { pattern, label } of KNOWN_LABEL_PATTERNS) {
      if (pattern.test(text) && !found.has(label.toLowerCase())) {
        found.set(label.toLowerCase(), label);
      }
    }
  }
  return [...found.values()];
}

export async function runSurveyPhase(
  input: SurveyPhaseInput
): Promise<SurveyPhaseOutput> {
  await input.onStep?.("survey:detect_layout");

  // 1. Load PDF text items + TSV for all discovered schedule pages.
  const pageItems = await loadPdfPageItems(
    input.storedPath,
    input.discovery.schedulePageNumbers,
    input.renderCache
  );

  // 2. Detect layout family per page; pick the dominant family.
  const familyCounts = new Map<ScheduleLayoutFamily, number>();
  for (const page of pageItems) {
    const family = mapLayoutKindToFamily(
      detectScheduleLayoutFromTableTsv(page.tableTsv)
    );
    familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
  }
  const dominantFamily = pickDominantFamily(familyCounts);
  const layoutConfidence =
    dominantFamily === "unknown"
      ? "low"
      : familyCounts.get(dominantFamily) === pageItems.length
        ? "high"
        : "medium";

  // 3. Locate every fixture zone deterministically.
  await input.onStep?.("survey:locate_zones");
  const finalFamily = downgradeFamilyIfScanned(
    dominantFamily,
    input.scannedSchedulePageNumbers,
    pageItems
  );
  const tableTsvByPage = new Map(pageItems.map((p) => [p.pageNumber, p.tableTsv]));
  const zoneCoverage = detectFixtureZones({
    pages: pageItems,
    layoutFamily: finalFamily,
    tableTsvByPage,
  });

  // 4. Index cross-doc artifacts from Discover into the report.
  await input.onStep?.("survey:index_cross_docs");
  const crossDocArtifacts = {
    rcpPageNumbers: input.discovery.rcpPageNumbers,
    specSectionPageNumbers: input.discovery.specSectionPageNumbers,
    cutSheetPageNumbers: input.discovery.cutSheetPageNumbers,
  };

  // 5. Flag quality issues.
  await input.onStep?.("survey:flag_quality");
  const qualityFlags = collectQualityFlags(
    pageItems,
    input.scannedSchedulePageNumbers,
    zoneCoverage
  );

  // 6. Build tag pattern + samples + manufacturer roster.
  const tagSamples = collectTagSamples(pageItems);
  const allTagsSorted = [...tagSamples]
    .map((s) => s.tag)
    .sort(compareLuminaireScheduleTags);
  const tagPattern = inferTagPattern(allTagsSorted);
  const manufacturerRoster = collectManufacturerRoster(pageItems);

  if (allTagsSorted.length === 0 && finalFamily !== "scanned") {
    throw new SurveyPhaseError(
      "Could not identify any fixture TYPE tags on the discovered schedule pages. Try retrying or contact support."
    );
  }

  const observedLabels = collectObservedLabels(pageItems);

  const report = scheduleSurveyReportSchema.parse({
    layoutFamily: finalFamily,
    layoutConfidence,
    tagPattern,
    tagSamples: tagSamples.slice(0, 80),
    manufacturerRoster: manufacturerRoster.slice(0, 60),
    qualityFlags,
    observedLabels,
    crossDocArtifacts,
  });

  return { report, pageItems, zoneCoverage };
}

/* ---------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

function mapLayoutKindToFamily(
  kind: "bpr_card" | "vertical_table" | "unknown"
): ScheduleLayoutFamily {
  if (kind === "bpr_card") return "bpr_card";
  if (kind === "vertical_table") return "vertical_table";
  return "unknown";
}

function pickDominantFamily(
  counts: Map<ScheduleLayoutFamily, number>
): ScheduleLayoutFamily {
  let best: ScheduleLayoutFamily = "unknown";
  let bestCount = 0;
  for (const [family, count] of counts) {
    if (count > bestCount && family !== "unknown") {
      best = family;
      bestCount = count;
    }
  }
  if (best === "unknown" && counts.size === 1 && counts.has("unknown")) {
    return "unknown";
  }
  return best;
}

function downgradeFamilyIfScanned(
  family: ScheduleLayoutFamily,
  scannedSchedulePageNumbers: number[],
  pageItems: PageItemsAndTsv[]
): ScheduleLayoutFamily {
  if (scannedSchedulePageNumbers.length === 0) return family;
  const totalPages = pageItems.length;
  if (totalPages === 0) return family;
  if (scannedSchedulePageNumbers.length / totalPages >= 0.7) return "scanned";
  return family;
}

function collectTagSamples(
  pageItems: PageItemsAndTsv[]
): Array<{ tag: string; pageNumber: number }> {
  const out: Array<{ tag: string; pageNumber: number }> = [];
  const seen = new Set<string>();
  for (const page of pageItems) {
    for (const tag of expectedTagsFromTableTsv(page.tableTsv)) {
      const upper = tag.toUpperCase();
      if (seen.has(upper)) continue;
      seen.add(upper);
      out.push({ tag: upper, pageNumber: page.pageNumber });
    }
  }
  out.sort((a, b) => compareLuminaireScheduleTags(a.tag, b.tag));
  return out;
}

function inferTagPattern(tags: string[]): string | null {
  if (tags.length === 0) return null;
  const luminairePrefix = tags.every((t) => parseLuminaireTagParts(t));
  if (luminairePrefix) return "L## (luminaire — L1, L4A, L16)";
  const lettersFirst = tags.every((t) => /^[A-Z]{1,2}-?\d/.test(t));
  if (lettersFirst) return "Letter prefix + number (e.g. F-1, EM-3)";
  return "mixed / unrecognized pattern";
}

function collectManufacturerRoster(pageItems: PageItemsAndTsv[]): string[] {
  const seen = new Map<string, string>();
  for (const page of pageItems) {
    const hits = page.tableTsv.match(MFR_NAME_FROM_TSV) ?? [];
    for (const hit of hits) {
      const key = hit.trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, hit.trim());
    }
  }
  return [...seen.values()];
}

function collectQualityFlags(
  pageItems: PageItemsAndTsv[],
  scannedSchedulePageNumbers: number[],
  zoneCoverage: ZoneCoverage
): string[] {
  const flags: string[] = [];

  if (scannedSchedulePageNumbers.length > 0) {
    flags.push(
      `Scanned page(s): ${scannedSchedulePageNumbers.join(", ")} — vision read required.`
    );
  }

  if (zoneCoverage.missingTags.length > 0) {
    flags.push(
      `Could not isolate zones for tag(s): ${zoneCoverage.missingTags.slice(0, 10).join(", ")}${zoneCoverage.missingTags.length > 10 ? "…" : ""}. Read will fall back to page-wide context for these.`
    );
  }

  let hasPlaceholders = false;
  let hasConfigurators = false;
  let hasMergedCells = false;

  for (const page of pageItems) {
    if (!hasPlaceholders && PLACEHOLDER_PATTERN.test(page.tableTsv)) {
      hasPlaceholders = true;
    }
    if (!hasConfigurators && CONFIGURATOR_PATTERN.test(page.tableTsv)) {
      hasConfigurators = true;
    }
    if (!hasMergedCells && MERGED_CELL_PATTERN.test(page.tableTsv)) {
      hasMergedCells = true;
    }
  }
  if (hasPlaceholders) {
    flags.push("Schedule contains placeholder codes (N/A, TBD, XXX) — flag for human review.");
  }
  if (hasConfigurators) {
    flags.push("Configurator-style order codes (slash-separated options) detected.");
  }
  if (hasMergedCells) {
    flags.push("Merged 'Range: / Luminaire code:' cells detected (BPR-card style).");
  }

  return flags;
}

/** Tag set sorted in schedule order — used by the orchestrator for stable iteration. */
export function surveyOrderedTags(survey: ScheduleSurveyReport): string[] {
  return survey.tagSamples
    .map((s) => s.tag.toUpperCase())
    .sort(compareLuminaireScheduleTags);
}

/** Required-field grounding from the deterministic table parser, per tag. */
export function tableParseGroundingByTag(
  pageItems: PageItemsAndTsv[]
): Map<string, {
  tag: string;
  manufacturer: string | null;
  productName: string | null;
  model: string | null;
  pageNumber: number;
}> {
  const out = new Map<string, {
    tag: string;
    manufacturer: string | null;
    productName: string | null;
    model: string | null;
    pageNumber: number;
  }>();

  for (const page of pageItems) {
    const parsed = parseScheduleRowsFromTableTsv(page.tableTsv);
    for (const row of parsed) {
      const tag = row.tag.trim().toUpperCase();
      if (!tag || out.has(tag)) continue;
      const fields = row.fields ?? {};
      out.set(tag, {
        tag,
        manufacturer: fields.manufacturer?.trim() || null,
        productName: fields.productName?.trim() || null,
        model: fields.model?.trim() || fields.catalogNumber?.trim() || null,
        pageNumber: page.pageNumber,
      });
    }
  }
  return out;
}
