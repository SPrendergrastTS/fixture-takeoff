/**
 * Rasterize PDF pages (and cropped regions of them) to PNG buffers for vision
 * LLM input. Uses pdfjs-dist + @napi-rs/canvas. Caches rendered pages per
 * `storedPath` for the lifetime of a single agent run so per-zone crops do not
 * re-render the same page.
 */

import path from "node:path";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

import { createCanvas, type Canvas } from "@napi-rs/canvas";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";

import { absolutePathForStoredFile } from "@/lib/services/stored-file.service";

type PdfCanvasContext = NonNullable<ReturnType<Canvas["getContext"]>>;

let pdfWorkerConfigured = false;

export function ensurePdfJsWorkerSrc(): void {
  if (pdfWorkerConfigured) return;
  const workerPath = path.join(
    process.cwd(),
    "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
  );
  GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
  pdfWorkerConfigured = true;
}

/** PDF user-space rectangle (y increases upward in PDF coords). */
export type PdfRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PdfRenderOptions = {
  /** Target DPI. 150 is a good vision-LLM default; 96 for cheap thumbnails. */
  dpi?: number;
  /** Max output PNG width in pixels. The render is downscaled if needed. */
  maxPixelWidth?: number;
  /** Viewport-1x rectangles to emphasize in the rendered output. */
  highlightRects?: PdfRect[];
  /** Draw a visible outline around the cropped evidence screenshot. */
  highlightCropBorder?: boolean;
};

const DEFAULT_DPI = 150;
const DEFAULT_MAX_PIXEL_WIDTH = 1600;

/**
 * Lazily-loaded PDF document cached for the lifetime of a single agent run.
 * Caller passes the cache to every render call so per-zone crops re-use the
 * same parsed document and page proxies.
 */
export class PdfPageRenderCache {
  private docs = new Map<string, Promise<PDFDocumentProxy>>();
  private pages = new Map<string, Promise<PDFPageProxy>>();

  async getDocument(storedPath: string): Promise<PDFDocumentProxy> {
    ensurePdfJsWorkerSrc();
    const cached = this.docs.get(storedPath);
    if (cached) return cached;

    const promise = (async () => {
      const bytes = await readFile(pdfBytesPath(storedPath));
      return getDocument({
        data: new Uint8Array(bytes),
        useSystemFonts: true,
        disableFontFace: true,
      }).promise;
    })();

    this.docs.set(storedPath, promise);
    return promise;
  }

  async getPage(storedPath: string, pageNumber: number): Promise<PDFPageProxy> {
    const key = `${storedPath}::${pageNumber}`;
    const cached = this.pages.get(key);
    if (cached) return cached;

    const promise = (async () => {
      const doc = await this.getDocument(storedPath);
      return doc.getPage(pageNumber);
    })();

    this.pages.set(key, promise);
    return promise;
  }

  async dispose(): Promise<void> {
    for (const pagePromise of this.pages.values()) {
      try {
        const page = await pagePromise;
        page.cleanup();
      } catch {
        /* ignore */
      }
    }
    this.pages.clear();

    for (const docPromise of this.docs.values()) {
      try {
        const doc = await docPromise;
        await doc.destroy();
      } catch {
        /* ignore */
      }
    }
    this.docs.clear();
  }
}

function pdfBytesPath(storedPath: string): string {
  if (!path.isAbsolute(storedPath)) {
    return absolutePathForStoredFile(storedPath);
  }

  const resolved = path.resolve(storedPath);
  const tempRoot = path.resolve(tmpdir());
  if (!resolved.startsWith(tempRoot + path.sep)) {
    throw new Error("Invalid stored path");
  }
  return resolved;
}

/** Compute the render scale that satisfies both DPI and a maxPixelWidth cap. */
function computeRenderScale(
  pageWidthUserUnits: number,
  options: PdfRenderOptions | undefined
): number {
  const dpi = options?.dpi ?? DEFAULT_DPI;
  const maxWidth = options?.maxPixelWidth ?? DEFAULT_MAX_PIXEL_WIDTH;
  const dpiScale = dpi / 72;
  const widthAtDpi = pageWidthUserUnits * dpiScale;
  if (widthAtDpi <= maxWidth) return dpiScale;
  return maxWidth / pageWidthUserUnits;
}

/** Render a full PDF page to a PNG buffer. */
export async function renderPdfPage(
  storedPath: string,
  pageNumber: number,
  cache: PdfPageRenderCache,
  options?: PdfRenderOptions
): Promise<Buffer> {
  const page = await cache.getPage(storedPath, pageNumber);
  const viewportAt1x = page.getViewport({ scale: 1 });
  const scale = computeRenderScale(viewportAt1x.width, options);
  const viewport = page.getViewport({ scale });

  const canvas = createCanvas(
    Math.ceil(viewport.width),
    Math.ceil(viewport.height)
  );
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D context for PDF page render.");
  }

  await page.render({
    canvasContext: ctx as unknown as CanvasRenderingContext2D,
    viewport,
  } as unknown as Parameters<PDFPageProxy["render"]>[0]).promise;

  drawPdfHighlights(ctx, options?.highlightRects, null, scale);
  return (canvas as Canvas).toBuffer("image/png");
}

