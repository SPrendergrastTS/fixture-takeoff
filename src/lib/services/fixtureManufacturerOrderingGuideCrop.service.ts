/**
 * Detect the viewport bounding box of a spec sheet ordering-guide table and
 * crop proof screenshots to that region (not the full PDF page).
 */

import {
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";

import { ensurePdfJsWorkerSrc } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import type { PdfRect } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import type { PdfTextItem } from "@/lib/services/fixtureScheduleAgent/zones";

export const ORDERING_GUIDE_HEADER_RE =
  /\b(order(?:ing)?\s*(?:guide|code|number)|catalog\s*(?:number|#|no\.?)|model\s*(?:number|#|no\.?|code)|configuration\s*(?:guide|chart|table)|how\s+to\s+order|product\s+code|product\s+specification|produktfakta|cat\.?\s*no\.?|art\.?|example\s+specification|configurations|part\s*id|light\s+distribution|cable\s+type|effekt\s*\/\s*power|internal\s+shade)\b/i;

const SUPPLEMENTARY_SPEC_SECTION_RE =
  /\b(?:DRIVERS|ACCESSORIES|FACTORY\s+FITTED\s+OPTIONS)\b/i;

function isOrderingGuideAnchorText(str: string): boolean {
  const trimmed = str.trim();
  if (!trimmed) return false;
  if (SUPPLEMENTARY_SPEC_SECTION_RE.test(trimmed)) return false;
  return ORDERING_GUIDE_HEADER_RE.test(trimmed);
}

const SECTION_BREAK_RE =
  /^(photometric|electrical|mechanical|dimensions|specifications|general|warranty|listing|certification|application|mounting|drivers|accessories|factory\s+fitted\s+options|spotlight\s+led\s+power|delivered\s+luminous|performance\s+data)\b/i;

type RawPdfItem = {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
};

function applyViewportTransform(
  x: number,
  y: number,
  transform: number[]
): { x: number; y: number } {
  const a = transform[0] ?? 1;
  const b = transform[1] ?? 0;
  const c = transform[2] ?? 0;
  const d = transform[3] ?? 1;
  const e = transform[4] ?? 0;
  const f = transform[5] ?? 0;
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

function rotateDimensions(
  width: number | undefined,
  height: number | undefined,
  transform: number[]
): { width?: number; height?: number } {
  const a = transform[0] ?? 1;
  const b = transform[1] ?? 0;
  const swapped = Math.abs(a) < 0.0001 && Math.abs(b) > 0.0001;
  return swapped ? { width: height, height: width } : { width, height };
}

function itemBounds(item: PdfTextItem): {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
} {
  const w = item.width ?? Math.max(8, item.str.length * 5.5);
  const h = item.height ?? 11;
  return { x0: item.x, y0: item.y, x1: item.x + w, y1: item.y + h };
}

/** Union bounding box for ordering-guide text on one PDF page (viewport coords, y-down). */
export function detectOrderingGuideViewportRect(
  items: readonly PdfTextItem[],
  pageWidth: number,
  pageHeight: number
): PdfRect | null {
  if (items.length === 0 || pageWidth <= 0 || pageHeight <= 0) return null;

  const exampleSpecRect = detectExampleSpecificationGuideRect(items, pageWidth, pageHeight);
  if (exampleSpecRect) return exampleSpecRect;

  const exampleItems = items.filter((it) => /\bEXAMPLE\s+SPECIFICATION\b/i.test(it.str));
  const headerItems = (
    exampleItems.length > 0
      ? exampleItems
      : items.filter((it) => isOrderingGuideAnchorText(it.str))
  );
  const anchorY =
    headerItems.length > 0
      ? Math.min(...headerItems.map((it) => it.y))
      : Math.min(...items.filter((it) => it.y < pageHeight * 0.4).map((it) => it.y));

  if (!Number.isFinite(anchorY)) return null;

  let stopY = pageHeight;
  for (const it of items) {
    if (it.y <= anchorY + 28) continue;
    const trimmed = it.str.trim();
    if (trimmed.length >= 5 && SECTION_BREAK_RE.test(trimmed)) {
      stopY = Math.min(stopY, it.y - 10);
      continue;
    }
    if (SUPPLEMENTARY_SPEC_SECTION_RE.test(trimmed)) {
      stopY = Math.min(stopY, it.y - 10);
    }
  }
  if (stopY >= pageHeight - 1) {
    stopY = Math.min(pageHeight, anchorY + pageHeight * 0.5);
  }

  const startY = Math.max(0, anchorY - 16);
  const included = items.filter((it) => {
    const { y0, y1 } = itemBounds(it);
    if (y1 < startY || y0 > stopY) return false;
    if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(it.str.trim()) && y0 > pageHeight * 0.88) {
      return false;
    }
    return true;
  });

  if (included.length < 3) return null;

  let minX = pageWidth;
  let minY = pageHeight;
  let maxX = 0;
  let maxY = 0;
  for (const it of included) {
    const { x0, y0, x1, y1 } = itemBounds(it);
    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x1);
    maxY = Math.max(maxY, y1);
  }

  const pad = 16;
  let rect: PdfRect = {
    x: Math.max(0, minX - pad),
    y: Math.max(0, minY - pad),
    width: Math.min(pageWidth, maxX - minX + pad * 2),
    height: Math.min(pageHeight, maxY - minY + pad * 2),
  };

  if (rect.width < 72 || rect.height < 48) return null;

  const pageArea = pageWidth * pageHeight;
  if (rect.width * rect.height > pageArea * 0.9) {
    rect = {
      ...rect,
      height: Math.min(rect.height, pageHeight * 0.55),
    };
  }

  if (rect.x + rect.width > pageWidth) {
    rect.width = pageWidth - rect.x;
  }
  if (rect.y + rect.height > pageHeight) {
    rect.height = pageHeight - rect.y;
  }

  return rect.width >= 72 && rect.height >= 48 ? rect : null;
}

const EXAMPLE_SPEC_ANCHOR_RE = /\bEXAMPLE\s+SPECIFICATION\b/i;

const EXAMPLE_SPEC_LABEL_RE =
  /\b(?:EXAMPLE\s+SPECIFICATION|CABLE\s+TYPE|LED\s+SOURCE|LUMENS\s*\/\s*COLOUR|BEAM|FINISH)\b/i;

const EXAMPLE_SPEC_STOP_RE =
  /^(?:SPOTLIGHT\s+LED\s+POWER|PHOTOMETRIC\s+DATA|DELIVERED\s+LUMINOUS|DRIVERS|ACCESSORIES|FACTORY\s+FITTED)/i;

/** Crop EXAMPLE SPECIFICATION + side-by-side segment tables on Light Projects-style sheets. */
export function detectExampleSpecificationGuideRect(
  items: readonly PdfTextItem[],
  pageWidth: number,
  pageHeight: number
): PdfRect | null {
  const guideLabels = items.filter((it) => EXAMPLE_SPEC_LABEL_RE.test(it.str));
  if (guideLabels.length === 0) return null;

  const exampleSpecItems = items.filter((it) => EXAMPLE_SPEC_ANCHOR_RE.test(it.str));
  const anchorY =
    exampleSpecItems.length > 0
      ? Math.min(...exampleSpecItems.map((it) => it.y))
      : Math.min(...guideLabels.map((it) => it.y));
  let stopY = pageHeight;
  for (const it of items) {
    if (it.y <= anchorY + 24) continue;
    const trimmed = it.str.trim();
    if (trimmed.length >= 5 && EXAMPLE_SPEC_STOP_RE.test(trimmed)) {
      stopY = Math.min(stopY, it.y - 8);
    }
  }
  if (stopY >= pageHeight - 1) {
    stopY = Math.min(pageHeight, anchorY + pageHeight * 0.52);
  }

  const startY = Math.max(0, anchorY - 12);
  const included = items.filter((it) => {
    const { y0, y1 } = itemBounds(it);
    if (y1 < startY || y0 > stopY) return false;
    if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(it.str.trim()) && y0 > pageHeight * 0.88) {
      return false;
    }
    return true;
  });

  if (included.length < 4) return null;

  let minX = pageWidth;
  let minY = pageHeight;
  let maxX = 0;
  let maxY = 0;
  for (const it of included) {
    const { x0, y0, x1, y1 } = itemBounds(it);
    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x1);
    maxY = Math.max(maxY, y1);
  }

  const pad = 14;
  const rect: PdfRect = {
    x: Math.max(0, minX - pad),
    y: Math.max(0, minY - pad),
    width: Math.min(pageWidth, maxX - minX + pad * 2),
    height: Math.min(pageHeight, maxY - minY + pad * 2),
  };

  if (rect.width < 72 || rect.height < 48) return null;
  if (rect.x + rect.width > pageWidth) rect.width = pageWidth - rect.x;
  if (rect.y + rect.height > pageHeight) rect.height = pageHeight - rect.y;
  return rect;
}

