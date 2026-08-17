import path from "node:path";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { getDocument, GlobalWorkerOptions, Util, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

import {
  absolutePathForStoredFile,
  saveUploadedFile,
} from "@/lib/services/stored-file.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

let pdfWorkerConfigured = false;

async function createCanvas(width: number, height: number) {
  const { createCanvas: create } = await import("@napi-rs/canvas");
  return create(width, height);
}

async function rgbaFromPngBuffer(
  buf: Buffer
): Promise<{ data: Uint8ClampedArray; w: number; h: number } | null> {
  try {
    const { loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(buf);
    const w = img.width;
    const h = img.height;
    if (w < 20 || h < 20) return null;
    const canvas = await createCanvas(w, h);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return { data: ctx.getImageData(0, 0, w, h).data, w, h };
  } catch {
    return null;
  }
}

/** Wide description text bands on card-layout schedules (not fixture photos). */
function looksLikeScheduleTextBlock(
  data: Uint8ClampedArray,
  w: number,
  h: number
): boolean {
  if (w < 100 || h < 36) return false;
  const ratio = w / h;
  if (ratio < 1.35) return false;

  const step = Math.max(4, Math.floor((w * h) / 2200));
  let ink = 0;
  let chroma = 0;
  let samples = 0;
  for (let i = 0; i < data.length; i += step * 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 150) ink++;
    if (max - min > 22) chroma++;
    samples++;
  }
  if (samples === 0) return false;
  const inkRatio = ink / samples;
  const chromaRatio = chroma / samples;
  return inkRatio >= 0.06 && inkRatio <= 0.38 && chromaRatio < 0.07;
}

function looksLikePhotometricPlot(
  data: Uint8ClampedArray,
  w: number,
  h: number
): boolean {
  if (w < 80 || h < 80) return false;

  const step = Math.max(4, Math.floor((w * h) / 5000));
  let light = 0;
  let redStroke = 0;
  let blueStroke = 0;
  let grayGrid = 0;
  let samples = 0;

  for (let i = 0; i < data.length; i += step * 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (min > 220) light++;
    if (r > 150 && r - g > 55 && r - b > 45) redStroke++;
    if (b > 145 && b - r > 45 && b - g > 20) blueStroke++;
    if (max > 145 && max < 230 && max - min < 26) grayGrid++;
    samples++;
  }

  if (samples === 0) return false;
  const lightRatio = light / samples;
  const redRatio = redStroke / samples;
  const blueRatio = blueStroke / samples;
  const grayRatio = grayGrid / samples;

  return (
    lightRatio > 0.66 &&
    redRatio > 0.0015 &&
    blueRatio > 0.0015 &&
    grayRatio > 0.04
  );
}

/** True when a saved PNG is suitable for the product-image gallery (photo, not text/symbol). */
async function isScheduleProductGalleryImage(buf: Buffer): Promise<boolean> {
  const decoded = await rgbaFromPngBuffer(buf);
  if (!decoded) return false;
  const { data, w, h } = decoded;
  if (looksLikeScheduleTextBlock(data, w, h)) return false;
  if (looksLikePhotometricPlot(data, w, h)) return false;
  if (looksLikeApplicationScenePhoto(data, w, h)) return false;
  if (looksLikeFixturePhoto(data, w, h)) return true;
  if (looksLikeEmbeddedScheduleImage(data, w, h)) return true;
  return false;
}

/** Product-image search should only use real fixture photos/renders, never charts or line details. */
export async function isLikelyFixtureProductReferenceImage(buf: Buffer): Promise<boolean> {
  const decoded = await rgbaFromPngBuffer(buf);
  if (!decoded) return false;
  const { data, w, h } = decoded;
  if (looksLikeScheduleTextBlock(data, w, h)) return false;
  if (looksLikePhotometricPlot(data, w, h)) return false;
  if (looksLikeApplicationScenePhoto(data, w, h)) return false;
  return looksLikeFixturePhoto(data, w, h);
}

/** Extract one fixture product image from a spec sheet PDF, rejecting charts and text blocks. */
export async function extractFirstFixtureProductImageBufferFromPdfBytes(
  pdfBytes: Uint8Array,
  options: { maxPages?: number } = {}
): Promise<Buffer | null> {
  ensurePdfJsWorkerSrc();
  const doc = await getDocument({
    data: pdfBytes.slice(),
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  try {
    const pageTotal = Math.max(1, (doc as { numPages?: number }).numPages ?? 1);
    const maxPages = Math.min(Math.max(1, options.maxPages ?? 4), pageTotal);
    const scored: DecodedPlacement[] = [];
    const fingerprints = new Set<string>();

    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      try {
        const placements = await collectPlacedImages(page);
        for (const placement of placements) {
          const decoded = await decodeGenericProductPlacementImage(page, placement);
          if (!decoded) continue;
          const fp = bufferFingerprint(decoded.png);
          if (fingerprints.has(fp)) continue;
          fingerprints.add(fp);
          scored.push(decoded);
        }
      } finally {
        page.cleanup();
      }
    }

    scored.sort((a, b) => b.score - a.score);
    for (const item of scored) {
      if (await isScheduleProductGalleryImage(item.png)) return item.png;
    }
    return null;
  } finally {
    await doc.cleanup();
  }
}

function ensurePdfJsWorkerSrc(): void {
  if (pdfWorkerConfigured) return;
  const workerPath = path.join(
    process.cwd(),
    "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
  );
  GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
  pdfWorkerConfigured = true;
}

const LUMINAIRE_TAG = /^L\d{1,2}[A-Z]{0,2}$/i;
const RENDER_SCALE = 2;
const SYMBOL_WIDTH_PDF = 168;
const SYMBOL_HEIGHT_PDF = 112;
const TYPE_CELL_WIDTH_PDF = 52;
const MARGIN_BEFORE_TYPE_PDF = 28;
const MAX_SCHEDULE_IMAGES_PER_TAG = 3;
const TABLE_CLUSTER_GAP_PDF = 1400;
/** Luminaire product photo band below TYPE row (card layouts). */
const LUMINAIRE_BAND_TOP_PDF = 18;
const LUMINAIRE_BAND_HEIGHT_PDF = 155;

type TagAnchor = { tag: string; pdfX: number; pdfY: number };
type SymbolColumnLayout = "symbol_left_of_type" | "symbol_right_of_type";
/** Vertical TYPE column table vs horizontal fixture cards per page (e.g. BPR schedules). */
type ScheduleLayout = "vertical_table" | "fixture_columns";
type PdfRect = { left: number; top: number; width: number; height: number };
type PlacedImage = {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cy: number;
};

type PdfDoc = {
  getPage(pageNumber: number): Promise<import("pdfjs-dist").PDFPageProxy>;
  cleanup(): Promise<unknown>;
};

type PdfPage = Awaited<ReturnType<PdfDoc["getPage"]>>;

function multiplyMatrix(m: number[], cm: number[]): number[] {
  const [a, b, c, d, e, f] = cm;
  const [a1, b1, c1, d1, e1, f1] = m;
  return [
    a1 * a + b1 * c,
    a1 * b + b1 * d,
    c1 * a + d1 * c,
    c1 * b + d1 * d,
    a1 * e + c1 * f + e1,
    b1 * e + d1 * f + f1,
  ];
}

function placementBBox(ctm: number[]): Omit<PlacedImage, "name"> {
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ].map(([px, py]) => [
    ctm[0]! * px + ctm[2]! * py + ctm[4]!,
    ctm[1]! * px + ctm[3]! * py + ctm[5]!,
  ]);
  const xs = corners.map((c) => c[0]!);
  const ys = corners.map((c) => c[1]!);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    x,
    y,
    w: Math.max(...xs) - x,
    h: Math.max(...ys) - y,
    cy: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
}

async function collectPlacedImages(page: PdfPage): Promise<PlacedImage[]> {
  const opList = await page.getOperatorList();
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const byName = new Map<string, PlacedImage>();

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i]!;
    const args = opList.argsArray[i]!;
    if (fn === OPS.save) stack.push(ctm.slice());
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = multiplyMatrix(ctm, args as number[]);
    else if (fn === OPS.paintImageXObject) {
      const box = placementBBox(ctm);
      if (box.w < 6) continue;
      if (box.h < 8) continue;
      const name = String(args[0]);
      const prev = byName.get(name);
      const score = box.w * Math.max(box.h, 0.5);
      const prevScore = prev ? prev.w * Math.max(prev.h, 0.5) : 0;
      if (!prev || score > prevScore) {
        byName.set(name, { name, ...box });
      }
    }
  }

  return [...byName.values()].filter((p) => p.w >= 20);
}

