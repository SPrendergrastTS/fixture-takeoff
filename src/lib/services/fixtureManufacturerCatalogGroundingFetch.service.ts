/**
 * Server-only fetch/PDF helpers for catalog grounding. Kept separate from
 * fixtureManufacturerCatalogGrounding.service.ts so client UI can import the
 * pure sync matchers without pulling pdfjs / stored files / sqlite.
 */

import { catalogDocumentGroundsFixture } from "@/lib/services/fixtureManufacturerCatalogGrounding.service";
import { extractTextFromPdfBytes } from "@/lib/services/fixtureSchedulePdf.service";
import type { FetchedDocument } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  scheduleModelNumber,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const GROUNDING_PDF_TEXT_CAP = 48_000;

/** Extract document text from an already-fetched OEM page/PDF for grounding checks. */
export async function documentTextFromFetched(
  fetched: Extract<FetchedDocument, { kind: "pdf" | "html" }>
): Promise<string> {
  if (fetched.kind === "html") return fetched.html.slice(0, GROUNDING_PDF_TEXT_CAP);
  try {
    return (await extractTextFromPdfBytes(new Uint8Array(fetched.bytes))).slice(
      0,
      GROUNDING_PDF_TEXT_CAP
    );
  } catch {
    return "";
  }
}

/**
 * Before copying a peer/sitemap URL onto another fixture, confirm the fetched
 * document supports this row's catalog code (not merely the same manufacturer).
 */
export async function fetchedDocumentGroundsLine(input: {
  line: Pick<FixtureScheduleLineDraft, "model" | "catalogNumber">;
  resolvedModel?: string | null;
  fetched: FetchedDocument;
}): Promise<boolean> {
  const scheduleModel = scheduleModelNumber(input.line) ?? "";
  if (!scheduleModel.trim() && !input.resolvedModel?.trim()) return true;

  if (input.fetched.kind !== "pdf" && input.fetched.kind !== "html") return false;

  const docText = await documentTextFromFetched(input.fetched);
  return catalogDocumentGroundsFixture({
    scheduleModel,
    resolvedModel: input.resolvedModel,
    urls: [input.fetched.finalUrl],
    textSources: [docText],
  });
}
