/**
 * Load PDF text items + table TSV for a set of pages — used by Survey + Read
 * to compute zones and gather text evidence.
 *
 * Text item positions are returned in VIEWPORT (canvas / rendered-image)
 * coordinates with y-DOWN orientation, so they line up with the rendered PNGs
 * the vision model sees. This handles rotated PDFs correctly — e.g. an A3
 * landscape schedule stored as portrait+rotate90 ends up with items at the
 * same x positions they appear on screen.
 *
 * `tableTsv` is still computed from the raw (unrotated) PDF text items so
 * the existing deterministic table parser keeps working unchanged.
 */

import type {
  PdfPageRenderCache,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { pageTextItemsToTsv } from "@/lib/services/fixtureSchedulePdf.service";
import type { PdfPageItems, PdfTextItem } from "@/lib/services/fixtureScheduleAgent/zones";

type RawPdfItem = {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
};

/** Apply a 6-element affine transform [a, b, c, d, e, f] to a point (x, y). */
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
  return {
    x: a * x + c * y + e,
    y: b * x + d * y + f,
  };
}

/** Width / height after rotation may need swapping when the transform rotates. */
function rotateDimensions(
  width: number | undefined,
  height: number | undefined,
  transform: number[]
): { width?: number; height?: number } {
  // For a rotation that maps x→y axes (transform[0] ≈ 0, transform[1] ≠ 0), swap.
  const a = transform[0] ?? 1;
  const b = transform[1] ?? 0;
  const swapped = Math.abs(a) < 0.0001 && Math.abs(b) > 0.0001;
  return swapped ? { width: height, height: width } : { width, height };
}

export type PageItemsAndTsv = PdfPageItems & {
  tableTsv: string;
};

/** Load every text item + TSV for a set of pages. */
export async function loadPdfPageItems(
  storedPath: string,
  pageNumbers: number[],
  cache: PdfPageRenderCache
): Promise<PageItemsAndTsv[]> {
  const out: PageItemsAndTsv[] = [];
  for (const pageNumber of pageNumbers) {
    const page = await cache.getPage(storedPath, pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const rawItems = textContent.items as RawPdfItem[];

    const items: PdfTextItem[] = [];
    for (const raw of rawItems) {
      const str = raw.str?.trim();
      if (!str) continue;
      const t = raw.transform;
      if (!t || t.length < 6) continue;

      // Transform user-space (y-UP) → viewport-space (y-DOWN). This aligns
      // text item positions with the rendered PNG's pixel grid.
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

    // TSV uses raw (untransformed) items so the deterministic table parser
    // (which has its own y-UP sorting) keeps working.
    const tableTsv = pageTextItemsToTsv(
      rawItems.map((it) => ({
        str: it.str,
        transform: it.transform,
      }))
    );

    out.push({
      pageNumber,
      widthUserUnits: viewport.width,
      heightUserUnits: viewport.height,
      items,
      tableTsv,
    });
  }
  return out;
}
