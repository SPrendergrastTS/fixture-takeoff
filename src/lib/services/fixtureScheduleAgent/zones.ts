/**
 * Compute per-fixture zone bounding boxes from PDF text item positions.
 *
 * **Coordinate system**: items are in VIEWPORT (canvas) coordinates after
 * `loadPdfPageItems` applies the page's viewport.transform. That means:
 *   - x increases rightward (same as PDF)
 *   - y increases DOWNWARD (top-left origin, opposite of raw PDF user space)
 *   - widthUserUnits / heightUserUnits match the rendered PNG's pixel grid at scale 1
 *
 * Zones are picked deterministically; each one drives both vision crops
 * (`renderPdfPageRegion`) and text isolation (`extractZoneText`).
 *
 * Layout detection is **visual**, not text-based:
 *   - If TYPE tags cluster at the same y (one horizontal row of tags): true
 *     "card grid" layout — fixtures share rows, columns split per fixture.
 *   - If TYPE tags cluster at the same x (vertical stack of tags): standard
 *     vertical_table layout — each fixture is one horizontal row of data.
 *   - Hybrid: detect multiple tag clusters and combine.
 *
 * BPR PDFs (Ref. column on the left of a landscape table) end up as
 * vertical_table after viewport rotation, even though their TSV text patterns
 * (Range:, Luminaire code:, Ref.) hint at "card" style.
 */

import {
  parseLuminaireTagParts,
  parseScheduleRowsFromTableTsv,
} from "@/lib/services/fixtureScheduleTableParse.service";
import type {
  ScheduleLayoutFamily,
  ZoneRect,
} from "@/schemas/fixtureScheduleAgent";

const LUMINAIRE_TAG_EXACT = /^L\d{1,2}[A-Z]{0,2}$/i;
const LUMINAIRE_TAG_LEADING = /^(L\d{1,2}[A-Z]{0,2})\b/i;

/** Items in viewport (y-down) coordinates. */
export type PdfTextItem = {
  str: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
};

export type PdfPageItems = {
  pageNumber: number;
  widthUserUnits: number;
  heightUserUnits: number;
  items: PdfTextItem[];
};

export type DetectFixtureZonesInput = {
  pages: PdfPageItems[];
  /** Hint from Survey — only used when visual detection is ambiguous. */
  layoutFamily: ScheduleLayoutFamily;
  tableTsvByPage?: Map<number, string>;
};

export type ZoneMap = Map<string, ZoneRect[]>;

export type ZoneCoverage = {
  zones: ZoneMap;
  missingTags: string[];
  orphanTags: string[];
  fallbackPageRects: Map<number, ZoneRect>;
};

const PAD_USER_UNITS = 4;
const MIN_ZONE_AREA = 400;

/* ---------------------------------------------------------------------------
 * Public API
 * ------------------------------------------------------------------------- */

export function detectFixtureZones(input: DetectFixtureZonesInput): ZoneCoverage {
  const zones: ZoneMap = new Map();

  for (const page of input.pages) {
    if (input.layoutFamily === "scanned") continue;
    collectZonesForPage(page, zones);
  }

  const expectedTags = new Set<string>();
  if (input.tableTsvByPage) {
    for (const tsv of input.tableTsvByPage.values()) {
      const parsed = parseScheduleRowsFromTableTsv(tsv);
      for (const row of parsed) {
        const tag = row.tag.trim().toUpperCase();
        if (tag) expectedTags.add(tag);
      }
    }
  }

  const foundTags = new Set([...zones.keys()].map((t) => t.toUpperCase()));
  const missingTags = [...expectedTags].filter((t) => !foundTags.has(t));
  const orphanTags = [...foundTags].filter(
    (t) => expectedTags.size > 0 && !expectedTags.has(t)
  );

  const fallbackPageRects = new Map<number, ZoneRect>();
  for (const page of input.pages) {
    fallbackPageRects.set(page.pageNumber, fullPageRect(page));
  }

  return {
    zones,
    missingTags: missingTags.sort(),
    orphanTags: orphanTags.sort(),
    fallbackPageRects,
  };
}