async function loadPdfPageViewportItemsFromDoc(
  doc: PDFDocumentProxy,
  pageNumber: number
): Promise<{ items: PdfTextItem[]; width: number; height: number }> {
  const safePage = Math.min(Math.max(1, pageNumber), doc.numPages);
  const page: PDFPageProxy = await doc.getPage(safePage);
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();
  const rawItems = textContent.items as RawPdfItem[];

  const items: PdfTextItem[] = [];
  for (const raw of rawItems) {
    const str = raw.str?.trim();
    if (!str) continue;
    const t = raw.transform;
    if (!t || t.length < 6) continue;
    const pt = applyViewportTransform(t[4] ?? 0, t[5] ?? 0, viewport.transform);
    const dims = rotateDimensions(raw.width, raw.height, viewport.transform);
    items.push({
      str,
      x: pt.x,
      y: pt.y,
      width: dims.width,
      height: dims.height,
    });
  }

  page.cleanup();
  return {
    items,
    width: viewport.width,
    height: viewport.height,
  };
}

function scoreOrderingGuidePreviewPage(items: readonly PdfTextItem[]): number {
  let score = 0;
  const text = items.map((it) => it.str).join("\n");
  if (/\bconfigurations?\b/i.test(text)) score += 55;
  if (/\bpart\s*id\b/i.test(text)) score += 35;
  if (/\bcatalog\s*(?:number|#|no\.?)\b/i.test(text)) score += 30;
  if (/\b(?:PRODUKTFAKTA\s*\/\s*)?PRODUCT\s+SPECIFICATION\b/i.test(text)) score += 45;
  if (/\bART\.?\b/i.test(text)) score += 30;
  if (/\bEFFEKT\s*\/\s*POWER\b/i.test(text)) score += 18;
  if (/\bINTERNAL\s+SHADE\b/i.test(text)) score += 18;
  if (/\bexample\s+specification\b/i.test(text)) score += 50;
  if (/\border(?:ing)?\s*(?:guide|code|number)\b/i.test(text)) score += 25;
  score += items.filter((it) => isOrderingGuideAnchorText(it.str)).length * 8;
  return score;
}

export type OrderingGuidePreviewTarget = {
  pageNumber: number;
  cropRect: PdfRect;
  score: number;
};

/** Best page + crop for ordering-guide preview; scans PDF when preferred page has no guide table. */
export async function findBestOrderingGuidePreviewTarget(
  pdfBytes: Uint8Array,
  preferredPage?: number
): Promise<OrderingGuidePreviewTarget | null> {
  ensurePdfJsWorkerSrc();

  const doc = await getDocument({
    data: pdfBytes.slice(),
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  try {
    const pageOrder: number[] = [];
    if (
      preferredPage != null &&
      Number.isFinite(preferredPage) &&
      preferredPage >= 1 &&
      preferredPage <= doc.numPages
    ) {
      pageOrder.push(preferredPage);
    }
    for (let page = 1; page <= doc.numPages; page += 1) {
      if (!pageOrder.includes(page)) pageOrder.push(page);
    }

    let best: OrderingGuidePreviewTarget | null = null;
    for (const pageNumber of pageOrder) {
      const { items, width, height } = await loadPdfPageViewportItemsFromDoc(doc, pageNumber);
      const cropRect = detectOrderingGuideViewportRect(items, width, height);
      if (!cropRect) continue;
      const score = scoreOrderingGuidePreviewPage(items);
      const isPreferredPage = pageNumber === preferredPage;
      const bestIsPreferredPage = best?.pageNumber === preferredPage;
      if (
        !best ||
        score > best.score ||
        (score === best.score &&
          (isPreferredPage || (!bestIsPreferredPage && pageNumber < best.pageNumber)))
      ) {
        best = { pageNumber, cropRect, score };
      }
      if (
        preferredPage != null &&
        pageNumber === preferredPage &&
        score > 0
      ) {
        break;
      }
    }

    return best;
  } finally {
    await doc.cleanup();
  }
}

export async function loadPdfPageViewportItems(
  pdfBytes: Uint8Array,
  pageNumber: number
): Promise<{ items: PdfTextItem[]; width: number; height: number }> {
  ensurePdfJsWorkerSrc();

  const doc = await getDocument({
    data: pdfBytes.slice(),
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  try {
    return await loadPdfPageViewportItemsFromDoc(doc, pageNumber);
  } finally {
    await doc.cleanup();
  }
}
