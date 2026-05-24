/**
 * Rasterize PDF pages (and cropped regions of them) to PNG buffers for vision
 * LLM input. Uses pdfjs-dist + @napi-rs/canvas. Caches rendered pages per
 * `storedPath` for the lifetime of a single agent run so per-zone crops do not
 * re-render the same page.
 */

import path from "node:path";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { createCanvas, type Canvas } from "@napi-rs/canvas";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";

import { absolutePathForStoredFile } from "@/lib/services/stored-file.service";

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
      const absolute = absolutePathForStoredFile(storedPath);
      const bytes = await readFile(absolute);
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

  return (cropCanvas as Canvas).toBuffer("image/png");
}

/** Render a single PDF page from an in-memory buffer (manufacturer spec proofs). */
export async function renderPdfPageFromBytes(
  bytes: Uint8Array,
  pageNumber: number,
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

    page.cleanup();
    return (canvas as Canvas).toBuffer("image/png");
  } finally {
    await doc.destroy();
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

    page.cleanup();
    return (cropCanvas as Canvas).toBuffer("image/png");
  } finally {
    await doc.destroy();
  }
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
