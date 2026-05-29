import { scorePageForLightingFixtureSchedule } from "@/lib/services/fixtureSchedulePdf.service";
import { extractScheduleProductImageBuffersFromPdfBytes } from "@/lib/services/fixtureSchedulePdfImages.service";
import type { FixtureCandidate, PdfExtractionUnit } from "@/lib/services/fixture-intake/types";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

function schedulePageNumbersFromPdfUnit(pdfUnit: PdfExtractionUnit): number[] {
  const scored = pdfUnit.pages
    .filter((page) => scorePageForLightingFixtureSchedule(page.text) >= 4)
    .map((page) => page.pageNumber);
  if (scored.length > 0) return scored;
  return pdfUnit.pages.map((page) => page.pageNumber);
}

function tagEntriesFromCandidates(candidates: FixtureCandidate[]) {
  return candidates
    .filter((candidate) => candidate.tag?.trim())
    .map((candidate) => ({
      tag: candidate.tag!.trim().toUpperCase(),
      sourcePageNumbers: [
        ...new Set(
          candidate.evidence
            .map((item) => item.pageNumber)
            .filter((page): page is number => typeof page === "number" && page > 0)
        ),
      ],
    }));
}

/** Pull embedded TYPE-column / symbol images from the schedule PDF onto each fixture row. */
export async function attachScheduleProductImagesToCandidates(
  candidates: FixtureCandidate[],
  pdfBytes: Uint8Array,
  pdfUnit: PdfExtractionUnit
): Promise<{ candidates: FixtureCandidate[]; attached: number }> {
  const entries = tagEntriesFromCandidates(candidates);
  if (entries.length === 0) {
    return { candidates, attached: 0 };
  }

  const buffersByTag = await extractScheduleProductImageBuffersFromPdfBytes(
    pdfBytes,
    entries,
    schedulePageNumbersFromPdfUnit(pdfUnit)
  );

  let attached = 0;
  const next = candidates.map((candidate) => {
    const tag = candidate.tag?.trim().toUpperCase();
    if (!tag) return candidate;
    const png = buffersByTag.get(tag)?.[0];
    if (!png) return candidate;
    attached += 1;
    return {
      ...candidate,
      scheduleProductImagePng: png,
    };
  });

  return { candidates: next, attached };
}

/** Load a persisted schedule product image for spec search reverse-image lookup. */
export async function loadFixtureReferenceImagePng(input: {
  fixture: SpecSearchInput;
  scheduleProductImageFileId?: string | null;
  pdfBytes?: Uint8Array;
  loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
}): Promise<Buffer | null> {
  if (input.scheduleProductImageFileId && input.loadFileBytes) {
    const fromFile = await input.loadFileBytes(
      input.fixture.fixtureId,
      input.scheduleProductImageFileId
    );
    if (fromFile?.length) return fromFile;
  }

  if (input.fixture.referenceImagePng?.length) {
    return Buffer.from(input.fixture.referenceImagePng);
  }

  if (input.pdfBytes) {
    const { extractFixtureReferenceImagePngFromHighlight } = await import(
      "@/lib/services/fixture-intake/intake-schedule-image.service"
    );
    return extractFixtureReferenceImagePngFromHighlight({
      fixture: input.fixture,
      pdfBytes: input.pdfBytes,
    });
  }

  return null;
}

/** Fallback crop from evidence highlight when no TYPE-column image was found. */
export async function extractFixtureReferenceImagePngFromHighlight(input: {
  fixture: SpecSearchInput;
  pdfBytes: Uint8Array;
}): Promise<Buffer | null> {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const { renderPdfPageFromBytes } = await import(
    "@/lib/services/fixtureScheduleAgent/pdfPageRender.service"
  );

  let highlightTarget: { pageNumber: number; highlight: { x: number; y: number; width: number; height: number } } | null =
    null;
  for (const item of input.fixture.intakeEvidence ?? []) {
    if (!item.highlight || !item.pageNumber) continue;
    if (item.highlight.width < 0.04 || item.highlight.height < 0.04) continue;
    highlightTarget = { pageNumber: item.pageNumber, highlight: item.highlight };
    break;
  }
  if (!highlightTarget) return null;

  try {
    const pagePng = await renderPdfPageFromBytes(
      input.pdfBytes,
      highlightTarget.pageNumber,
      { dpi: 150, maxPixelWidth: 1400 }
    );
    const img = await loadImage(Buffer.from(pagePng));
    const x = Math.max(0, Math.floor(highlightTarget.highlight.x * img.width));
    const y = Math.max(0, Math.floor(highlightTarget.highlight.y * img.height));
    const w = Math.min(
      Math.ceil(highlightTarget.highlight.width * img.width),
      img.width - x
    );
    const h = Math.min(
      Math.ceil(highlightTarget.highlight.height * img.height),
      img.height - y
    );
    if (w < 24 || h < 24) return null;
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
    return canvas.toBuffer("image/png");
  } catch {
    return null;
  }
}

/** @deprecated Use loadFixtureReferenceImagePng */
export async function extractFixtureReferenceImagePng(input: {
  fixture: SpecSearchInput;
  pdfBytes: Uint8Array;
}): Promise<Buffer | null> {
  return extractFixtureReferenceImagePngFromHighlight(input);
}
