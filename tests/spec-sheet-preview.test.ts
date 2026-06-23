import { beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import {
  findBestOrderingGuidePreviewTarget,
  loadPdfPageViewportItems,
} from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import {
  ensurePdfJsWorkerSrc,
  renderPdfPageRegionFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";

const WEEF_PREVIEW_FIXTURE_PATH = firstExistingPath([
  "tests/fixtures/spec-sheets/we-ef-flc220-led.pdf",
  "storage/fixture-intake/fixture-files/L1-139-2512-ocqr49/spec-sheet-55b21b1e7ba673846462222d.pdf",
  "storage/fixture-intake/fixture-files/L1-139-2512-b8hy2l/spec-sheet-f00533a24445b4161dd8bbc9.pdf",
]);

const ZERO_PREVIEW_FIXTURE_PATH = firstExistingPath([
  "tests/fixtures/spec-sheets/zero-cityglobe-wall.pdf",
  "storage/fixture-intake/fixture-files/L2-12007306D30-f1qdg3/spec-sheet-0fdaf583bdac02f97acf5c34.pdf",
]);

const weEfIt = WEEF_PREVIEW_FIXTURE_PATH ? it : it.skip;
const zeroIt = ZERO_PREVIEW_FIXTURE_PATH ? it : it.skip;

describe("spec sheet preview crop", () => {
  beforeAll(() => {
    ensurePdfJsWorkerSrc();
  });

  weEfIt("auto-detects WE-EF FLC220 configurations page", async () => {
    const bytes = await loadFixtureBytes(WEEF_PREVIEW_FIXTURE_PATH!);
    const target = await findBestOrderingGuidePreviewTarget(bytes);
    expect(target?.pageNumber).toBe(5);
    expect(target?.cropRect).toBeTruthy();
  }, 30_000);

  weEfIt("renders WE-EF ordering guide crop for detected page", async () => {
    const bytes = await loadFixtureBytes(WEEF_PREVIEW_FIXTURE_PATH!);
    const target = await findBestOrderingGuidePreviewTarget(bytes);
    expect(target).toBeTruthy();

    const png = await renderPdfPageRegionFromBytes(bytes, target!.pageNumber, target!.cropRect, {
      dpi: 150,
      maxPixelWidth: 1400,
    });

    expect(png.byteLength).toBeGreaterThan(1000);
  }, 30_000);

  weEfIt("loads page text before destroying the PDF document", async () => {
    const bytes = await loadFixtureBytes(WEEF_PREVIEW_FIXTURE_PATH!);
    const { items } = await loadPdfPageViewportItems(bytes, 5);

    expect(items.some((item) => /configurations/i.test(item.str))).toBe(true);
  }, 30_000);

  zeroIt("keeps Zero Lighting model-table evidence on the explicit product specification page", async () => {
    const bytes = await loadFixtureBytes(ZERO_PREVIEW_FIXTURE_PATH!);
    const target = await findBestOrderingGuidePreviewTarget(bytes, 4);

    expect(target?.pageNumber).toBe(4);

    const { items } = await loadPdfPageViewportItems(bytes, target!.pageNumber);
    expect(items.some((item) => /PRODUCT SPECIFICATION/i.test(item.str))).toBe(true);
    expect(items.some((item) => /12007306D30/i.test(item.str))).toBe(true);
  }, 30_000);
});

function firstExistingPath(paths: string[]): string | null {
  return paths.find((candidate) => existsSync(candidate)) ?? null;
}

async function loadFixtureBytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path));
}
