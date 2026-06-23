/**
 * Discover phase — classify every page of the upload as one of:
 *
 *   schedule | rcp | spec_section | cut_sheet | other
 *
 * For short docs (≤10 candidate pages) we lean on the deterministic
 * scoring heuristics already in `fixtureSchedulePdf.service.ts`.
 *
 * For long CD sets we run a vision TOC scan against the cover + back-matter
 * pages to narrow down sheet ranges, then verify those ranges with scoring.
 *
 * Always emits at least one schedule candidate or throws a typed
 * `DiscoverPhaseError` for the orchestrator to surface as a hard failure.
 */

import {
  PdfPageRenderCache,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import {
  detectSchedulePageNumbers,
  detectScannedSchedulePages,
  fixtureTableContentBoost,
  getLightingSchedulePageCandidates,
  inventoryPdfPages,
  scorePageForLightingFixtureSchedule,
  type PdfPageInventory,
} from "@/lib/services/fixtureScheduleAgent/tools";
import {
  findTableOfContentsPages,
  type TocScanResult,
} from "@/lib/services/fixtureScheduleAgent/tocScan.service";
import {
  discoveryReportSchema,
  type DiscoveryReport,
} from "@/schemas/fixtureScheduleAgent";

export class DiscoverPhaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscoverPhaseError";
  }
}

export type DiscoverPhaseInput = {
  storedPath: string;
  fileName?: string | null;
  renderCache: PdfPageRenderCache;
  onStep?: (step: string) => Promise<void>;
};

export type DiscoverPhaseOutput = {
  inventory: PdfPageInventory;
  schedulePageNumbers: number[];
  scannedSchedulePageNumbers: number[];
  report: DiscoveryReport;
  tocScan: TocScanResult | null;
};

const MAX_SCHEDULE_PAGES = 12;
const LONG_DOC_TOC_THRESHOLD = 20;

