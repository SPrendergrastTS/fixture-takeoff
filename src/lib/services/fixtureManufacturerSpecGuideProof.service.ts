/**
 * Capture PNG screenshots of spec sheet ordering-guide pages as verification proof.
 */

import {
  renderPdfPageFromBytes,
  renderPdfPageRegionFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import {
  detectOrderingGuideViewportRect,
  loadPdfPageViewportItems,
} from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import { saveUploadedFile } from "@/lib/services/stored-file.service";

const MAX_GUIDE_PAGES = 3;

/** Rasterize ordering-guide pages from a spec PDF and persist PNG proof artifacts. */
export async function captureSpecOrderingGuideProofs(input: {
  tag: string;
  pdfBytes: Uint8Array;
  pageNumbers: number[];
}): Promise<string[]> {
  const pages = [...new Set(input.pageNumbers.filter((n) => n >= 1))].slice(
    0,
    MAX_GUIDE_PAGES
  );
  if (pages.length === 0) pages.push(1);

  const fileIds: string[] = [];

  for (const pageNumber of pages) {
    try {
      const { items, width, height } = await loadPdfPageViewportItems(
        input.pdfBytes,
        pageNumber
      );
      const cropRect = detectOrderingGuideViewportRect(items, width, height);
      const png = cropRect
        ? await renderPdfPageRegionFromBytes(
            input.pdfBytes,
            pageNumber,
            cropRect,
            { dpi: 150, maxPixelWidth: 1400 }
          )
        : await renderPdfPageFromBytes(input.pdfBytes, pageNumber, {
            dpi: 120,
            maxPixelWidth: 1400,
          });
      const file = await saveUploadedFile({
        originalName: `${input.tag}-mfr-ordering-guide-p${pageNumber}.png`,
        bytes: png,
        mimeType: "image/png",
        sizeBytes: png.length,
      });
      fileIds.push(file.id);
    } catch {
      /* optional — one failed page must not block enrichment */
    }
  }

  return fileIds;
}
