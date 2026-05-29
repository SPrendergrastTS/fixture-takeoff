import { getDocument, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import { ensurePdfJsWorkerSrc } from "@/lib/services/fixtureSchedulePdf.service";
import type { NormalizedHighlight } from "@/lib/services/fixture-intake/types";

export type { NormalizedHighlight };

const LUMINAIRE_TAG = /^L\d{1,2}[A-Z]{0,2}$/i;
const Y_TOLERANCE = 4;
const X_COLUMN_TOLERANCE = 36;
const DEFAULT_CARD_HEIGHT_PDF = 210;
const REF_ROW_Y_TOLERANCE = 8;

type TextFragment = { str: string; x: number; y: number; width: number };

type TextLine = {
  fragments: TextFragment[];
  text: string;
  y: number;
};

type TagAnchor = {
  tag: string;
  x: number;
  y: number;
  width: number;
};

type HighlightLayout = "fixture_columns" | "vertical_table";

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function groupTextLines(
  items: Array<{ str?: string; transform?: number[]; width?: number }>
): TextLine[] {
  const fragments: TextFragment[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || !("str" in item)) continue;
    const str = (item as { str: string }).str?.trim();
    if (!str) continue;
    const transform = (item as { transform?: number[] }).transform;
    if (!transform || transform.length < 6) continue;
    const width =
      typeof (item as { width?: number }).width === "number"
        ? Math.max(0, (item as { width: number }).width)
        : str.length * 5.5;
    fragments.push({
      str,
      x: transform[4]!,
      y: transform[5]!,
      width,
    });
  }

  if (fragments.length === 0) return [];

  const sorted = [...fragments].sort((a, b) => b.y - a.y || a.x - b.x);
  const grouped: TextFragment[][] = [];
  for (const fragment of sorted) {
    const line = grouped.find((row) => Math.abs(row[0]!.y - fragment.y) <= Y_TOLERANCE);
    if (line) line.push(fragment);
    else grouped.push([fragment]);
  }

  return grouped.map((lineFragments) => {
    lineFragments.sort((a, b) => a.x - b.x);
    let text = "";
    for (let i = 0; i < lineFragments.length; i++) {
      const part = lineFragments[i]!;
      if (i > 0) {
        const gap = part.x - lineFragments[i - 1]!.x;
        text += gap > 18 ? "\t" : " ";
      }
      text += part.str;
    }
    const y = lineFragments.reduce((sum, part) => sum + part.y, 0) / lineFragments.length;
    return { fragments: lineFragments, text: text.trim(), y };
  });
}