/**
 * Render a cropped region of a PDF page to a PNG buffer.
 * `rect` is in VIEWPORT coordinates at scale 1 (top-left origin, y increases
 * downward, same coord system as `loadPdfPageItems` returns text items in).
 */
export async function renderPdfPageRegion(
  storedPath: string,
  pageNumber: number,
  rect: PdfRect,
  cache: PdfPageRenderCache,
  options?: PdfRenderOptions
): Promise<Buffer> {
  const page = await cache.getPage(storedPath, pageNumber);
  const viewportAt1x = page.getViewport({ scale: 1 });
  const scale = computeRenderScale(viewportAt1x.width, options);
  const viewport = page.getViewport({ scale });

  // rect is already in viewport-1x coords. Scale to render-scale pixels.
  const cropPixelX = Math.max(0, Math.floor(rect.x * scale));
  const cropPixelY = Math.max(0, Math.floor(rect.y * scale));
  const cropPixelW = Math.min(
    Math.ceil(rect.width * scale),
    Math.ceil(viewport.width) - cropPixelX
  );
  const cropPixelH = Math.min(
    Math.ceil(rect.height * scale),
    Math.ceil(viewport.height) - cropPixelY
  );

  if (cropPixelW <= 0 || cropPixelH <= 0) {
    return renderPdfPage(storedPath, pageNumber, cache, options);
  }

  const fullCanvas = createCanvas(
    Math.ceil(viewport.width),
    Math.ceil(viewport.height)
  );
  const fullCtx = fullCanvas.getContext("2d");
  if (!fullCtx) {
    throw new Error("Failed to acquire 2D context for PDF page render.");
  }
  await page.render({
    canvasContext: fullCtx as unknown as CanvasRenderingContext2D,
    viewport,
  } as unknown as Parameters<PDFPageProxy["render"]>[0]).promise;

  const cropCanvas = createCanvas(cropPixelW, cropPixelH);
  const cropCtx = cropCanvas.getContext("2d");
  if (!cropCtx) {
    throw new Error("Failed to acquire 2D context for crop render.");
  }
  cropCtx.drawImage(
    fullCanvas as unknown as Parameters<typeof cropCtx.drawImage>[0],
    cropPixelX,
    cropPixelY,
    cropPixelW,
    cropPixelH,
    0,
    0,
    cropPixelW,
    cropPixelH
  );
  drawPdfHighlights(cropCtx, options?.highlightRects, rect, scale);
  if (options?.highlightCropBorder) {
    drawCropBorder(cropCtx, cropPixelW, cropPixelH);
  }

  return (cropCanvas as Canvas).toBuffer("image/png");
}

/** Render a single PDF page from an in-memory buffer (manufacturer spec proofs). */
export async function renderPdfPageFromBytes(
  bytes: Uint8Array,
  pageNumber: number,
  options?: PdfRenderOptions
): Promise<Buffer> {
  const rendered = await renderPdfPagesFromBytes(bytes, [pageNumber], options);
  return rendered[0]?.buffer ?? Buffer.alloc(0);
}

/** Render multiple pages from one in-memory PDF parse. */
export async function renderPdfPagesFromBytes(
  bytes: Uint8Array,
  pageNumbers: number[],
  options?: PdfRenderOptions
): Promise<Array<{ pageNumber: number; buffer: Buffer }>> {
  ensurePdfJsWorkerSrc();
  const doc = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  try {
    const rendered: Array<{ pageNumber: number; buffer: Buffer }> = [];
    for (const pageNumber of pageNumbers) {
      const safePage = Math.min(Math.max(1, pageNumber), doc.numPages);
      rendered.push({
        pageNumber,
        buffer: await renderPdfPageFromLoadedDocument(doc, safePage, options),
      });
    }
    return rendered;
  } finally {
    await doc.destroy();
  }
}

async function renderPdfPageFromLoadedDocument(
  doc: PDFDocumentProxy,
  pageNumber: number,
  options?: PdfRenderOptions
): Promise<Buffer> {
  const page = await doc.getPage(pageNumber);
  try {
    const viewportAt1x = page.getViewport({ scale: 1 });
    const scale = computeRenderScale(viewportAt1x.width, options);
    const viewport = page.getViewport({ scale });

    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height)
    );
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to acquire 2D context for PDF page render.");
    }

    await page.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport,
    } as unknown as Parameters<PDFPageProxy["render"]>[0]).promise;

    drawPdfHighlights(ctx, options?.highlightRects, null, scale);
    return (canvas as Canvas).toBuffer("image/png");
  } finally {
    page.cleanup();
  }
}