function collectTagAnchors(
  items: Array<{ str?: string; transform?: number[] }>
): TagAnchor[] {
  const anchors: TagAnchor[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const raw = item.str?.trim();
    if (!raw || !LUMINAIRE_TAG.test(raw)) continue;
    const tag = raw.toUpperCase();
    const t = item.transform;
    if (!t || t.length < 6) continue;
    const pdfX = t[4]!;
    const pdfY = t[5]!;
    const key = `${tag}:${Math.round(pdfX / 80)}:${Math.round(pdfY / 4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    anchors.push({ tag, pdfX, pdfY });
  }
  return anchors;
}

function inferTypeColumnX(anchors: TagAnchor[]): number {
  const xs = anchors.map((a) => a.pdfX).sort((a, b) => a - b);
  if (xs.length === 0) return 700;
  const min = xs[0]!;
  const left = xs.filter((x) => x <= min + 100);
  return left.reduce((sum, x) => sum + x, 0) / left.length;
}

function inferRowHeightPdf(anchors: TagAnchor[]): number {
  const ys = [...anchors].map((a) => a.pdfY).sort((a, b) => b - a);
  const gaps: number[] = [];
  for (let i = 1; i < ys.length; i++) {
    const g = ys[i - 1]! - ys[i]!;
    if (g > 8 && g < 120) gaps.push(g);
  }
  if (gaps.length === 0) return SYMBOL_HEIGHT_PDF;
  gaps.sort((a, b) => a - b);
  return Math.min(SYMBOL_HEIGHT_PDF, Math.max(40, gaps[Math.floor(gaps.length / 2)]!));
}

function detectSymbolColumnLayout(
  items: Array<{ str?: string; transform?: number[] }>,
  typeColumnX: number,
  placements: PlacedImage[]
): SymbolColumnLayout {
  let typeX: number | null = null;
  let symbolX: number | null = null;
  for (const item of items) {
    const raw = item.str?.trim().toLowerCase() ?? "";
    const x = item.transform?.[4];
    if (x == null || !raw) continue;
    if (/^type$|^mark$/.test(raw)) typeX = typeX == null ? x : Math.min(typeX, x);
    if (/^sym|^fixture|^image|^photo|^ref/.test(raw)) {
      symbolX = symbolX == null ? x : Math.min(symbolX, x);
    }
  }
  if (typeX != null && symbolX != null) {
    return symbolX < typeX ? "symbol_left_of_type" : "symbol_right_of_type";
  }

  const rightOfType = placements.filter((p) => p.x > typeColumnX + 20);
  const leftOfType = placements.filter((p) => p.x < typeColumnX - 20);
  if (rightOfType.length > leftOfType.length * 2) return "symbol_right_of_type";
  if (leftOfType.length > rightOfType.length * 2) return "symbol_left_of_type";
  return "symbol_left_of_type";
}

function inferImageColumnX(placements: PlacedImage[], typeColumnX: number): number | null {
  const candidates = placements.filter((p) => p.x > typeColumnX + 40);
  if (candidates.length === 0) return null;
  const xs = candidates.map((p) => p.x + p.w / 2);
  xs.sort((a, b) => a - b);
  return xs[Math.floor(xs.length / 2)]!;
}

function detectScheduleLayout(anchors: TagAnchor[]): ScheduleLayout {
  if (anchors.length < 2) return "vertical_table";
  const xs = anchors.map((a) => a.pdfX);
  const ys = anchors.map((a) => a.pdfY);
  const xSpread = Math.max(...xs) - Math.min(...xs);
  const ySpread = Math.max(...ys) - Math.min(...ys);
  if (xSpread > 160 && ySpread < 80) return "fixture_columns";
  return "vertical_table";
}

function inferColumnHalfWidth(anchors: TagAnchor[]): number {
  const xs = [...anchors].map((a) => a.pdfX).sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    const g = xs[i]! - xs[i - 1]!;
    if (g > 50) gaps.push(g);
  }
  if (gaps.length === 0) return 72;
  const minGap = Math.min(...gaps);
  return Math.max(58, Math.min(100, minGap * 0.45));
}

function clusterAnchorsByTable(anchors: TagAnchor[]): TagAnchor[][] {
  if (anchors.length === 0) return [];
  const sorted = [...anchors].sort((a, b) => a.pdfX - b.pdfX);
  const groups: TagAnchor[][] = [[sorted[0]!]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (cur.pdfX - prev.pdfX > TABLE_CLUSTER_GAP_PDF) {
      groups.push([cur]);
    } else {
      groups[groups.length - 1]!.push(cur);
    }
  }
  return groups;
}

function symbolCropRectPdfColumn(
  anchor: TagAnchor,
  columnHalfWidth: number
): PdfRect {
  return {
    left: Math.max(0, anchor.pdfX - columnHalfWidth),
    top: anchor.pdfY + LUMINAIRE_BAND_TOP_PDF,
    width: columnHalfWidth * 2,
    height: LUMINAIRE_BAND_HEIGHT_PDF,
  };
}

function placementProductScore(
  placement: PlacedImage,
  anchor: TagAnchor,
  scheduleLayout: ScheduleLayout
): number {
  const area = placement.w * Math.max(placement.h, 1);
  const aspect = placement.w / Math.max(placement.h, 0.5);
  const colDist = Math.abs(placement.x + placement.w / 2 - anchor.pdfX);
  const yBelow = placement.cy - anchor.pdfY;

  let score = Math.min(area, 60_000) / 400;
  score -= colDist * 0.35;
  score += Math.min(placement.w, placement.h) / 8;

  if (aspect >= 0.4 && aspect <= 2.4) score += 30;
  if (aspect > 3.5 || aspect < 0.22) score -= 70;
  if (placement.h < 36 || placement.w < 36) score -= 80;

  if (scheduleLayout === "fixture_columns") {
    if (yBelow >= 25 && yBelow <= 200) score += 45;
    if (yBelow > 220) score -= 35;
  }

  return score;
}

function scoreDecodedProductImage(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  pngBytes: number
): number {
  let score = Math.min(w * h, 80_000) / 250;
  score += Math.min(pngBytes / 800, 35);
  const ratio = w / h;
  if (ratio >= 0.45 && ratio <= 2.2) score += 20;
  if (ratio > 3.2 || ratio < 0.28) score -= 45;

  const step = Math.max(4, Math.floor((w * h) / 1800));
  let ink = 0;
  let light = 0;
  let samples = 0;
  for (let i = 0; i < rgba.length; i += step * 4) {
    const max = Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    const min = Math.min(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    if (max < 130) ink++;
    if (min > 235) light++;
    samples++;
  }
  if (samples === 0) return -100;
  const inkRatio = ink / samples;
  const lightRatio = light / samples;
  if (lightRatio > 0.92) score -= 50;
  if (inkRatio < 0.04) score -= 40;
  if (inkRatio >= 0.08 && inkRatio <= 0.55) score += 25;
  if (inkRatio >= 0.12 && inkRatio <= 0.22 && w * h < 18_000) score -= 40;
  if (looksLikeApplicationScenePhoto(rgba, w, h)) score -= 260;

  return score;
}

function sortPlacementsForProductPrimary(
  placements: PlacedImage[],
  anchor: TagAnchor,
  scheduleLayout: ScheduleLayout
): PlacedImage[] {
  return [...placements].sort(
    (a, b) =>
      placementProductScore(b, anchor, scheduleLayout) -
      placementProductScore(a, anchor, scheduleLayout)
  );
}

function symbolCropRectPdf(
  layout: SymbolColumnLayout,
  typeColumnX: number,
  anchorY: number,
  rowHeight: number
): PdfRect {
  const height = Math.max(rowHeight, SYMBOL_HEIGHT_PDF * 0.88);
  const top = anchorY - height / 2;

  if (layout === "symbol_right_of_type") {
    return {
      left: typeColumnX + TYPE_CELL_WIDTH_PDF,
      top,
      width: SYMBOL_WIDTH_PDF,
      height,
    };
  }

  const right = typeColumnX - MARGIN_BEFORE_TYPE_PDF;
  return {
    left: Math.max(0, right - SYMBOL_WIDTH_PDF),
    top,
    width: Math.min(SYMBOL_WIDTH_PDF, right),
    height,
  };
}

function pdfRectToViewport(
  viewport: ReturnType<PdfPage["getViewport"]>,
  rect: PdfRect
): { sx: number; sy: number; w: number; h: number } {
  const topLeft = Util.transform(viewport.transform, [
    1, 0, 0, 1, rect.left, rect.top + rect.height,
  ]);
  const bottomRight = Util.transform(viewport.transform, [
    1, 0, 0, 1, rect.left + rect.width, rect.top,
  ]);
  return {
    sx: Math.min(topLeft[4]!, bottomRight[4]!),
    sy: Math.min(topLeft[5]!, bottomRight[5]!),
    w: Math.abs(bottomRight[4]! - topLeft[4]!),
    h: Math.abs(bottomRight[5]! - topLeft[5]!),
  };
}

/** Embedded JPEG/PNG from the PDF (looser than rendered symbol crops). */
function looksLikeEmbeddedScheduleImage(
  data: Uint8ClampedArray,
  w: number,
  h: number
): boolean {
  if (w < 20 || h < 20) return false;
  const ratio = w / h;
  if (ratio < 0.12 || ratio > 6) return false;

  const step = Math.max(4, Math.floor((w * h) / 2000));
  let light = 0;
  let samples = 0;
  for (let i = 0; i < data.length; i += step * 4) {
    const min = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    if (min > 248) light++;
    samples++;
  }
  if (samples === 0) return false;
  return light / samples < 0.98;
}

function looksLikeFixturePhoto(data: Uint8ClampedArray, w: number, h: number): boolean {
  if (w < 24 || h < 24) return false;
  const ratio = w / h;
  if (ratio < 0.35 || ratio > 2.8) return false;

  const step = Math.max(4, Math.floor((w * h) / 2500));
  let chroma = 0;
  let light = 0;
  let samples = 0;

  for (let i = 0; i < data.length; i += step * 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min > 28) chroma++;
    if (min > 210) light++;
    samples++;
  }

  if (samples === 0) return false;
  if (chroma / samples < 0.06) return false;
  if (light / samples > 0.9) return false;
  return true;
}

function looksLikeApplicationScenePhoto(
  data: Uint8ClampedArray,
  w: number,
  h: number
): boolean {
  const area = w * h;
  if (area < 300_000 || w < 640 || h < 360) return false;
  const ratio = w / h;
  if (ratio < 0.9 || ratio > 2.4) return false;

  const step = Math.max(4, Math.floor(area / 3000));
  let light = 0;
  let samples = 0;
  for (let i = 0; i < data.length; i += step * 4) {
    const min = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    if (min > 215) light++;
    samples++;
  }
  if (samples === 0) return false;

  return light / samples < 0.32;
}

/** Line-art fixture symbols from a page render (not photo JPEGs). */
function looksLikeScheduleSymbolCrop(
  data: Uint8ClampedArray,
  w: number,
  h: number
): boolean {
  if (w < 20 || h < 20) return false;
  const ratio = w / h;
  if (ratio < 0.2 || ratio > 5) return false;

  const step = Math.max(4, Math.floor((w * h) / 1800));
  let light = 0;
  let ink = 0;
  let samples = 0;

  for (let i = 0; i < data.length; i += step * 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (min > 235) light++;
    if (max < 120) ink++;
    samples++;
  }

  if (samples === 0) return false;
  if (light / samples > 0.94) return false;
  if (ink / samples < 0.02) return false;
  return true;
}

type Canvas2dContext = {
  getImageData(sx: number, sy: number, w: number, h: number): { data: Uint8ClampedArray };
  createImageData?(w: number, h: number): { data: Uint8ClampedArray };
};

async function rgbaFromPdfImage(img: {
  width: number;
  height: number;
  kind: number;
  data: Uint8Array | Uint8ClampedArray;
}): Promise<Uint8ClampedArray | null> {
  const { width: w, height: h, kind, data } = img;
  if (!w || !h || !data?.length) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);

  if (kind === 3) {
    const src = data as Uint8ClampedArray;
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = src[i * 4]!;
      rgba[i * 4 + 1] = src[i * 4 + 1]!;
      rgba[i * 4 + 2] = src[i * 4 + 2]!;
      rgba[i * 4 + 3] = src[i * 4 + 3] ?? 255;
    }
    return rgba;
  }

  if (kind === 2) {
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = data[i * 3]!;
      rgba[i * 4 + 1] = data[i * 3 + 1]!;
      rgba[i * 4 + 2] = data[i * 3 + 2]!;
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  }

  if (kind === 1) {
    for (let i = 0; i < w * h; i++) {
      const g = data[i]!;
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  }

  return null;
}

type DecodedPlacement = { png: Buffer; score: number };

const decodeCache = new WeakMap<PdfPage, Map<string, DecodedPlacement | null>>();

async function decodePlacementImage(
  page: PdfPage,
  placement: PlacedImage,
  anchor: TagAnchor,
  scheduleLayout: ScheduleLayout
): Promise<DecodedPlacement | null> {
  let pageCache = decodeCache.get(page);
  if (!pageCache) {
    pageCache = new Map();
    decodeCache.set(page, pageCache);
  }
  const cacheKey = `${placement.name}:${anchor.tag}`;
  if (pageCache.has(cacheKey)) {
    return pageCache.get(cacheKey) ?? null;
  }

  let decoded: DecodedPlacement | null = null;
  try {
    const img = await new Promise<{
      width: number;
      height: number;
      kind: number;
      data: Uint8Array | Uint8ClampedArray;
    } | null>((resolve, reject) => {
      const onResolve = (value: unknown) => {
        resolve(
          value as {
            width: number;
            height: number;
            kind: number;
            data: Uint8Array | Uint8ClampedArray;
          } | null
        );
      };
      (page.objs.get as (
        name: string,
        onResolve: (value: unknown) => void,
        onReject: (reason: unknown) => void
      ) => void)(placement.name, onResolve, reject);
    });
    if (img && img.width >= 24 && img.height >= 24) {
      const rgba = await rgbaFromPdfImage(img);
      if (rgba && looksLikeEmbeddedScheduleImage(rgba, img.width, img.height)) {
        const canvas = await createCanvas(img.width, img.height);
        const ctx = canvas.getContext("2d")!;
        const imageData = ctx.createImageData(img.width, img.height);
        imageData.data.set(rgba);
        ctx.putImageData(imageData, 0, 0);
        const png = canvas.toBuffer("image/png");
        const score =
          placementProductScore(placement, anchor, scheduleLayout) * 0.35 +
          scoreDecodedProductImage(rgba, img.width, img.height, png.length) * 0.65;
        if (score >= 12) {
          decoded = { png, score };
        }
      }
    }
  } catch {
    decoded = null;
  }

  pageCache.set(cacheKey, decoded);
  return decoded;
}

async function decodeGenericProductPlacementImage(
  page: PdfPage,
  placement: PlacedImage
): Promise<DecodedPlacement | null> {
  let pageCache = decodeCache.get(page);
  if (!pageCache) {
    pageCache = new Map();
    decodeCache.set(page, pageCache);
  }
  const cacheKey = `${placement.name}:generic-product`;
  if (pageCache.has(cacheKey)) {
    return pageCache.get(cacheKey) ?? null;
  }

  let decoded: DecodedPlacement | null = null;
  try {
    const img = await new Promise<{
      width: number;
      height: number;
      kind: number;
      data: Uint8Array | Uint8ClampedArray;
    } | null>((resolve, reject) => {
      const onResolve = (value: unknown) => {
        resolve(
          value as {
            width: number;
            height: number;
            kind: number;
            data: Uint8Array | Uint8ClampedArray;
          } | null
        );
      };
      (page.objs.get as (
        name: string,
        onResolve: (value: unknown) => void,
        onReject: (reason: unknown) => void
      ) => void)(placement.name, onResolve, reject);
    });
    if (img && img.width >= 32 && img.height >= 32) {
      const rgba = await rgbaFromPdfImage(img);
      if (
        rgba &&
        !looksLikeScheduleTextBlock(rgba, img.width, img.height) &&
        !looksLikePhotometricPlot(rgba, img.width, img.height) &&
        (looksLikeFixturePhoto(rgba, img.width, img.height) ||
          looksLikeEmbeddedScheduleImage(rgba, img.width, img.height))
      ) {
        const canvas = await createCanvas(img.width, img.height);
        const ctx = canvas.getContext("2d")!;
        const imageData = ctx.createImageData(img.width, img.height);
        imageData.data.set(rgba);
        ctx.putImageData(imageData, 0, 0);
        const png = canvas.toBuffer("image/png");
        const score = scoreDecodedProductImage(rgba, img.width, img.height, png.length);
        if (score >= 12) {
          decoded = { png, score };
        }
      }
    }
  } catch {
    decoded = null;
  }

  pageCache.set(cacheKey, decoded);
  return decoded;
}

function bufferFingerprint(buf: Buffer): string {
  const step = Math.max(1, Math.floor(buf.length / 96));
  let acc = 0;
  for (let i = 0; i < buf.length; i += step) acc = (acc + buf[i]!) % 65_536;
  return `${buf.length}:${acc}`;
}

function placementsForTagColumn(
  anchor: TagAnchor,
  placements: PlacedImage[],
  columnHalfWidth: number
): PlacedImage[] {
  const matched = placements.filter((p) => {
    const pcx = p.x + p.w / 2;
    if (Math.abs(pcx - anchor.pdfX) > columnHalfWidth) return false;
    if (p.cy < anchor.pdfY + 6) return false;
    if (p.h < 28 || p.w < 28) return false;
    return true;
  });
  return sortPlacementsForProductPrimary(matched, anchor, "fixture_columns");
}

function placementsForTag(
  anchor: TagAnchor,
  placements: PlacedImage[],
  typeColumnX: number,
  imageColumnX: number | null,
  rowHeight: number
): PlacedImage[] {
  const yTol = Math.max(22, rowHeight * 0.55);
  const matched = placements.filter((p) => {
    if (Math.abs(p.cy - anchor.pdfY) > yTol) return false;
    if (imageColumnX != null) {
      const pcx = p.x + p.w / 2;
      return Math.abs(pcx - imageColumnX) < 100;
    }
    const pcx = p.x + p.w / 2;
    return (
      pcx < typeColumnX - 12 ||
      (pcx > typeColumnX + TYPE_CELL_WIDTH_PDF && pcx < typeColumnX + 420)
    );
  });
  return sortPlacementsForProductPrimary(matched, anchor, "vertical_table");
}

function matchPlacementsForTag(
  anchor: TagAnchor,
  placements: PlacedImage[],
  scheduleLayout: ScheduleLayout,
  columnHalfWidth: number,
  typeColumnX: number,
  imageColumnX: number | null,
  rowHeight: number
): PlacedImage[] {
  if (scheduleLayout === "fixture_columns") {
    return placementsForTagColumn(anchor, placements, columnHalfWidth);
  }
  return placementsForTag(
    anchor,
    placements,
    typeColumnX,
    imageColumnX,
    rowHeight
  );
}

async function scoreCroppedImage(
  ctx: Canvas2dContext,
  viewport: ReturnType<PdfPage["getViewport"]>,
  rect: PdfRect
): Promise<DecodedPlacement | null> {
  const { sx, sy, w, h } = pdfRectToViewport(viewport, rect);
  const sxR = Math.max(0, Math.round(sx));
  const syR = Math.max(0, Math.round(sy));
  const maxW = viewport.width - sxR;
  const maxH = viewport.height - syR;
  if (maxW < 28 || maxH < 28) return null;
  const wR = Math.min(Math.round(w), maxW);
  const hR = Math.min(Math.round(h), maxH);
  const imageData = ctx.getImageData(sxR, syR, wR, hR);
  if (looksLikeScheduleTextBlock(imageData.data, wR, hR)) return null;
  if (
    !looksLikeFixturePhoto(imageData.data, wR, hR) &&
    !looksLikeScheduleSymbolCrop(imageData.data, wR, hR)
  ) {
    return null;
  }
  const score = scoreDecodedProductImage(
    imageData.data,
    wR,
    hR,
    wR * hR
  );
  if (score < 10) return null;
  const out = await createCanvas(wR, hR);
  out.getContext("2d")!.putImageData(imageData as unknown as ImageData, 0, 0);
  return { png: out.toBuffer("image/png"), score };
}

async function imagesForTag(
  page: PdfPage,
  anchor: TagAnchor,
  scheduleLayout: ScheduleLayout,
  columnHalfWidth: number,
  typeColumnX: number,
  layout: SymbolColumnLayout,
  rowHeight: number,
  placements: PlacedImage[],
  imageColumnX: number | null,
  rendered?: { ctx: Canvas2dContext; viewport: ReturnType<PdfPage["getViewport"]> }
): Promise<Buffer[]> {
  const fingerprints = new Set<string>();
  const scored: DecodedPlacement[] = [];

  const rowPlacements = matchPlacementsForTag(
    anchor,
    placements,
    scheduleLayout,
    columnHalfWidth,
    typeColumnX,
    imageColumnX,
    rowHeight
  );
  for (const placement of rowPlacements) {
    const decoded = await decodePlacementImage(
      page,
      placement,
      anchor,
      scheduleLayout
    );
    if (!decoded) continue;
    const fp = bufferFingerprint(decoded.png);
    if (fingerprints.has(fp)) continue;
    fingerprints.add(fp);
    scored.push(decoded);
  }

  if (rendered) {
    const rect =
      scheduleLayout === "fixture_columns"
        ? symbolCropRectPdfColumn(anchor, columnHalfWidth)
        : symbolCropRectPdf(layout, typeColumnX, anchor.pdfY, rowHeight);
    const cropped = await scoreCroppedImage(
      rendered.ctx,
      rendered.viewport,
      rect
    );
    if (cropped) {
      const fp = bufferFingerprint(cropped.png);
      if (!fingerprints.has(fp)) {
        fingerprints.add(fp);
        scored.push(cropped);
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const out: Buffer[] = [];
  for (const item of scored) {
    if (out.length >= MAX_SCHEDULE_IMAGES_PER_TAG) break;
    if (!(await isScheduleProductGalleryImage(item.png))) continue;
    out.push(item.png);
  }

  return out;
}

async function extractImagesFromPageContent(
  page: PdfPage,
  pageNumber: number,
  wantedTags: Set<string>
): Promise<Map<string, Buffer[]>> {
  void pageNumber;
  const buffersByTag = new Map<string, Buffer[]>();
  const fingerprintsByTag = new Map<string, Set<string>>();

  const text = await page.getTextContent();
  const textItems = text.items as Array<{ str?: string; transform?: number[] }>;
  const anchors = collectTagAnchors(textItems).filter((a) => wantedTags.has(a.tag));
  if (anchors.length === 0) return new Map();

  const placements = await collectPlacedImages(page);
  const tableGroups = clusterAnchorsByTable(anchors);

  for (const group of tableGroups) {
    const scheduleLayout = detectScheduleLayout(group);
    const columnHalfWidth =
      scheduleLayout === "fixture_columns" ? inferColumnHalfWidth(group) : 72;
    const typeColumnX = inferTypeColumnX(group);
    const layout = detectSymbolColumnLayout(textItems, typeColumnX, placements);
    const rowHeight = inferRowHeightPdf(group);
    const imageColumnX = inferImageColumnX(placements, typeColumnX);

    const needsRender = group.some((anchor) => {
      const rowPlacements = matchPlacementsForTag(
        anchor,
        placements,
        scheduleLayout,
        columnHalfWidth,
        typeColumnX,
        imageColumnX,
        rowHeight
      );
      return rowPlacements.length === 0;
    });

    let rendered:
      | { ctx: Canvas2dContext; viewport: ReturnType<PdfPage["getViewport"]> }
      | undefined;
    if (needsRender) {
      const viewport = page.getViewport({ scale: RENDER_SCALE });
      const canvas = await createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height)
      );
      const ctx = canvas.getContext("2d")!;
      await page.render({
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
        canvas: canvas as unknown as HTMLCanvasElement,
      }).promise;
      rendered = { ctx, viewport };
    }

    for (const anchor of group) {
      const buffers = buffersByTag.get(anchor.tag) ?? [];
      if (buffers.length >= MAX_SCHEDULE_IMAGES_PER_TAG) continue;

      const pngs = await imagesForTag(
        page,
        anchor,
        scheduleLayout,
        columnHalfWidth,
        typeColumnX,
        layout,
        rowHeight,
        placements,
        imageColumnX,
        rendered
      );
      if (pngs.length === 0) continue;

      const fingerprints =
        fingerprintsByTag.get(anchor.tag) ?? new Set<string>();
      for (const png of pngs) {
        if (buffers.length >= MAX_SCHEDULE_IMAGES_PER_TAG) break;
        const fp = bufferFingerprint(png);
        if (fingerprints.has(fp)) continue;
        fingerprints.add(fp);
        buffers.push(png);
      }
      buffersByTag.set(anchor.tag, buffers);
      fingerprintsByTag.set(anchor.tag, fingerprints);
    }
  }

  const out = new Map<string, Buffer[]>();
  for (const [tag, buffers] of buffersByTag) {
    if (buffers.length > 0) out.set(tag, buffers);
  }

  return out;
}

async function extractImagesFromPage(
  pageNumber: number,
  doc: PdfDoc,
  wantedTags: Set<string>
): Promise<Map<string, string[]>> {
  if (wantedTags.size === 0) return new Map();

  const page = await doc.getPage(pageNumber);
  try {
    const buffersByTag = await extractImagesFromPageContent(page, pageNumber, wantedTags);
    const out = new Map<string, string[]>();
    for (const [tag, buffers] of buffersByTag) {
      const fileIds: string[] = [];
      for (let i = 0; i < buffers.length; i++) {
        const png = buffers[i]!;
        const file = await saveUploadedFile({
          originalName: `${tag}-schedule-p${pageNumber}-${i === 0 ? "fixture" : `related-${i}`}.png`,
          bytes: png,
          mimeType: "image/png",
          sizeBytes: png.length,
        });
        fileIds.push(file.id);
      }
      out.set(tag, fileIds);
    }
    return out;
  } finally {
    page.cleanup();
  }
}

/** Extract embedded fixture product images keyed by schedule tag (no file persistence). */
export async function extractScheduleProductImageBuffersFromPdfBytes(
  pdfBytes: Uint8Array,
  tags: Array<{ tag: string; sourcePageNumbers?: number[] }>,
  schedulePageNumbers: number[]
): Promise<Map<string, Buffer[]>> {
  ensurePdfJsWorkerSrc();

  const tagsNeeded = new Map<string, { tag: string; sourcePageNumbers?: number[] }>();
  for (const entry of tags) {
    const tag = entry.tag.trim().toUpperCase();
    if (!tag) continue;
    tagsNeeded.set(tag, { tag, sourcePageNumbers: entry.sourcePageNumbers });
  }
  if (tagsNeeded.size === 0) return new Map();

  const pageToTags = new Map<number, Set<string>>();
  for (const [tag, entry] of tagsNeeded) {
    const pages = new Set<number>();
    for (const page of entry.sourcePageNumbers ?? []) {
      if (page > 0) pages.add(page);
    }
    if (pages.size === 0) {
      for (const page of schedulePageNumbers) pages.add(page);
    }
    for (const page of pages) {
      const set = pageToTags.get(page) ?? new Set<string>();
      set.add(tag);
      pageToTags.set(page, set);
    }
  }

  const buffersByTag = new Map<string, Buffer[]>();
  for (const [pageNumber, wanted] of pageToTags) {
    const remaining = new Set(
      [...wanted].filter((tag) => (buffersByTag.get(tag)?.length ?? 0) === 0)
    );
    if (remaining.size === 0) continue;

    const doc = await getDocument({
      data: pdfBytes.slice(),
      useSystemFonts: true,
      disableFontFace: true,
    }).promise;
    try {
      const page = await doc.getPage(pageNumber);
      try {
        const found = await extractImagesFromPageContent(page, pageNumber, remaining);
        for (const [tag, buffers] of found) {
          if (!buffers.length) continue;
          buffersByTag.set(tag, buffers);
        }
      } finally {
        page.cleanup();
      }
    } catch {
      /* skip page */
    } finally {
      await doc.cleanup();
    }
  }

  return buffersByTag;
}

/**
 * Attach fixture photos from embedded PDF images (preferred) or one validated symbol crop per row.
 */
export async function attachScheduleImagesFromPdf(
  storedPath: string,
  lines: FixtureScheduleLineDraft[],
  schedulePageNumbers: number[]
): Promise<{ lines: FixtureScheduleLineDraft[]; attached: number }> {
  ensurePdfJsWorkerSrc();
  const absolute = absolutePathForStoredFile(storedPath);
  const bytes = new Uint8Array(await readFile(absolute));

  const tagsNeeded = new Map<string, FixtureScheduleLineDraft[]>();
  for (const line of lines) {
    if (line.scheduleImageStoredFileIds?.length || line.scheduleImageStoredFileId) continue;
    const tag = line.tag.trim().toUpperCase();
    if (!tag) continue;
    const list = tagsNeeded.get(tag) ?? [];
    list.push(line);
    tagsNeeded.set(tag, list);
  }

  if (tagsNeeded.size === 0) {
    return { lines, attached: 0 };
  }

  const pageToTags = new Map<number, Set<string>>();
  for (const [tag, tagLines] of tagsNeeded) {
    const pages = new Set<number>();
    for (const line of tagLines) {
      for (const p of line.sourcePageNumbers ?? []) pages.add(p);
    }
    if (pages.size === 0) {
      for (const p of schedulePageNumbers) pages.add(p);
    }
    for (const p of pages) {
      const set = pageToTags.get(p) ?? new Set<string>();
      set.add(tag);
      pageToTags.set(p, set);
    }
  }

  const fileIdsByTag = new Map<string, string[]>();
  for (const [pageNumber, wanted] of pageToTags) {
    const remaining = new Set(
      [...wanted].filter((tag) => (fileIdsByTag.get(tag)?.length ?? 0) === 0)
    );
    if (remaining.size === 0) continue;

    const doc = await getDocument({
      data: bytes.slice(),
      useSystemFonts: true,
      disableFontFace: true,
    }).promise;
    try {
      const found = await extractImagesFromPage(pageNumber, doc, remaining);
      for (const [tag, fileIds] of found) {
        if (!fileIds.length) continue;
        fileIdsByTag.set(tag, fileIds);
      }
    } catch {
      /* skip page — other pages may still yield images */
    } finally {
      await doc.cleanup();
    }
  }

  let attached = 0;
  const nextLines = lines.map((line) => {
    if (line.scheduleImageStoredFileIds?.length || line.scheduleImageStoredFileId) return line;
    const fileIds = fileIdsByTag.get(line.tag.trim().toUpperCase());
    if (!fileIds?.length) return line;
    attached++;
    return {
      ...line,
      scheduleImageStoredFileIds: fileIds,
      scheduleImageStoredFileId: fileIds[0] ?? null,
      manufacturerEnrichment: line.manufacturerEnrichment
        ? {
            ...line.manufacturerEnrichment,
            scheduleImageStoredFileIds: fileIds,
            scheduleImageStoredFileId: fileIds[0] ?? null,
          }
        : line.manufacturerEnrichment,
    };
  });

  return { lines: nextLines, attached };
}
