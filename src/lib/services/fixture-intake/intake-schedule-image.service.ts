import { scorePageForLightingFixtureSchedule } from "@/lib/services/fixtureSchedulePdf.service";
import {
  extractScheduleProductImageBuffersFromPdfBytes,
  isLikelyFixtureProductReferenceImage,
} from "@/lib/services/fixtureSchedulePdfImages.service";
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
  loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
}): Promise<Buffer | null> {
  if (input.scheduleProductImageFileId && input.loadFileBytes) {
    const fromFile = await input.loadFileBytes(
      input.fixture.fixtureId,
      input.scheduleProductImageFileId
    );
    if (fromFile?.length && (await isLikelyFixtureProductReferenceImage(fromFile))) {
      return fromFile;
    }
  }

  if (input.fixture.referenceImagePng?.length) {
    const reference = Buffer.from(input.fixture.referenceImagePng);
    if (await isLikelyFixtureProductReferenceImage(reference)) return reference;
  }

  return null;
}