/** Render a cropped PDF page region from an in-memory buffer. */
export async function renderPdfPageRegionFromBytes(
  bytes: Uint8Array,
  pageNumber: number,
  rect: PdfRect,
  options?: PdfRenderOptions
): Promise<Buffer> {
  ensurePdfJsWorkerSrc();
  const doc = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  try {
    const safePage = Math.min(Math.max(1, pageNumber), doc.numPages);
    const page = await doc.getPage(safePage);
    const viewportAt1x = page.getViewport({ scale: 1 });
    const scale = computeRenderScale(viewportAt1x.width, options);
    const viewport = page.getViewport({ scale });

    const cropPixelX = Math.max(0, Math.floor(rect.x * scale));
    const cropPixelY = Math.max(0, Math.floor(rect.y * scale));
    const cropPixelW = Math.min(
      Math.ceil(rect.width * scale),
      Math.ceil(viewport.width) - cropPixelX
    );
    const cropPixelH = Math.min(
      Math.ceil(rect.height * scale),
      Math.ceil(viewport.height) - cropPixelY
    );

    if (cropPixelW <= 0 || cropPixelH <= 0) {
      page.cleanup();
      return renderPdfPageFromBytes(bytes, pageNumber, options);
    }

    const fullCanvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height)
    );
    const fullCtx = fullCanvas.getContext("2d");
    if (!fullCtx) {
      throw new Error("Failed to acquire 2D context for PDF page render.");
    }
    await page.render({
      canvasContext: fullCtx as unknown as CanvasRenderingContext2D,
      viewport,
    } as unknown as Parameters<PDFPageProxy["render"]>[0]).promise;

    const cropCanvas = createCanvas(cropPixelW, cropPixelH);
    const cropCtx = cropCanvas.getContext("2d");
    if (!cropCtx) {
      throw new Error("Failed to acquire 2D context for crop render.");
    }
    cropCtx.drawImage(
      fullCanvas as unknown as Parameters<typeof cropCtx.drawImage>[0],
      cropPixelX,
      cropPixelY,
      cropPixelW,
      cropPixelH,
      0,
      0,
      cropPixelW,
      cropPixelH
    );
    drawPdfHighlights(cropCtx, options?.highlightRects, rect, scale);
    if (options?.highlightCropBorder) {
      drawCropBorder(cropCtx, cropPixelW, cropPixelH);
    }

    page.cleanup();
    return (cropCanvas as Canvas).toBuffer("image/png");
  } finally {
    await doc.destroy();
  }
}

function drawPdfHighlights(
  ctx: PdfCanvasContext,
  rects: PdfRect[] | undefined,
  cropRect: PdfRect | null,
  scale: number
): void {
  if (!rects?.length) return;
  const offsetX = cropRect?.x ?? 0;
  const offsetY = cropRect?.y ?? 0;
  const canvasWidth = ctx.canvas.width;
  const canvasHeight = ctx.canvas.height;
  const pad = Math.max(2, Math.round(3 * scale));

  ctx.save();
  ctx.fillStyle = "rgba(245, 158, 11, 0.24)";
  ctx.strokeStyle = "rgba(245, 158, 11, 0.95)";
  ctx.lineWidth = Math.max(2, Math.round(2 * scale));

  for (const rect of rects) {
    const x = Math.floor((rect.x - offsetX) * scale) - pad;
    const y = Math.floor((rect.y - offsetY) * scale) - pad;
    const width = Math.ceil(rect.width * scale) + pad * 2;
    const height = Math.ceil(rect.height * scale) + pad * 2;
    const clippedX = Math.max(0, x);
    const clippedY = Math.max(0, y);
    const clippedW = Math.min(canvasWidth - clippedX, width - Math.max(0, -x));
    const clippedH = Math.min(canvasHeight - clippedY, height - Math.max(0, -y));
    if (clippedW <= 0 || clippedH <= 0) continue;
    ctx.fillRect(clippedX, clippedY, clippedW, clippedH);
    ctx.strokeRect(clippedX, clippedY, clippedW, clippedH);
  }

  ctx.restore();
}

function drawCropBorder(
  ctx: PdfCanvasContext,
  width: number,
  height: number
): void {
  ctx.save();
  ctx.strokeStyle = "rgba(245, 158, 11, 0.95)";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, Math.max(1, width - 4), Math.max(1, height - 4));
  ctx.restore();
}

/** Encode a PNG buffer as a data URL for vision LLM input. */
export function pngBufferToDataUrl(buffer: Buffer): string {
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

/** Get the PDF user-space size of a page (for zone rect bounds calculations). */
export async function getPdfPageSize(
  storedPath: string,
  pageNumber: number,
  cache: PdfPageRenderCache
): Promise<{ widthUserUnits: number; heightUserUnits: number }> {
  const page = await cache.getPage(storedPath, pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  return {
    widthUserUnits: viewport.width,
    heightUserUnits: viewport.height,
  };
}