/** Collect the PDF text items inside a zone rect for use as text evidence. */
export function extractZoneText(
  rect: ZoneRect,
  pageItems: PdfTextItem[]
): { rawText: string; tsv: string; evidenceSnippet: string } {
  const inside = pageItems
    .filter((item) => itemInsideRect(item, rect))
    .sort((a, b) => a.y - b.y || a.x - b.x);

  if (inside.length === 0) {
    return { rawText: "", tsv: "", evidenceSnippet: "" };
  }

  const yTolerance = 3;
  const rowsByY: PdfTextItem[][] = [];
  for (const item of inside) {
    const row = rowsByY.find(
      (existing) => Math.abs(existing[0]!.y - item.y) <= yTolerance
    );
    if (row) row.push(item);
    else rowsByY.push([item]);
  }

  const rowStrings: string[] = [];
  for (const row of rowsByY) {
    row.sort((a, b) => a.x - b.x);
    let line = "";
    for (let i = 0; i < row.length; i++) {
      const part = row[i]!;
      if (i > 0) {
        const gap = part.x - row[i - 1]!.x;
        line += gap > 18 ? "\t" : " ";
      }
      line += part.str.trim();
    }
    const t = line.trim();
    if (t) rowStrings.push(t);
  }

  const tsv = rowStrings.join("\n");
  const rawText = rowStrings.map((line) => line.replace(/\t/g, " ")).join(" ");
  const evidenceSnippet = rawText.slice(0, 260);

  return { rawText, tsv, evidenceSnippet };
}

export function validateZoneCoverage(
  coverage: ZoneCoverage
): { missing: string[]; orphans: string[]; total: number } {
  return {
    missing: coverage.missingTags,
    orphans: coverage.orphanTags,
    total: coverage.zones.size,
  };
}

/* ---------------------------------------------------------------------------
 * Per-page detection (visual)
 * ------------------------------------------------------------------------- */

function fullPageRect(page: PdfPageItems): ZoneRect {
  return {
    pageNumber: page.pageNumber,
    x: 0,
    y: 0,
    width: page.widthUserUnits,
    height: page.heightUserUnits,
  };
}

function itemInsideRect(item: PdfTextItem, rect: ZoneRect): boolean {
  return (
    item.x >= rect.x - PAD_USER_UNITS &&
    item.x <= rect.x + rect.width + PAD_USER_UNITS &&
    item.y >= rect.y - PAD_USER_UNITS &&
    item.y <= rect.y + rect.height + PAD_USER_UNITS
  );
}

function appendZone(zones: ZoneMap, tag: string, rect: ZoneRect): void {
  if (rect.width * rect.height < MIN_ZONE_AREA) return;
  const list = zones.get(tag) ?? [];
  list.push(rect);
  zones.set(tag, list);
}

/**
 * Visual detection per page:
 *   1. Find every TYPE tag item.
 *   2. Cluster them by y (rows) and by x (columns).
 *   3. If most tags share an x (column-aligned): each tag is one horizontal
 *      row — vertical_table.
 *   4. If most tags share a y (row-aligned): each tag is one vertical column —
 *      card grid.
 *   5. Otherwise (multiple clusters): treat each cluster separately.
 */
function collectZonesForPage(page: PdfPageItems, zones: ZoneMap): void {
  const tagItems = page.items
    .filter((item) => LUMINAIRE_TAG_EXACT.test(item.str.trim()))
    .map((item) => ({
      ...item,
      tag: item.str.trim().toUpperCase(),
    }));

  if (tagItems.length === 0) {
    collectCardGridFallback(page, zones);
    return;
  }

  // Per-tag, pick the leftmost (and topmost on ties) occurrence — schedules
  // often repeat the same tag in multiple places (e.g. footer references).
  const tagAnchors = pickTagAnchors(tagItems);

  if (tagAnchors.length === 1) {
    // Only one fixture on this page — give it the whole page.
    const t = tagAnchors[0]!;
    appendZone(zones, t.tag, fullPageRect(page));
    return;
  }

  const yClusters = clusterByCoord(tagAnchors, "y", 12);
  const xClusters = clusterByCoord(tagAnchors, "x", 12);

  // Vertical table: tags vertically stacked (most share an x cluster).
  const dominantXCluster = pickDominant(xClusters);
  const dominantYCluster = pickDominant(yClusters);

  if (
    dominantXCluster &&
    dominantXCluster.length >= Math.max(2, Math.ceil(tagAnchors.length * 0.6))
  ) {
    collectVerticalRowsZones(page, tagAnchors, zones);
    return;
  }

  if (
    dominantYCluster &&
    dominantYCluster.length >= Math.max(2, Math.ceil(tagAnchors.length * 0.6))
  ) {
    collectHorizontalColumnsZones(page, dominantYCluster, tagAnchors, zones);
    return;
  }

  // Fallback: one zone per tag, sized to next-tag distance both ways.
  collectVerticalRowsZones(page, tagAnchors, zones);
}

