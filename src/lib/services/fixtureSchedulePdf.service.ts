import path from "node:path";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";

import { absolutePathForStoredFile } from "@/lib/services/stored-file.service";

let pdfWorkerConfigured = false;

/** Next.js bundles pdfjs into `.next/server/chunks`; the default `./pdf.worker.mjs` path breaks. */
export function ensurePdfJsWorkerSrc(): void {
  if (pdfWorkerConfigured) return;
  const workerPath = path.join(
    process.cwd(),
    "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
  );
  GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
  pdfWorkerConfigured = true;
}

export type PdfPageInventory = {
  pageCount: number;
  pages: Array<{
    pageNumber: number;
    textSample: string;
    /** Tab-separated rows rebuilt from PDF text positions (for AI table takeoff). */
    tableTsv: string;
    scheduleScore: number;
  }>;
};

type TextFragment = { str: string; x: number; y: number };

/** Group PDF text items into TSV rows using x/y positions (preserves table structure). */
export function pageTextItemsToTsv(
  items: Array<{ str?: string; transform?: number[] }>
): string {
  const fragments: TextFragment[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || !("str" in item)) continue;
    const str = (item as { str: string }).str?.trim();
    if (!str) continue;
    const t = (item as { transform?: number[] }).transform;
    if (!t || t.length < 6) continue;
    fragments.push({ str, x: t[4]!, y: t[5]! });
  }
  if (fragments.length === 0) return "";

  const yTolerance = 3;
  const sorted = [...fragments].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: TextFragment[][] = [];
  for (const frag of sorted) {
    const line = lines.find((row) => Math.abs(row[0]!.y - frag.y) <= yTolerance);
    if (line) line.push(frag);
    else lines.push([frag]);
  }

  const rowStrings: string[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let row = "";
    for (let i = 0; i < line.length; i++) {
      const part = line[i]!;
      if (i > 0) {
        const gap = part.x - line[i - 1]!.x;
        row += gap > 18 ? "\t" : " ";
      }
      row += part.str;
    }
    const trimmed = row.trim();
    if (trimmed.length > 0) rowStrings.push(trimmed);
  }

  return rowStrings.join("\n");
}

const LIGHTING_SCHEDULE_TITLE =
  /\b(light(ing)?\s+fixture(?:\s*(?:&|and)\s*control)?\s+schedule|lighting\s+fixture\s*&|luminaire\s+schedule|lighting\s+schedule|electrical\s+lighting)\b/i;

const LIGHTING_TABLE_SIGNALS =
  /\b(luminaire|lamp|led|watt|wattage|lumen|lumens|cct|kelvin|ballast|driver|mounting|pendant|downlight|recessed|voltage|dimming|manufacturer|catalog)\b/i;

const LIGHTING_MFR_SIGNALS =
  /\b(peerless|gotham|finelite|lithonia|acuity|cooper|prescolite|mark\s+lighting|usa\s+illumination)\b/i;

const TABLE_COLUMN_SIGNALS =
  /\b(type|description|manufacturer|model|load|lamp|qty|quantity|mounting)\b/i;

/** Pages that are door/window/glazing schedules — deprioritize unless lighting table signals present. */
const NON_LIGHTING_SCHEDULE_TITLE =
  /\b(glazing\s+schedule|window\s+schedule|door\s+schedule|finish\s+schedule|hardware\s+schedule|storefront|curtain\s+wall)\b/i;

const MAX_PAGES_INVENTORY = 200;
/** Per-page text sent to extraction (head + tail so bottom tables are not lost). */
export const MAX_TEXT_PER_PAGE = 24_000;

/** Keep beginning and end of long sheets — fixture tables are often at the bottom. */
export function buildPageTextSample(fullText: string, maxLen = MAX_TEXT_PER_PAGE): string {
  const normalized = fullText.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) return normalized;
  const marker = " … ";
  const budget = maxLen - marker.length;
  const headLen = Math.floor(budget * 0.4);
  const tailLen = budget - headLen;
  return `${normalized.slice(0, headLen)}${marker}${normalized.slice(-tailLen)}`;
}

