import { beforeAll, describe, expect, it } from "vitest";

import {
  findBestOrderingGuidePreviewTarget,
} from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import { fetchDocumentWithCap, normalizeWeEfSpecSheetPdfUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  ensurePdfJsWorkerSrc,
  renderPdfPageRegionFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";

describe("spec sheet preview crop", () => {
  beforeAll(() => {
    ensurePdfJsWorkerSrc();
  });

  it("auto-detects WE-EF FLC220 configurations page", async () => {
    const url = normalizeWeEfSpecSheetPdfUrl(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf"
    );
    expect(url).toBeTruthy();

    const fetched = await fetchDocumentWithCap(url!);
    expect(fetched.kind).toBe("pdf");

    const bytes = Uint8Array.from(fetched.kind === "pdf" ? fetched.bytes : []);
    const target = await findBestOrderingGuidePreviewTarget(bytes);
    expect(target?.pageNumber).toBe(5);
    expect(target?.cropRect).toBeTruthy();
  }, 30_000);

  it("renders WE-EF ordering guide crop for detected page", async () => {
    const url = normalizeWeEfSpecSheetPdfUrl(
      "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf"
    );
    expect(url).toBeTruthy();

    const fetched = await fetchDocumentWithCap(url!);
    expect(fetched.kind).toBe("pdf");

    const bytes = Uint8Array.from(fetched.kind === "pdf" ? fetched.bytes : []);
    const target = await findBestOrderingGuidePreviewTarget(bytes);
    expect(target).toBeTruthy();

    const png = await renderPdfPageRegionFromBytes(bytes, target!.pageNumber, target!.cropRect, {
      dpi: 150,
      maxPixelWidth: 1400,
    });

    expect(png.byteLength).toBeGreaterThan(1000);
  }, 30_000);
});
