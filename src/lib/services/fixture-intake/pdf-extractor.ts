import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import type {
  DetectedTable,
  DocumentFileInput,
  FixtureContact,
  PdfExtractionUnit,
  PdfPageText,
} from "@/lib/services/fixture-intake/types";
import {
  ensurePdfJsWorkerSrc,
  pageTextItemsToTsv,
  scorePageForLightingFixtureSchedule,
  toPdfUint8Array,
} from "@/lib/services/fixtureSchedulePdf.service";

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

const MIN_SCHEDULE_PAGE_SCORE = 4;
const MAX_PDF_PAGES = 200;

export async function extractPdfDocument(
  file: DocumentFileInput
): Promise<PdfExtractionUnit> {
  const bytes = await readFileBytes(file);
  const pages = await loadPdfPages(bytes);
  const schedulePages = pages.filter(
    (page) => scorePageForLightingFixtureSchedule(page.text) >= MIN_SCHEDULE_PAGE_SCORE
  );
  const tableSourcePages = schedulePages.length > 0 ? schedulePages : pages;
  const detectedTables = detectTablesFromPages(file, tableSourcePages);
  const contacts = extractContactsFromPages(file, pages);

  return {
    fileId: file.id,
    filename: file.filename,
    pages,
    detectedTables,
    imageCandidates: pages.map((p) => ({
      pageNumber: p.pageNumber,
      note: "TODO: vision/OCR crop for fixture symbols and sketches",
    })),
    contacts,
    ocrPending: pages.some((p) => p.text.trim().length < 40),
  };
}

async function readFileBytes(file: DocumentFileInput): Promise<Uint8Array> {
  if (file.content) {
    return toPdfUint8Array(file.content);
  }
  if (file.localPath) {
    const buf = await readFile(file.localPath);
    return toPdfUint8Array(buf);
  }
  throw new Error(`PDF intake requires content or localPath for file ${file.id}`);
}

async function loadPdfPages(bytes: Uint8Array): Promise<PdfPageText[]> {
  ensurePdfJsWorkerSrc();

  const doc = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  const pageCount = Math.min(doc.numPages, MAX_PDF_PAGES);
  const pages: PdfPageText[] = [];

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const tableTsv = pageTextItemsToTsv(
      textContent.items as Array<{ str?: string; transform?: number[] }>
    );
    const text = tableTsv.replace(/\t/g, " ").replace(/\s+/g, " ").trim();
    pages.push({ pageNumber, text, tableTsv });
  }

  await doc.destroy();
  return pages;
}

function detectTablesFromPages(
  file: DocumentFileInput,
  pages: PdfPageText[]
): DetectedTable[] {
  const tables: DetectedTable[] = [];

  for (const page of pages) {
    const lines = page.tableTsv
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    let headerIndex = -1;
    for (let i = 0; i < Math.min(lines.length, 30); i += 1) {
      if (
        /\b(type|tag|mark|manufacturer|mfr|model|catalog|description|qty|quantity|fixture)\b/i.test(
          lines[i]!
        )
      ) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) continue;

    const headers = splitRow(lines[headerIndex]!);
    if (headers.length < 3) continue;

    const rows = lines
      .slice(headerIndex + 1)
      .map(splitRow)
      .filter((row) => row.some((cell) => cell.trim()));

    if (rows.length === 0) continue;

    tables.push({
      sourceFileId: file.id,
      pageNumber: page.pageNumber,
      headerRowIndex: headerIndex,
      headers,
      rows,
    });
  }

  return tables;
}

function splitRow(line: string): string[] {
  if (line.includes("\t")) {
    return line.split("\t").map((cell) => cell.trim()).filter(Boolean);
  }
  return line
    .split(/\s{2,}/)
    .map((cell) => cell.trim())
    .filter(Boolean);
}

function extractContactsFromPages(
  file: DocumentFileInput,
  pages: PdfPageText[]
): FixtureContact[] {
  const text = pages.map((page) => page.text).join("\n");
  return extractContactsFromText(file, text);
}

function extractContactsFromText(
  file: DocumentFileInput,
  text: string
): FixtureContact[] {
  const contacts: FixtureContact[] = [];
  const emails = [...new Set(text.match(EMAIL_RE) ?? [])];
  for (const email of emails.slice(0, 12)) {
    const domain = email.split("@")[1]?.toLowerCase() ?? "";
    const evidence = appendEvidence([], {
      field: "contact.email",
      value: email,
      sourceFileId: file.id,
      sourceFileName: file.filename,
      evidenceText: email,
      confidence: 0.75,
    });
    contacts.push({
      email,
      domain,
      roleGuess: guessContactRole(domain),
      confidence: 0.7,
      evidence,
    });
  }

  const phones = [...new Set(text.match(PHONE_RE) ?? [])];
  for (const phone of phones.slice(0, 8)) {
    contacts.push({
      phone,
      roleGuess: "unknown",
      confidence: 0.55,
      evidence: appendEvidence([], {
        field: "contact.phone",
        value: phone,
        sourceFileId: file.id,
        sourceFileName: file.filename,
        evidenceText: phone,
        confidence: 0.55,
      }),
    });
  }
  return contacts;
}

function guessContactRole(domain: string): FixtureContact["roleGuess"] {
  if (!domain) return "unknown";
  if (/acuitybrands|lithonia|peerless|gotham|holophane|marklighting|invue|healthcarelighting/i.test(domain)) {
    return "manufacturer";
  }
  if (/rep|sales|agency|lighting/i.test(domain)) return "rep";
  if (/supply|electric|distributor|wholesale/i.test(domain)) return "distributor";
  return "unknown";
}

export { pageTextItemsToTsv };