type TagAnchor = PdfTextItem & { tag: string };

function pickTagAnchors(items: TagAnchor[]): TagAnchor[] {
  const byTag = new Map<string, TagAnchor>();
  for (const item of items) {
    const existing = byTag.get(item.tag);
    if (!existing) {
      byTag.set(item.tag, item);
      continue;
    }
    // Prefer the topmost (smallest y in viewport space) then leftmost.
    if (item.y < existing.y - 4 || (Math.abs(item.y - existing.y) <= 4 && item.x < existing.x)) {
      byTag.set(item.tag, item);
    }
  }
  return [...byTag.values()];
}

function clusterByCoord(
  items: TagAnchor[],
  axis: "x" | "y",
  tolerance: number
): TagAnchor[][] {
  const sorted = [...items].sort((a, b) => a[axis] - b[axis]);
  const clusters: TagAnchor[][] = [];
  for (const item of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(last[0]![axis] - item[axis]) <= tolerance) {
      last.push(item);
    } else {
      clusters.push([item]);
    }
  }
  return clusters;
}

function pickDominant<T>(clusters: T[][]): T[] | null {
  if (clusters.length === 0) return null;
  let best = clusters[0]!;
  for (const c of clusters) {
    if (c.length > best.length) best = c;
  }
  return best;
}

/**
 * Each tag → one horizontal row. Zone spans the full page width and a y band
 * centered on the tag row (symmetric between adjacent tags — never y=0..first tag).
 */
function collectVerticalRowsZones(
  page: PdfPageItems,
  tagAnchors: TagAnchor[],
  zones: ZoneMap
): void {
  const ordered = [...tagAnchors].sort((a, b) => a.y - b.y || a.x - b.x);

  for (let i = 0; i < ordered.length; i++) {
    appendZone(zones, ordered[i]!.tag, verticalRowRectForPage(page, ordered, i));
  }
}

function pageContentBounds(page: PdfPageItems): { maxItemY: number; pageRight: number } {
  const maxItemY = Math.max(
    page.heightUserUnits,
    ...page.items.map((it) => it.y + (it.height ?? 0) + 10)
  );
  const pageRight = Math.max(
    page.widthUserUnits,
    ...page.items.map((it) => it.x + (it.width ?? 0) + 10)
  );
  return { maxItemY, pageRight };
}

function verticalRowRectForPage(
  page: PdfPageItems,
  ordered: TagAnchor[],
  index: number
): ZoneRect {
  const anchor = ordered[index]!;
  const { maxItemY, pageRight } = pageContentBounds(page);
  const prev = index > 0 ? ordered[index - 1]! : null;
  const next = index < ordered.length - 1 ? ordered[index + 1]! : null;

  let rowTopY: number;
  let rowBottomY: number;

  if (prev && next) {
    rowTopY = (prev.y + anchor.y) / 2;
    rowBottomY = (anchor.y + next.y) / 2;
  } else if (!prev && next) {
    rowBottomY = (anchor.y + next.y) / 2;
    rowTopY = Math.max(0, anchor.y - (rowBottomY - anchor.y));
  } else if (prev && !next) {
    rowTopY = (prev.y + anchor.y) / 2;
    rowBottomY = Math.min(maxItemY, anchor.y + (anchor.y - rowTopY));
  } else {
    rowTopY = Math.max(0, anchor.y - 24);
    rowBottomY = Math.min(maxItemY, anchor.y + 24);
  }

  return {
    pageNumber: page.pageNumber,
    x: 0,
    y: rowTopY,
    width: pageRight,
    height: Math.max(20, rowBottomY - rowTopY),
  };
}