const RCP_SIGNAL = /\b(reflected\s+ceiling\s+plan|rcp[-_\s]?\d|r\.?c\.?p\.?)\b/i;
const SPEC_SECTION_SIGNAL =
  /\b(section\s+26\s*50|division\s+26|26\s*50\s*00|interior\s+lighting\s*\(?section)\b/i;
const CUT_SHEET_SIGNAL =
  /\b(submittal|cut\s*sheet|spec\s*sheet|product\s+data\s+sheet)\b/i;

export async function runDiscoverPhase(
  input: DiscoverPhaseInput
): Promise<DiscoverPhaseOutput> {
  await input.onStep?.("discover:classify_pages");
  const inventory = await inventoryPdfPages(input.storedPath);

  if (inventory.pageCount === 0) {
    throw new DiscoverPhaseError(
      "PDF has no readable pages — cannot extract a fixture schedule."
    );
  }

  const hasAnyText = inventory.pages.some(
    (p) => p.textSample.trim().length > 0 || p.tableTsv.trim().length > 0
  );
  if (!hasAnyText) {
    throw new DiscoverPhaseError(
      "This PDF has no text layer. Add an OCR'd version of the drawings or enter the schedule manually."
    );
  }

  const candidates = getLightingSchedulePageCandidates(inventory.pages, 60);
  const isLongDoc =
    inventory.pageCount > LONG_DOC_TOC_THRESHOLD || candidates.length > 14;

  // 1. TOC scan when we're looking at a CD set.
  let tocScan: TocScanResult | null = null;
  if (isLongDoc) {
    await input.onStep?.("discover:toc_scan");
    tocScan = await findTableOfContentsPages(input.storedPath, input.renderCache, {
      pageCount: inventory.pageCount,
    });
  }

  // 2. Heuristic schedule page detection — works for short docs and is a
  //    safety net for long ones.
  const heuristicSchedulePages = detectSchedulePageNumbers(
    inventory.pages,
    MAX_SCHEDULE_PAGES,
    { fileName: input.fileName }
  );

  // 3. Merge TOC schedule hints with heuristic picks. TOC hints win on order,
  //    heuristic fills gaps up to MAX_SCHEDULE_PAGES.
  const tocSchedule = tocScan?.hint.schedulePageNumbers ?? [];
  const scheduleSet = new Set<number>();
  for (const n of tocSchedule) scheduleSet.add(n);
  for (const n of heuristicSchedulePages) {
    if (scheduleSet.size >= MAX_SCHEDULE_PAGES) break;
    scheduleSet.add(n);
  }
  let schedulePageNumbers = [...scheduleSet].sort((a, b) => a - b);

  let confidence: "high" | "medium" | "low" = "medium";
  const rationaleParts: string[] = [];
  if (tocSchedule.length > 0 && heuristicSchedulePages.some((p) => tocSchedule.includes(p))) {
    confidence = "high";
    rationaleParts.push(
      `TOC scan and heuristic scoring agree on schedule sheet(s) ${tocSchedule.filter((p) => heuristicSchedulePages.includes(p)).join(", ")}.`
    );
  } else if (tocSchedule.length > 0) {
    confidence = "medium";
    rationaleParts.push(
      `TOC scan identified schedule sheet(s) ${tocSchedule.join(", ")}.`
    );
  } else if (heuristicSchedulePages.length > 0) {
    confidence = "medium";
    rationaleParts.push(
      `Heuristic scoring identified schedule sheet(s) ${heuristicSchedulePages.join(", ")}.`
    );
  }

  // 4. Soft fallback: nothing found yet — take the single highest-scoring page.
  if (schedulePageNumbers.length === 0) {
    const ranked = [...inventory.pages]
      .filter((p) => p.scheduleScore > 0)
      .sort((a, b) => b.scheduleScore - a.scheduleScore);
    if (ranked[0]) {
      schedulePageNumbers = [ranked[0].pageNumber];
      confidence = "low";
      rationaleParts.push(
        `No clear schedule signal; falling back to highest-scoring page ${ranked[0].pageNumber} (score ${ranked[0].scheduleScore}).`
      );
    }
  }

  if (schedulePageNumbers.length === 0) {
    throw new DiscoverPhaseError(
      "Could not identify any fixture schedule page in this PDF. Try a drawing set that includes an electrical lighting fixture schedule sheet."
    );
  }

  // 5. Classify the rest of the artifacts (RCPs, spec sections, cut sheets).
  const rcpPageNumbers = mergeNumberLists(
    tocScan?.hint.rcpPageNumbers ?? [],
    detectRcpPages(inventory)
  );
  const specSectionPageNumbers = mergeNumberLists(
    tocScan?.hint.specSectionPageNumbers ?? [],
    detectSpecSectionPages(inventory)
  );
  const cutSheetPageNumbers = mergeNumberLists(
    tocScan?.hint.cutSheetPageNumbers ?? [],
    detectCutSheetPages(inventory)
  );

  await input.onStep?.("discover:confirm_artifacts");

  const scannedSchedulePageNumbers = detectScannedSchedulePages(
    inventory.pages,
    schedulePageNumbers
  );
  if (scannedSchedulePageNumbers.length > 0) {
    rationaleParts.push(
      `Scanned page(s) ${scannedSchedulePageNumbers.join(", ")} — text layer is missing or thin; vision Read will fall back further.`
    );
  }

  const rationale =
    rationaleParts.join(" ") ||
    `Selected schedule sheet(s) ${schedulePageNumbers.join(", ")}.`;

  const report = discoveryReportSchema.parse({
    schedulePageNumbers,
    rcpPageNumbers,
    specSectionPageNumbers,
    cutSheetPageNumbers,
    discoveryRationale: rationale,
    confidence,
    tocPageNumbers: tocScan?.toggledPages,
  });

  return {
    inventory,
    schedulePageNumbers,
    scannedSchedulePageNumbers,
    report,
    tocScan,
  };
}

function mergeNumberLists(a: number[], b: number[], maxLen = 40): number[] {
  const set = new Set<number>([...a, ...b]);
  return [...set].sort((x, y) => x - y).slice(0, maxLen);
}

function detectRcpPages(inventory: PdfPageInventory): number[] {
  return inventory.pages
    .filter((p) => RCP_SIGNAL.test(p.textSample))
    .map((p) => p.pageNumber);
}

function detectSpecSectionPages(inventory: PdfPageInventory): number[] {
  return inventory.pages
    .filter((p) => SPEC_SECTION_SIGNAL.test(p.textSample))
    .map((p) => p.pageNumber);
}

function detectCutSheetPages(inventory: PdfPageInventory): number[] {
  return inventory.pages
    .filter(
      (p) =>
        CUT_SHEET_SIGNAL.test(p.textSample) &&
        fixtureTableContentBoost(p.textSample) < 12 &&
        scorePageForLightingFixtureSchedule(p.textSample) < 6
    )
    .map((p) => p.pageNumber);
}
