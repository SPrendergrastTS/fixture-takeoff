import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import type { FixtureScheduleLineDiff } from "@/lib/services/fixtureScheduleCommitDiff.service";
import {
  detectScheduleLayoutFromTableTsv,
  expectedTagsFromTableTsv,
  type ScheduleLayoutKind,
} from "@/lib/services/fixtureScheduleTableParse.service";

export type PageTagCompleteness = {
  expectedCount: number;
  actualCount: number;
  missingTags: string[];
  extraTags: string[];
  ok: boolean;
};

export type ExtractionQualitySummary = {
  layoutKind: ScheduleLayoutKind;
  tagCompleteness: {
    expectedTotal: number;
    extractedTotal: number;
    missingTags: string[];
    extraTags: string[];
    complete: boolean;
  };
  scannedPageNumbers: number[];
};

export type CommitDiffMetrics = {
  tagsAdded: number;
  tagsRemoved: number;
  fieldChanges: number;
  byField: Record<string, number>;
};

const MIN_TABLE_TSV_CHARS = 80;
const MIN_TEXT_SAMPLE_CHARS = 120;

export function checkPageTagCompleteness(
  tableTsv: string,
  lines: FixtureScheduleLineDraft[]
): PageTagCompleteness {
  const expected = expectedTagsFromTableTsv(tableTsv);
  const expectedSet = new Set(expected);
  const actualTags = lines.map((l) => l.tag.trim().toUpperCase()).filter(Boolean);
  const actualSet = new Set(actualTags);

  const missingTags = expected.filter((t) => !actualSet.has(t));
  const extraTags = actualTags.filter((t) => !expectedSet.has(t));

  return {
    expectedCount: expected.length,
    actualCount: actualTags.length,
    missingTags,
    extraTags,
    ok: missingTags.length === 0 && extraTags.length === 0,
  };
}

export function formatTagCompletenessWarning(
  pageNumber: number,
  check: PageTagCompleteness
): string {
  if (check.ok) return "";
  const parts: string[] = [];
  if (check.missingTags.length > 0) {
    parts.push(
      `missing ${check.missingTags.length} TYPE tag(s): ${check.missingTags.slice(0, 8).join(", ")}${check.missingTags.length > 8 ? "…" : ""}`
    );
  }
  if (check.extraTags.length > 0) {
    parts.push(
      `extra ${check.extraTags.length} TYPE tag(s): ${check.extraTags.slice(0, 8).join(", ")}${check.extraTags.length > 8 ? "…" : ""}`
    );
  }
  return `Page ${pageNumber}: table layout expects ${check.expectedCount} fixture TYPE tags but merge produced ${check.actualCount} (${parts.join("; ")}).`;
}

export function detectScannedSchedulePages(
  pages: Array<{ pageNumber: number; tableTsv: string; textSample: string }>,
  schedulePageNumbers: number[]
): number[] {
  const scanned: number[] = [];
  for (const pageNum of schedulePageNumbers) {
    const page = pages.find((p) => p.pageNumber === pageNum);
    if (!page) continue;
    const tsvLen = page.tableTsv.trim().length;
    const textLen = page.textSample.trim().length;
    if (tsvLen < MIN_TABLE_TSV_CHARS && textLen < MIN_TEXT_SAMPLE_CHARS) {
      scanned.push(pageNum);
    }
  }
  return scanned;
}

export function formatScannedPdfWarning(pageNumbers: number[]): string {
  if (pageNumbers.length === 0) return "";
  const list = pageNumbers.join(", ");
  return `Schedule page(s) ${list} appear to be scanned images with no usable text layer — extraction may be incomplete. Re-upload a text-based PDF or OCR the schedule sheet.`;
}

export function summarizeExtractionQuality(input: {
  pageTexts: Array<{ pageNumber: number; tableTsv?: string }>;
  lines: FixtureScheduleLineDraft[];
  scannedPageNumbers: number[];
}): ExtractionQualitySummary {
  let expectedTotal = 0;
  const missing = new Set<string>();
  const extra = new Set<string>();

  for (const page of input.pageTexts) {
    const table = page.tableTsv?.trim() ?? "";
    if (!table) continue;
    const pageLines = input.lines.filter((line) => {
      const pages = line.sourcePageNumbers;
      if (!pages?.length) return input.pageTexts.length === 1;
      return pages.includes(page.pageNumber);
    });
    const check = checkPageTagCompleteness(table, pageLines);
    expectedTotal += check.expectedCount;
    for (const t of check.missingTags) missing.add(t);
    for (const t of check.extraTags) extra.add(t);
  }

  const layoutCounts = new Map<ScheduleLayoutKind, number>();
  for (const page of input.pageTexts) {
    const table = page.tableTsv?.trim() ?? "";
    if (!table) continue;
    const kind = detectScheduleLayoutFromTableTsv(table);
    layoutCounts.set(kind, (layoutCounts.get(kind) ?? 0) + 1);
  }

  let layoutKind: ScheduleLayoutKind = "unknown";
  let best = 0;
  for (const [kind, count] of layoutCounts) {
    if (count > best) {
      best = count;
      layoutKind = kind;
    }
  }

  return {
    layoutKind,
    tagCompleteness: {
      expectedTotal,
      extractedTotal: input.lines.length,
      missingTags: [...missing].sort(),
      extraTags: [...extra].sort(),
      complete: missing.size === 0 && extra.size === 0,
    },
    scannedPageNumbers: input.scannedPageNumbers,
  };
}

export function computeCommitDiffMetrics(diff: FixtureScheduleLineDiff): CommitDiffMetrics {
  const byField: Record<string, number> = {};
  for (const change of diff.fieldChanges) {
    byField[change.field] = (byField[change.field] ?? 0) + 1;
  }
  return {
    tagsAdded: diff.tagChanges.added.length,
    tagsRemoved: diff.tagChanges.removed.length,
    fieldChanges: diff.fieldChanges.length,
    byField,
  };
}

export function layoutMemoryNomination(
  layoutKind: ScheduleLayoutKind
): { key: string; title: string; instruction: string } | null {
  if (layoutKind === "bpr_card") {
    return {
      key: "bpr_card_schedule_layout",
      title: "BPR card fixture schedule layout",
      instruction:
        "This drawing set uses horizontal BPR fixture cards (Ref. L1 L2 L3 rows, merged Range + Luminaire code cells). Preserve table-parser TYPE order; letter-suffix variants (L4A, L4B) often appear on orphan lines below the Ref. row.",
    };
  }
  if (layoutKind === "vertical_table") {
    return {
      key: "vertical_table_schedule_layout",
      title: "Vertical TYPE-column schedule",
      instruction:
        "Fixture schedule uses a vertical table with TYPE/MARK in the first column. Map drawing headers to schema fields; never invent TYPE tags from catalog numbers.",
    };
  }
  return null;
}