/** Infer a single-row zone when visual detection missed a tag but table parse found it. */
export function inferRowZoneForTagOnPage(page: PdfPageItems, tag: string): ZoneRect | null {
  const normalized = tag.trim().toUpperCase();
  const allAnchors = pickTagAnchors(
    page.items
      .filter((item) => LUMINAIRE_TAG_EXACT.test(item.str.trim()))
      .map((item) => ({
        ...item,
        tag: item.str.trim().toUpperCase(),
      }))
  );
  if (allAnchors.length === 0) return null;

  const ordered = [...allAnchors].sort((a, b) => a.y - b.y || a.x - b.x);
  const index = ordered.findIndex((a) => a.tag === normalized);
  if (index < 0) return null;

  return verticalRowRectForPage(page, ordered, index);
}

/**
 * Each tag → one vertical column. Zone spans the column's x range and the
 * full page height (label rows live above and below the tag row).
 */
function collectHorizontalColumnsZones(
  page: PdfPageItems,
  rowTags: TagAnchor[],
  allTags: TagAnchor[],
  zones: ZoneMap
): void {
  const ordered = [...rowTags].sort((a, b) => a.x - b.x);

  const maxItemY = Math.max(
    page.heightUserUnits,
    ...page.items.map((it) => it.y + (it.height ?? 0) + 10)
  );
  const pageRight = Math.max(
    page.widthUserUnits,
    ...page.items.map((it) => it.x + (it.width ?? 0) + 10)
  );

  for (let i = 0; i < ordered.length; i++) {
    const anchor = ordered[i]!;
    const leftEdge = i === 0 ? 0 : (ordered[i - 1]!.x + anchor.x) / 2;
    const rightEdge =
      i === ordered.length - 1 ? pageRight : (anchor.x + ordered[i + 1]!.x) / 2;
    appendZone(zones, anchor.tag, {
      pageNumber: page.pageNumber,
      x: leftEdge,
      y: 0,
      width: Math.max(20, rightEdge - leftEdge),
      height: maxItemY,
    });
  }

  // Tags not in the dominant row cluster (orphan variants like L4A/L4B on BPR
  // cards) get a full-block zone since their data lives in the merged rows.
  const rowTagSet = new Set(rowTags.map((t) => t.tag));
  for (const tag of allTags) {
    if (rowTagSet.has(tag.tag)) continue;
    appendZone(zones, tag.tag, {
      pageNumber: page.pageNumber,
      x: 0,
      y: 0,
      width: pageRight,
      height: maxItemY,
    });
  }
}

/** Card-grid fallback when no exact-match TYPE tags found — use leading-tag matches. */
function collectCardGridFallback(page: PdfPageItems, zones: ZoneMap): void {
  const tagAnchors: TagAnchor[] = [];
  for (const item of page.items) {
    const m = LUMINAIRE_TAG_LEADING.exec(item.str.trim());
    if (!m) continue;
    tagAnchors.push({ ...item, tag: m[1]!.toUpperCase() });
  }
  if (tagAnchors.length === 0) return;
  collectVerticalRowsZones(page, pickTagAnchors(tagAnchors), zones);
}

/* ---------------------------------------------------------------------------
 * Tag utilities + multi-page helpers
 * ------------------------------------------------------------------------- */

export function tagSortKey(tag: string): { num: number; suffix: string } {
  const parts = parseLuminaireTagParts(tag);
  return parts ?? { num: Number.MAX_SAFE_INTEGER, suffix: tag };
}

export function joinMultiPageZoneText(
  rects: ZoneRect[],
  itemsByPage: Map<number, PdfTextItem[]>
): { rawText: string; tsv: string; evidenceSnippet: string } {
  if (rects.length === 0) return { rawText: "", tsv: "", evidenceSnippet: "" };
  const sortedRects = [...rects].sort((a, b) => a.pageNumber - b.pageNumber);

  const parts = sortedRects.map((rect) => {
    const items = itemsByPage.get(rect.pageNumber) ?? [];
    return extractZoneText(rect, items);
  });

  return {
    rawText: parts.map((p) => p.rawText).join("\n").trim(),
    tsv: parts.map((p) => p.tsv).join("\n").trim(),
    evidenceSnippet: parts.find((p) => p.evidenceSnippet)?.evidenceSnippet ?? "",
  };
}