/** Load PDF bytes from a stored file row and build per-page text samples. */
export async function inventoryPdfPages(storedPath: string): Promise<PdfPageInventory> {
  ensurePdfJsWorkerSrc();

  const absolute = absolutePathForStoredFile(storedPath);
  const bytes = await readFile(absolute);
  const data = toPdfUint8Array(bytes);

  const doc = await getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  const totalPages = doc.numPages;
  const pagesToScan = Math.min(totalPages, MAX_PAGES_INVENTORY);
  const pages: PdfPageInventory["pages"] = [];

  for (let pageNumber = 1; pageNumber <= pagesToScan; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const tableTsv = pageTextItemsToTsv(
      textContent.items as Array<{ str?: string; transform?: number[] }>
    );
    const fullText = tableTsv.replace(/\t/g, " ").replace(/\s+/g, " ").trim();
    const textSample = buildPageTextSample(fullText);
    const scheduleScore = scorePageForLightingFixtureSchedule(fullText);
    pages.push({ pageNumber, textSample, tableTsv, scheduleScore });
  }

  await doc.destroy();

  return { pageCount: totalPages, pages };
}

/** Extra weight when page text looks like a populated fixture table, not a sheet index. */
export function fixtureTableContentBoost(text: string): number {
  let boost = 0;
  if (LIGHTING_MFR_SIGNALS.test(text) && /\bdownlight\b/i.test(text)) boost += 14;
  if (/\bL\d{1,2}[A-Z]\b/.test(text) && LIGHTING_MFR_SIGNALS.test(text)) boost += 8;
  if (/\btype\b/i.test(text) && /\bdescription\b/i.test(text) && LIGHTING_TABLE_SIGNALS.test(text)) {
    boost += 5;
  }
  return boost;
}

export function scorePageForLightingFixtureSchedule(text: string): number {
  if (!text) return 0;

  if (NON_LIGHTING_SCHEDULE_TITLE.test(text) && !LIGHTING_SCHEDULE_TITLE.test(text)) {
    if (!LIGHTING_TABLE_SIGNALS.test(text)) return 0;
  }

  let score = 0;
  if (LIGHTING_SCHEDULE_TITLE.test(text)) score += 12;
  if (/\blighting\b/i.test(text) && /\bfixture\b/i.test(text)) score += 6;
  if (LIGHTING_TABLE_SIGNALS.test(text)) {
    score += Math.min(8, (text.match(LIGHTING_TABLE_SIGNALS) ?? []).length * 2);
  }
  if (TABLE_COLUMN_SIGNALS.test(text) && LIGHTING_TABLE_SIGNALS.test(text)) score += 3;
  if (LIGHTING_MFR_SIGNALS.test(text)) score += 4;
  if (/\bE\d{1,2}\.\d{1,2}\b/.test(text) && /\b(light|lighting|luminaire|fixture)\b/i.test(text)) {
    score += 3;
  }
  if (/\b(type|mark|qty|quantity|catalog)\b/i.test(text)) score += 2;
  if (NON_LIGHTING_SCHEDULE_TITLE.test(text)) score -= 6;
  // Sheet index / cover pages mention schedules but are not takeoff tables.
  if (/\bsheet\s+list\b/i.test(text) && !LIGHTING_MFR_SIGNALS.test(text)) score -= 8;
  score += fixtureTableContentBoost(text);
  return Math.max(0, score);
}

/** Top pages to send to optional LLM classification (keeps token use bounded). */
export function getLightingSchedulePageCandidates(
  pages: PdfPageInventory["pages"],
  maxCandidates = 20
): PdfPageInventory["pages"] {
  return [...pages]
    .sort((a, b) => b.scheduleScore - a.scheduleScore)
    .filter((p) => p.scheduleScore >= 1)
    .slice(0, maxCandidates);
}

/** @deprecated alias */
function scorePageForFixtureSchedule(text: string): number {
  return scorePageForLightingFixtureSchedule(text);
}

function isLightingFixtureSchedulePage(text: string, scheduleScore: number): boolean {
  if (LIGHTING_SCHEDULE_TITLE.test(text)) return true;
  if (
    /\blighting\b/i.test(text) &&
    /\bfixture\b/i.test(text) &&
    LIGHTING_TABLE_SIGNALS.test(text)
  ) {
    return true;
  }
  if (
    /\blighting\s+fixture\b/i.test(text) &&
    /\b(manufacturer|model|mounting|driver|lamp)\b/i.test(text)
  ) {
    return true;
  }
  if (NON_LIGHTING_SCHEDULE_TITLE.test(text) && !LIGHTING_TABLE_SIGNALS.test(text)) {
    return false;
  }
  return scheduleScore >= 4;
}

function sheetIdFromFileName(fileName?: string | null): string | null {
  if (!fileName) return null;
  const m = fileName.match(/\b([EAFP]-?\d{1,2}\.\d{1,2}[A-Z]?)\b/i);
  return m?.[1]?.toUpperCase().replace(/-/g, "") ?? null;
}

