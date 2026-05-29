import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { computeTagHighlightFromTextItems } from "@/lib/services/fixture-intake/pdf-page-highlights";
import { ensurePdfJsWorkerSrc } from "@/lib/services/fixtureSchedulePdf.service";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";

describe("BPR schedule highlights", () => {
  it("stacks non-overlapping fixture bands on rotated page 2", async () => {
    ensurePdfJsWorkerSrc();
    const bytes = new Uint8Array(await readFile(BPR_PDF));
    const doc = await getDocument({
      data: bytes,
      useSystemFonts: true,
      disableFontFace: true,
    }).promise;

    const page = await doc.getPage(2);
    const viewport = page.getViewport({ scale: 1 });
    const items = (await page.getTextContent()).items as Array<{
      str?: string;
      transform?: number[];
      width?: number;
    }>;

    const l4b = computeTagHighlightFromTextItems(items, viewport, "L4B")!;
    const l5 = computeTagHighlightFromTextItems(items, viewport, "L5")!;

    page.cleanup();
    await doc.destroy();

    expect(l4b.y + l4b.height).toBeLessThanOrEqual(l5.y + 0.02);
    expect(l4b.width).toBeGreaterThan(0.5);
    expect(l5.width).toBeGreaterThan(0.5);
  });

  it("narrows highlight to matched evidence text on page 1", async () => {
    ensurePdfJsWorkerSrc();
    const bytes = new Uint8Array(await readFile(BPR_PDF));
    const doc = await getDocument({
      data: bytes,
      useSystemFonts: true,
      disableFontFace: true,
    }).promise;

    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const items = (await page.getTextContent()).items as Array<{
      str?: string;
      transform?: number[];
      width?: number;
    }>;

    const full = computeTagHighlightFromTextItems(items, viewport, "L1")!;
    const precise = computeTagHighlightFromTextItems(items, viewport, "L1", [
      "WE-EF",
      "139-2512",
      "FLC220 LED (GP)",
    ])!;

    page.cleanup();
    await doc.destroy();

    expect(precise.width).toBeLessThan(full.width);
    expect(precise.height).toBeLessThanOrEqual(full.height);
  });
});