function collectExactTagAnchors(
  items: Array<{ str?: string; transform?: number[]; width?: number }>
): TagAnchor[] {
  const anchors: TagAnchor[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const raw = item.str?.trim();
    if (!raw || !LUMINAIRE_TAG.test(raw)) continue;
    const tag = raw.toUpperCase();
    const transform = item.transform;
    if (!transform || transform.length < 6) continue;

    const x = transform[4]!;
    const y = transform[5]!;
    const width =
      typeof item.width === "number" ? Math.max(0, item.width) : raw.length * 5.5;
    const key = `${tag}:${Math.round(x / 4)}:${Math.round(y / 4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    anchors.push({ tag, x, y, width });
  }

  return anchors;
}

function detectHighlightLayout(anchors: TagAnchor[]): HighlightLayout {
  if (anchors.length < 2) return "vertical_table";

  const xs = anchors.map((anchor) => anchor.x);
  const ys = anchors.map((anchor) => anchor.y);
  const xSpread = Math.max(...xs) - Math.min(...xs);
  const ySpread = Math.max(...ys) - Math.min(...ys);

  if (xSpread > 160 && ySpread < 80) return "fixture_columns";
  return "vertical_table";
}

function peersOnSameRow(anchor: TagAnchor, anchors: TagAnchor[]): TagAnchor[] {
  return anchors.filter(
    (peer) => peer.tag !== anchor.tag && Math.abs(peer.y - anchor.y) <= REF_ROW_Y_TOLERANCE
  );
}

function isRefRowAnchor(anchor: TagAnchor, anchors: TagAnchor[]): boolean {
  const rowPeers = peersOnSameRow(anchor, anchors);
  if (rowPeers.length < 1) return false;
  const xSpread = Math.max(anchor.x, ...rowPeers.map((peer) => peer.x)) -
    Math.min(anchor.x, ...rowPeers.map((peer) => peer.x));
  return xSpread >= 80;
}

function inferColumnHalfWidth(anchors: TagAnchor[]): number {
  const xs = [...anchors].map((anchor) => anchor.x).sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i]! - xs[i - 1]!;
    if (gap > 50) gaps.push(gap);
  }
  if (gaps.length === 0) return 72;
  return Math.max(58, Math.min(100, Math.min(...gaps) * 0.45));
}

function pickAnchorForTag(anchors: TagAnchor[], tag: string): TagAnchor | null {
  const normalized = tag.trim().toUpperCase();
  const matches = anchors.filter((anchor) => anchor.tag === normalized);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0]!;

  const layout = detectHighlightLayout(anchors);
  if (layout === "fixture_columns") {
    const refRowMatches = matches.filter((anchor) => isRefRowAnchor(anchor, anchors));
    if (refRowMatches.length > 0) {
      return refRowMatches.sort((a, b) => a.x - b.x)[0]!;
    }
  }

  const columnGroups = new Map<number, TagAnchor[]>();
  for (const anchor of anchors) {
    const bucket = Math.round(anchor.x / 40);
    const group = columnGroups.get(bucket) ?? [];
    group.push(anchor);
    columnGroups.set(bucket, group);
  }

  let bestGroupSize = 0;
  for (const match of matches) {
    const bucket = Math.round(match.x / 40);
    const size = columnGroups.get(bucket)?.length ?? 0;
    if (size > bestGroupSize) {
      bestGroupSize = size;
    }
  }

  const clustered = matches.filter(
    (match) => (columnGroups.get(Math.round(match.x / 40))?.length ?? 0) === bestGroupSize
  );
  return clustered.sort((a, b) => b.y - a.y)[0] ?? matches[0]!;
}

function fragmentsInRowBand(
  lines: TextLine[],
  pdfBottom: number,
  pdfTop: number
): TextFragment[] {
  const fragments: TextFragment[] = [];
  for (const line of lines) {
    if (line.y < pdfBottom - Y_TOLERANCE || line.y > pdfTop + Y_TOLERANCE) continue;
    fragments.push(...line.fragments);
  }
  return fragments;
}

function allFragments(lines: TextLine[]): TextFragment[] {
  return lines.flatMap((line) => line.fragments);
}

function fragmentsInColumnBand(
  fragments: TextFragment[],
  pdfLeft: number,
  pdfRight: number
): TextFragment[] {
  return fragments.filter(
    (fragment) =>
      fragment.x + fragment.width >= pdfLeft - 4 && fragment.x <= pdfRight + 4
  );
}

function refRowTagAnchors(anchor: TagAnchor, anchors: TagAnchor[]): TagAnchor[] {
  return anchors
    .filter((peer) => Math.abs(peer.y - anchor.y) <= REF_ROW_Y_TOLERANCE)
    .sort((a, b) => a.x - b.x);
}

function columnXBoundsForRefRowTag(
  anchor: TagAnchor,
  refRow: TagAnchor[]
): { pdfLeft: number; pdfRight: number } {
  const sorted = refRow.length > 0 ? refRow : [anchor];
  const idx = sorted.findIndex(
    (peer) => peer.tag === anchor.tag && Math.abs(peer.y - anchor.y) <= REF_ROW_Y_TOLERANCE
  );
  const activeIdx = idx >= 0 ? idx : sorted.findIndex((peer) => peer.tag === anchor.tag);

  let pdfLeft = anchor.x - inferColumnHalfWidth(sorted);
  let pdfRight = anchor.x + inferColumnHalfWidth(sorted) + anchor.width;

  if (activeIdx > 0) {
    pdfLeft = (sorted[activeIdx - 1]!.x + anchor.x) / 2;
  }
  if (activeIdx >= 0 && activeIdx < sorted.length - 1) {
    pdfRight = (anchor.x + sorted[activeIdx + 1]!.x) / 2;
  }

  return { pdfLeft, pdfRight };
}

function pdfBoundsFromFragments(
  fragments: TextFragment[]
): { pdfLeft: number; pdfRight: number; pdfBottom: number; pdfTop: number } | null {
  if (fragments.length === 0) return null;

  let pdfLeft = Infinity;
  let pdfRight = -Infinity;
  let pdfBottom = Infinity;
  let pdfTop = -Infinity;

  for (const fragment of fragments) {
    pdfLeft = Math.min(pdfLeft, fragment.x);
    pdfRight = Math.max(pdfRight, fragment.x + fragment.width);
    pdfBottom = Math.min(pdfBottom, fragment.y);
    pdfTop = Math.max(pdfTop, fragment.y);
  }

  return { pdfLeft, pdfRight, pdfBottom, pdfTop };
}

function highlightFromPdfRect(
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  pdfLeft: number,
  pdfRight: number,
  pdfBottom: number,
  pdfTop: number,
  padding = 4
): NormalizedHighlight {
  const corners: Array<[number, number]> = [
    [pdfLeft, pdfTop],
    [pdfRight, pdfTop],
    [pdfLeft, pdfBottom],
    [pdfRight, pdfBottom],
  ];

  let minVx = Infinity;
  let maxVx = -Infinity;
  let minVy = Infinity;
  let maxVy = -Infinity;

  for (const [px, py] of corners) {
    const [vx, vy] = viewport.convertToViewportPoint(px, py);
    minVx = Math.min(minVx, vx);
    maxVx = Math.max(maxVx, vx);
    minVy = Math.min(minVy, vy);
    maxVy = Math.max(maxVy, vy);
  }

  minVx -= padding;
  maxVx += padding;
  minVy -= padding;
  maxVy += padding;

  const left = Math.min(minVx, maxVx);
  const top = Math.min(minVy, maxVy);
  const width = Math.abs(maxVx - minVx);
  const height = Math.abs(maxVy - minVy);

  return {
    x: clamp01(left / viewport.width),
    y: clamp01(top / viewport.height),
    width: clamp01(width / viewport.width),
    height: clamp01(height / viewport.height),
  };
}

function highlightFromFragmentBounds(
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  fragments: TextFragment[],
  padding = 4
): NormalizedHighlight | null {
  const bounds = pdfBoundsFromFragments(fragments);
  if (!bounds) return null;

  return highlightFromPdfRect(
    viewport,
    bounds.pdfLeft,
    bounds.pdfRight,
    bounds.pdfBottom,
    bounds.pdfTop,
    padding
  );
}

function normalizeMatchText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function evidenceNeedles(values: Iterable<string>, tag: string): string[] {
  const needles = new Set<string>();
  const normalizedTag = normalizeMatchText(tag);
  if (normalizedTag) needles.add(normalizedTag);

  for (const raw of values) {
    const normalized = normalizeMatchText(raw);
    if (normalized.length < 2) continue;
    needles.add(normalized);
    for (const part of normalized.split(/[,;/|]/)) {
      const piece = part.trim();
      if (piece.length >= 3) needles.add(piece);
    }
  }

  return [...needles].sort((a, b) => b.length - a.length);
}

function fragmentsMatchingNeedles(
  fragments: TextFragment[],
  needles: string[]
): TextFragment[] {
  if (needles.length === 0) return [];

  const matched: TextFragment[] = [];
  const seen = new Set<TextFragment>();

  for (const fragment of fragments) {
    const hay = normalizeMatchText(fragment.str);
    if (!hay) continue;
    if (
      needles.some((needle) => {
        if (needle.length < 2) return hay === needle;
        if (hay.includes(needle)) return true;
        return needle.length >= 4 && hay.length >= 4 && needle.includes(hay);
      })
    ) {
      if (!seen.has(fragment)) {
        seen.add(fragment);
        matched.push(fragment);
      }
    }
  }

  return matched;
}

function inferMirrorTagColumnX(anchors: TagAnchor[], anchor: TagAnchor): number | null {
  const bucketSize = 80;
  const counts = new Map<number, number>();

  for (const item of anchors) {
    const bucket = Math.round(item.x / bucketSize);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }

  const primaryBucket = Math.round(anchor.x / bucketSize);
  const primaryCount = counts.get(primaryBucket) ?? 0;
  if (primaryCount < 4) return null;

  let mirrorX: number | null = null;
  let mirrorCount = 0;

  for (const item of anchors) {
    const bucket = Math.round(item.x / bucketSize);
    if (bucket === primaryBucket) continue;
    if (item.x <= anchor.x + 120) continue;

    const count = counts.get(bucket) ?? 0;
    if (count >= primaryCount * 0.6 && count > mirrorCount) {
      mirrorCount = count;
      mirrorX = mirrorX === null ? item.x : Math.min(mirrorX, item.x);
    }
  }

  return mirrorX;
}

function clipVerticalTableRowFragments(
  fragments: TextFragment[],
  anchor: TagAnchor,
  anchors: TagAnchor[]
): TextFragment[] {
  if (fragments.length === 0) return fragments;

  const mirrorX = inferMirrorTagColumnX(anchors, anchor);
  let clipped = fragments;

  if (mirrorX !== null) {
    // Exclude the duplicate tag column on mirrored schedules, not COMMENTS to its left.
    clipped = clipped.filter((fragment) => fragment.x < mirrorX - 16);
  }

  clipped = clipped.filter((fragment) => {
    const str = fragment.str.trim();
    if (!LUMINAIRE_TAG.test(str)) return true;
    return Math.abs(fragment.x - anchor.x) <= X_COLUMN_TOLERANCE;
  });

  return clipped;
}

function verticalRowRegionForTag(
  anchor: TagAnchor,
  anchors: TagAnchor[],
  lines: TextLine[]
): { fragments: TextFragment[]; pdfTop: number; pdfBottom: number } {
  const columnTags = anchors
    .filter((peer) => Math.abs(peer.x - anchor.x) <= X_COLUMN_TOLERANCE)
    .sort((a, b) => b.y - a.y);
  const idx = columnTags.findIndex(
    (peer) =>
      peer.tag === anchor.tag && Math.abs(peer.y - anchor.y) <= REF_ROW_Y_TOLERANCE
  );
  const activeIdx = idx >= 0 ? idx : columnTags.findIndex((peer) => peer.tag === anchor.tag);
  const { pdfTop, pdfBottom } = rowBandBoundsForVerticalTagColumn(
    anchor,
    columnTags,
    activeIdx
  );
  const rowFragments = fragmentsInRowBand(lines, pdfBottom, pdfTop);
  return {
    fragments: clipVerticalTableRowFragments(rowFragments, anchor, anchors),
    pdfTop,
    pdfBottom,
  };
}

function regionFragmentsForTag(
  anchor: TagAnchor,
  anchors: TagAnchor[],
  lines: TextLine[],
  layout: HighlightLayout
): TextFragment[] {
  if (layout === "fixture_columns" && isRefRowAnchor(anchor, anchors)) {
    const refRow = refRowTagAnchors(anchor, anchors);
    const { pdfLeft, pdfRight } = columnXBoundsForRefRowTag(anchor, refRow);
    return fragmentsInColumnBand(allFragments(lines), pdfLeft, pdfRight);
  }

  return verticalRowRegionForTag(anchor, anchors, lines).fragments;
}

function expandToLinePeers(
  seeds: TextFragment[],
  regionFragments: TextFragment[]
): TextFragment[] {
  if (seeds.length === 0) return regionFragments;

  const selected = new Map<string, TextFragment>();
  for (const seed of seeds) {
    selected.set(`${seed.x}:${seed.y}:${seed.str}`, seed);
  }

  const seedsByLine = new Map<number, TextFragment[]>();
  for (const seed of seeds) {
    const lineKey = Math.round(seed.y / Y_TOLERANCE);
    const line = seedsByLine.get(lineKey) ?? [];
    line.push(seed);
    seedsByLine.set(lineKey, line);
  }

  for (const [lineKey, lineSeeds] of seedsByLine) {
    const minX = Math.min(...lineSeeds.map((fragment) => fragment.x)) - 8;
    const maxX = Math.max(...lineSeeds.map((fragment) => fragment.x + fragment.width)) + 8;
    for (const fragment of regionFragments) {
      if (Math.round(fragment.y / Y_TOLERANCE) !== lineKey) continue;
      if (fragment.x + fragment.width >= minX && fragment.x <= maxX) {
        selected.set(`${fragment.x}:${fragment.y}:${fragment.str}`, fragment);
      }
    }
  }

  return selected.size > 0 ? [...selected.values()] : seeds;
}

function selectHighlightFragments(
  regionFragments: TextFragment[],
  needles: string[],
  tag: string,
  evidenceValues: string[],
  layout: HighlightLayout
): TextFragment[] {
  const hasExternalEvidence = evidenceValues.some((value) => {
    const normalized = normalizeMatchText(value);
    return normalized.length >= 3 && normalized !== normalizeMatchText(tag);
  });

  if (!hasExternalEvidence || regionFragments.length === 0) {
    return regionFragments;
  }

  const matched = fragmentsMatchingNeedles(regionFragments, needles);
  const fieldMatches = matched.filter(
    (fragment) => normalizeMatchText(fragment.str) !== normalizeMatchText(tag)
  );

  if (fieldMatches.length === 0) {
    return regionFragments;
  }

  if (layout === "vertical_table") {
    return regionFragments;
  }

  if (layout === "fixture_columns") {
    return fieldMatches;
  }

  const tagFragment = regionFragments.find(
    (fragment) => normalizeMatchText(fragment.str) === normalizeMatchText(tag)
  );
  const seeds = tagFragment ? [...fieldMatches, tagFragment] : fieldMatches;
  return expandToLinePeers(seeds, regionFragments);
}

function clipFixtureColumnFragmentsToCard(
  fragments: TextFragment[],
  anchor: TagAnchor
): TextFragment[] {
  if (fragments.length === 0) return fragments;

  const columnBody = fragments.filter((fragment) => Math.abs(fragment.y - anchor.y) > 6);
  if (columnBody.length === 0) {
    return fragments.filter((fragment) => Math.abs(fragment.y - anchor.y) <= 12);
  }

  const minY = Math.min(...columnBody.map((fragment) => fragment.y));
  const maxY = Math.max(...columnBody.map((fragment) => fragment.y));
  const pad = 6;
  const pdfTop = Math.max(maxY, anchor.y) + pad;
  const pdfBottom = Math.min(minY, anchor.y) - pad;

  return fragments.filter(
    (fragment) => fragment.y <= pdfTop && fragment.y >= pdfBottom
  );
}

function highlightFromRegionFragments(
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  regionFragments: TextFragment[],
  needles: string[],
  tag: string,
  evidenceValues: string[],
  layout: HighlightLayout,
  rowBand?: { pdfTop: number; pdfBottom: number }
): NormalizedHighlight | null {
  if (regionFragments.length === 0) return null;

  const targetFragments = selectHighlightFragments(
    regionFragments,
    needles,
    tag,
    evidenceValues,
    layout
  );
  if (targetFragments.length === 0) return null;

  const targetBounds = pdfBoundsFromFragments(targetFragments);
  if (!targetBounds) return null;

  if (rowBand) {
    const regionBounds = pdfBoundsFromFragments(regionFragments);
    if (!regionBounds) return null;

    return highlightFromPdfRect(
      viewport,
      regionBounds.pdfLeft,
      regionBounds.pdfRight,
      rowBand.pdfBottom,
      rowBand.pdfTop,
      3
    );
  }

  return highlightFromFragmentBounds(viewport, targetFragments, 3);
}

function rowBandBoundsForVerticalTagColumn(
  anchor: TagAnchor,
  columnTags: TagAnchor[],
  activeIdx: number
): { pdfTop: number; pdfBottom: number } {
  const rowStep =
    activeIdx > 0 && activeIdx < columnTags.length
      ? anchor.y - columnTags[activeIdx - 1]!.y
      : activeIdx >= 0 && activeIdx < columnTags.length - 1
        ? anchor.y - columnTags[activeIdx + 1]!.y
        : 12;

  let pdfTop = anchor.y + rowStep * 0.55;
  let pdfBottom = anchor.y - rowStep * 0.55;

  if (activeIdx > 0) {
    pdfTop = (columnTags[activeIdx - 1]!.y + anchor.y) / 2;
  }
  if (activeIdx >= 0 && activeIdx < columnTags.length - 1) {
    pdfBottom = (anchor.y + columnTags[activeIdx + 1]!.y) / 2;
  }

  if (pdfBottom >= pdfTop) {
    pdfBottom = anchor.y - rowStep * 0.55;
    pdfTop = anchor.y + rowStep * 0.55;
  }

  return { pdfTop, pdfBottom };
}


function highlightFixtureColumn(
  anchor: TagAnchor,
  anchors: TagAnchor[],
  lines: TextLine[],
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  needles: string[],
  tag: string,
  evidenceValues: string[]
): NormalizedHighlight {
  const refRow = refRowTagAnchors(anchor, anchors);
  const { pdfLeft, pdfRight } = columnXBoundsForRefRowTag(anchor, refRow);
  const columnFragments = clipFixtureColumnFragmentsToCard(
    fragmentsInColumnBand(allFragments(lines), pdfLeft, pdfRight),
    anchor
  );
  const targetFragments = selectHighlightFragments(
    columnFragments,
    needles,
    tag,
    evidenceValues,
    "fixture_columns"
  );
  const bounds = pdfBoundsFromFragments(targetFragments);

  if (bounds) {
    return highlightFromPdfRect(
      viewport,
      Math.max(pdfLeft, bounds.pdfLeft),
      Math.min(pdfRight, bounds.pdfRight),
      bounds.pdfBottom,
      bounds.pdfTop,
      3
    );
  }

  const pdfTop = anchor.y + 12;
  const pdfBottom = anchor.y - DEFAULT_CARD_HEIGHT_PDF;
  return highlightFromPdfRect(viewport, pdfLeft, pdfRight, pdfBottom, pdfTop, 3);
}

function highlightVerticalTableRow(
  anchor: TagAnchor,
  anchors: TagAnchor[],
  lines: TextLine[],
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  needles: string[],
  tag: string,
  evidenceValues: string[]
): NormalizedHighlight {
  const { fragments, pdfTop, pdfBottom } = verticalRowRegionForTag(anchor, anchors, lines);
  return highlightFromRegionFragments(
    viewport,
    fragments,
    needles,
    tag,
    evidenceValues,
    "vertical_table",
    { pdfTop, pdfBottom }
  )!;
}

function highlightFieldInFixtureColumn(
  anchor: TagAnchor,
  anchors: TagAnchor[],
  lines: TextLine[],
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  tag: string,
  needles: string[]
): NormalizedHighlight | null {
  const refRow = refRowTagAnchors(anchor, anchors);
  const { pdfLeft, pdfRight } = columnXBoundsForRefRowTag(anchor, refRow);
  const columnFragments = clipFixtureColumnFragmentsToCard(
    fragmentsInColumnBand(allFragments(lines), pdfLeft, pdfRight),
    anchor
  );
  const matched = matchFieldFragments(columnFragments, needles, tag);
  if (matched.length === 0) return null;
  return highlightFromFragmentBounds(viewport, matched, 2);
}

function highlightFieldInVerticalRow(
  anchor: TagAnchor,
  anchors: TagAnchor[],
  lines: TextLine[],
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  tag: string,
  needles: string[]
): NormalizedHighlight | null {
  const { fragments } = verticalRowRegionForTag(anchor, anchors, lines);
  const matched = matchFieldFragments(fragments, needles, tag);
  if (matched.length === 0) return null;
  const expanded = expandToLinePeers(matched, fragments);
  return highlightFromFragmentBounds(viewport, expanded, 2);
}

function matchFieldFragments(
  fragments: TextFragment[],
  needles: string[],
  tag: string
): TextFragment[] {
  const normalizedTag = normalizeMatchText(tag);
  let matched = fragmentsMatchingNeedles(fragments, needles).filter(
    (fragment) => normalizeMatchText(fragment.str) !== normalizedTag
  );
  if (matched.length === 0 && needles.length > 0) {
    matched = matchValueWordFragments(fragments, needles[0]!, tag);
  }
  return matched;
}

function matchValueWordFragments(
  fragments: TextFragment[],
  normalizedValue: string,
  tag: string
): TextFragment[] {
  const normalizedTag = normalizeMatchText(tag);
  const words = normalizedValue
    .split(/[^a-z0-9]+/i)
    .map((word) => word.trim())
    .filter((word) => word.length >= 4)
    .sort((a, b) => b.length - a.length);

  for (const word of words.slice(0, 6)) {
    const hits = fragments.filter((fragment) =>
      normalizeMatchText(fragment.str).includes(word)
    );
    if (hits.length > 0) {
      return hits.filter((fragment) => normalizeMatchText(fragment.str) !== normalizedTag);
    }
  }

  return [];
}

export function computeEvidenceHighlightFromTextItems(
  items: Array<{ str?: string; transform?: number[]; width?: number }>,
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  tag: string,
  evidenceValue: string,
  field = ""
): NormalizedHighlight | null {
  const trimmed = evidenceValue.trim();
  if (!trimmed || trimmed.length < 2) return null;

  const anchors = collectExactTagAnchors(items);
  const anchor = pickAnchorForTag(anchors, tag);
  if (!anchor) return null;

  if (field === "tag" || normalizeMatchText(trimmed) === normalizeMatchText(tag)) {
    return highlightFromPdfRect(
      viewport,
      anchor.x - 3,
      anchor.x + anchor.width + 3,
      anchor.y - 8,
      anchor.y + 8,
      2
    );
  }

  const lines = groupTextLines(items);
  const layout = detectHighlightLayout(anchors);
  const needles = evidenceNeedles([trimmed], tag);

  if (layout === "fixture_columns" && isRefRowAnchor(anchor, anchors)) {
    return highlightFieldInFixtureColumn(anchor, anchors, lines, viewport, tag, needles);
  }

  return highlightFieldInVerticalRow(anchor, anchors, lines, viewport, tag, needles);
}

export function computeTagHighlightFromTextItems(
  items: Array<{ str?: string; transform?: number[]; width?: number }>,
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
  tag: string,
  evidenceValues: string[] = []
): NormalizedHighlight | null {
  const anchors = collectExactTagAnchors(items);
  const anchor = pickAnchorForTag(anchors, tag);
  if (!anchor) return null;

  const lines = groupTextLines(items);
  const layout = detectHighlightLayout(anchors);
  const needles = evidenceNeedles(evidenceValues, tag);

  if (layout === "fixture_columns" && isRefRowAnchor(anchor, anchors)) {
    return highlightFixtureColumn(
      anchor,
      anchors,
      lines,
      viewport,
      needles,
      tag,
      evidenceValues
    );
  }

  return highlightVerticalTableRow(
    anchor,
    anchors,
    lines,
    viewport,
    needles,
    tag,
    evidenceValues
  );
}

function evidenceHighlightCacheKey(lookup: {
  pageNumber: number;
  tag: string;
  field: string;
  value: string;
}): string {
  return `${lookup.pageNumber}:${lookup.tag.trim().toUpperCase()}:${lookup.field}:${normalizeMatchText(lookup.value)}`;
}

export { evidenceHighlightCacheKey as evidenceHighlightLookupKey };

/** Open each PDF once and compute field-level highlights for extracted evidence values. */
export async function buildEvidenceHighlightCache(
  bytes: Uint8Array,
  lookups: Array<{ pageNumber: number; tag: string; field: string; value: string }>
): Promise<Map<string, NormalizedHighlight | null>> {
  const cache = new Map<string, NormalizedHighlight | null>();
  if (lookups.length === 0) return cache;

  ensurePdfJsWorkerSrc();
  const doc = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  type PageTextCache = {
    viewport: ReturnType<PDFPageProxy["getViewport"]>;
    items: Array<{ str?: string; transform?: number[]; width?: number }>;
  };
  const pageTextCache = new Map<number, PageTextCache>();

  try {
    for (const lookup of lookups) {
      const key = evidenceHighlightCacheKey(lookup);
      if (cache.has(key)) continue;

      const safePage = Math.min(Math.max(1, lookup.pageNumber), doc.numPages);
      let pageData = pageTextCache.get(safePage);
      if (!pageData) {
        const page = await doc.getPage(safePage);
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        pageData = {
          viewport,
          items: textContent.items as Array<{ str?: string; transform?: number[]; width?: number }>,
        };
        pageTextCache.set(safePage, pageData);
        page.cleanup();
      }

      cache.set(
        key,
        computeEvidenceHighlightFromTextItems(
          pageData.items,
          pageData.viewport,
          lookup.tag,
          lookup.value,
          lookup.field
        )
      );
    }
  } finally {
    await doc.destroy();
  }

  return cache;
}

export function lookupCacheKey(lookup: {
  pageNumber: number;
  tag: string;
  evidenceValues?: string[];
}): string {
  const tag = lookup.tag.trim().toUpperCase();
  const evidence = (lookup.evidenceValues ?? [])
    .map((value) => normalizeMatchText(value))
    .filter((value) => value.length >= 2)
    .sort()
    .join("|");
  return evidence ? `${lookup.pageNumber}:${tag}:${evidence}` : `${lookup.pageNumber}:${tag}`;
}

export async function computeTagHighlightOnPage(
  bytes: Uint8Array,
  pageNumber: number,
  tag: string,
  evidenceValues: string[] = []
): Promise<NormalizedHighlight | null> {
  const lookup = { pageNumber, tag, evidenceValues };
  const cache = await buildTagHighlightCache(bytes, [lookup]);
  return cache.get(lookupCacheKey(lookup)) ?? null;
}

/** Open each PDF once and compute row highlights for many tag/page pairs. */
export async function buildTagHighlightCache(
  bytes: Uint8Array,
  lookups: Array<{ pageNumber: number; tag: string; evidenceValues?: string[] }>
): Promise<Map<string, NormalizedHighlight | null>> {
  const cache = new Map<string, NormalizedHighlight | null>();
  if (lookups.length === 0) return cache;

  ensurePdfJsWorkerSrc();
  const doc = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  type PageTextCache = {
    viewport: ReturnType<PDFPageProxy["getViewport"]>;
    items: Array<{ str?: string; transform?: number[]; width?: number }>;
  };
  const pageTextCache = new Map<number, PageTextCache>();

  try {
    for (const lookup of lookups) {
      const tagKey = lookupCacheKey(lookup);
      if (cache.has(tagKey)) continue;

      const safePage = Math.min(Math.max(1, lookup.pageNumber), doc.numPages);
      let pageData = pageTextCache.get(safePage);
      if (!pageData) {
        const page = await doc.getPage(safePage);
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        pageData = {
          viewport,
          items: textContent.items as Array<{ str?: string; transform?: number[]; width?: number }>,
        };
        pageTextCache.set(safePage, pageData);
        page.cleanup();
      }

      cache.set(
        tagKey,
        computeTagHighlightFromTextItems(
          pageData.items,
          pageData.viewport,
          lookup.tag,
          lookup.evidenceValues ?? []
        )
      );
    }
  } finally {
    await doc.destroy();
  }

  return cache;
}
