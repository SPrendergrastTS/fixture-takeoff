import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { computeTagHighlightFromTextItems } from "@/lib/services/fixture-intake/pdf-page-highlights";
import { ensurePdfJsWorkerSrc } from "@/lib/services/fixtureSchedulePdf.service";

const PDF = "./storage/filestore/7c32621d-d5df-40dc-829b-8a3567e3aa5e.pdf";

describe("e71 schedule highlights", () => {
  it("highlights one row without spanning mirror tag column", async () => {
    ensurePdfJsWorkerSrc();
    const bytes = new Uint8Array(await readFile(PDF));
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

    const l2a = computeTagHighlightFromTextItems(items, viewport, "L2A")!;
    const l10a = computeTagHighlightFromTextItems(items, viewport, "L10A")!;
    const l11a = computeTagHighlightFromTextItems(items, viewport, "L11A")!;

    page.cleanup();
    await doc.destroy();

    expect(l2a.width).toBeGreaterThan(0.5);
    expect(l10a.width).toBeGreaterThan(0.5);
    expect(l10a.height).toBeLessThan(0.04);
    expect(l11a.width).toBeGreaterThan(0.5);
    expect(l10a.y + l10a.height).toBeLessThanOrEqual(l11a.y + 0.01);
  });
});