/** Pick pages likely to contain an electrical lighting fixture schedule table. */
export function detectSchedulePageNumbers(
  pages: PdfPageInventory["pages"],
  maxPages = 12,
  options?: { fileName?: string | null }
): number[] {
  const sheetHint = sheetIdFromFileName(options?.fileName);

  const ranked = [...pages]
    .map((p) => {
      let score = p.scheduleScore;
      if (sheetHint) {
        const id = sheetHint.replace(".", "\\.");
        const namesThisSheet =
          new RegExp(`\\b${id}\\b`, "i").test(p.textSample) &&
          fixtureTableContentBoost(p.textSample) >= 12;
        if (namesThisSheet) score += 25;
      }
      return { ...p, focusScore: score };
    })
    .filter((p) => isLightingFixtureSchedulePage(p.textSample, p.scheduleScore))
    .sort((a, b) => b.focusScore - a.focusScore);

  const picked = new Set<number>();

  if (ranked[0] && ranked[0].focusScore >= 30) {
    const runnerUp = ranked[1]?.focusScore ?? 0;
    if (ranked[0].focusScore >= runnerUp * 1.75) {
      return [ranked[0].pageNumber];
    }
  }

  if (sheetHint) {
    const id = sheetHint.replace(".", "\\.");
    const re = new RegExp(`\\b${id}\\b`, "i");
    const sheetPages = pages
      .filter((p) => re.test(p.textSample) && fixtureTableContentBoost(p.textSample) >= 12)
      .sort((a, b) => b.scheduleScore - a.scheduleScore);
    if (sheetPages.length === 1) {
      return [sheetPages[0]!.pageNumber];
    }
  }

  for (const p of ranked) {
    if (picked.size >= maxPages) break;
    picked.add(p.pageNumber);
  }

  if (picked.size === 0) {
    const fallback = [...pages]
      .filter((p) => p.scheduleScore > 0 && LIGHTING_TABLE_SIGNALS.test(p.textSample))
      .sort((a, b) => b.scheduleScore - a.scheduleScore)
      .slice(0, Math.min(8, pages.length));
    for (const p of fallback) {
      picked.add(p.pageNumber);
    }
  }

  if (picked.size < 3) {
    for (const p of [...pages].sort((a, b) => b.scheduleScore - a.scheduleScore).slice(0, maxPages)) {
      if (p.scheduleScore >= 2) picked.add(p.pageNumber);
      if (picked.size >= maxPages) break;
    }
  }

  for (const p of pages) {
    if (picked.size >= maxPages) break;
    if (LIGHTING_MFR_SIGNALS.test(p.textSample) && LIGHTING_TABLE_SIGNALS.test(p.textSample)) {
      picked.add(p.pageNumber);
    }
  }

  return [...picked].sort((a, b) => a - b);
}

/** True when heuristic page pick is ambiguous — optional LLM classification helps. */
export const MAX_MANUFACTURER_SPEC_PDF_PAGES = 32;

/** pdf.js rejects Node `Buffer` and may detach the underlying ArrayBuffer — always copy. */
export function toPdfUint8Array(data: Uint8Array | Buffer): Uint8Array {
  return Uint8Array.from(data);
}

/** Extract tabular text from a PDF byte buffer (manufacturer spec sheets). */
export async function extractTextFromPdfBytes(
  bytes: Uint8Array | Buffer,
  options?: { maxPages?: number }
): Promise<string> {
  ensurePdfJsWorkerSrc();
  const data = toPdfUint8Array(bytes);
  const maxPages = Math.min(
    options?.maxPages ?? MAX_MANUFACTURER_SPEC_PDF_PAGES,
    MAX_MANUFACTURER_SPEC_PDF_PAGES
  );

  const doc = await getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  const parts: string[] = [];
  const pageCount = Math.min(doc.numPages, maxPages);

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const tableTsv = pageTextItemsToTsv(
      textContent.items as Array<{ str?: string; transform?: number[] }>
    );
    if (tableTsv.trim()) {
      parts.push(`--- Page ${pageNumber} ---\n${tableTsv}`);
    }
    page.cleanup();
  }

  await doc.destroy();
  return parts.join("\n\n");
}

export function getPageTexts(
  pages: PdfPageInventory["pages"],
  pageNumbers: number[]
): Array<{ pageNumber: number; text: string; tableTsv: string }> {
  const byNum = new Map(pages.map((p) => [p.pageNumber, p]));
  return pageNumbers
    .map((pageNumber) => {
      const page = byNum.get(pageNumber);
      return {
        pageNumber,
        text: page?.textSample ?? "",
        tableTsv: page?.tableTsv ?? "",
      };
    })
    .filter((p) => p.text.length > 0 || p.tableTsv.length > 0);
}
