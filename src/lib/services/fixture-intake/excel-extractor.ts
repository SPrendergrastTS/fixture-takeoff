import { readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

import {
  canonicalExtraFieldKey,
  canonicalFieldFromHeader,
} from "@/schemas/fixtureScheduleColumns";
import type {
  DetectedTable,
  DocumentFileInput,
  ExcelExtractionUnit,
  ExcelSheetUnit,
} from "@/lib/services/fixture-intake/types";
import { extractContactsFromExcelText } from "@/lib/services/fixture-intake/contact-extract";

/**
 * Excel intake abstraction.
 * Supports CSV/TSV and basic XLSX worksheet text without extra dependencies.
 */
export async function extractExcelDocument(
  file: DocumentFileInput
): Promise<ExcelExtractionUnit> {
  const lower = file.filename.toLowerCase();

  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm")) {
    return extractXlsxDocument(file);
  }

  const text = await readTextContent(file);
  const sheets = parseDelimitedSheets(text, file.filename);
  const detectedTables = detectScheduleTables(file, sheets);
  const contacts = extractContactsFromExcelText(file, text);

  return {
    fileId: file.id,
    filename: file.filename,
    sheets,
    detectedTables,
    contacts,
  };
}

async function readBinaryContent(file: DocumentFileInput): Promise<Buffer> {
  if (file.content) return Buffer.from(file.content);
  if (file.localPath) return readFile(file.localPath);
  throw new Error(`Excel intake requires content or localPath for file ${file.id}`);
}

async function readTextContent(file: DocumentFileInput): Promise<string> {
  if (file.content) {
    return Buffer.from(file.content).toString("utf8");
  }
  if (file.localPath) {
    return readFile(file.localPath, "utf8");
  }
  throw new Error(`Excel intake requires content or localPath for file ${file.id}`);
}

function parseDelimitedSheets(text: string, filename: string): ExcelSheetUnit[] {
  const delimiter = text.includes("\t") ? "\t" : ",";
  const rows = text
    .split(/\r?\n/)
    .map((line) => splitDelimited(line, delimiter))
    .filter((row) => row.some((cell) => cell.trim()));

  return [{ name: filename.replace(/\.[^.]+$/, ""), rows }];
}

async function extractXlsxDocument(file: DocumentFileInput): Promise<ExcelExtractionUnit> {
  const sheets = parseXlsxSheets(await readBinaryContent(file));
  const detectedTables = detectScheduleTables(file, sheets);
  const text = sheets.flatMap((sheet) => sheet.rows.map((row) => row.join(" "))).join("\n");
  const contacts = extractContactsFromExcelText(file, text);

  return {
    fileId: file.id,
    filename: file.filename,
    sheets,
    detectedTables,
    contacts,
  };
}

function parseXlsxSheets(bytes: Buffer): ExcelSheetUnit[] {
  const entries = readZipEntries(new Uint8Array(bytes));
  const sharedStrings = parseSharedStrings(
    entries.find((entry) => entry.path === "xl/sharedStrings.xml")?.text ?? ""
  );
  const sheetNames = parseWorkbookSheetNames(
    entries.find((entry) => entry.path === "xl/workbook.xml")?.text ?? ""
  );

  return entries
    .filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.path))
    .sort((left, right) => sheetNumber(left.path) - sheetNumber(right.path))
    .map((entry, index) => ({
      name: sheetNames[index] ?? `Sheet ${index + 1}`,
      rows: parseWorksheetRows(entry.text, sharedStrings),
    }))
    .filter((sheet) => sheet.rows.some((row) => row.some((cell) => cell.trim())));
}

function parseSharedStrings(xml: string): string[] {
  return xml.match(/<si[\s\S]*?<\/si>/g)?.map((item) => {
    const parts = [...item.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((match) =>
      decodeXmlText(match[1] ?? "")
    );
    return parts.join("").trim();
  }) ?? [];
}

function parseWorkbookSheetNames(xml: string): string[] {
  return [...xml.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)]
    .map((match) => decodeXmlText(match[1] ?? "").trim())
    .filter(Boolean);
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>[\s\S]*?<\/row>/g)) {
    const rowXml = rowMatch[0];
    const row: string[] = [];
    for (const cellMatch of rowXml.matchAll(/<c\b[^>]*(?:>[\s\S]*?<\/c>|\/>)/g)) {
      const cellXml = cellMatch[0];
      const ref = /\br="([^"]+)"/.exec(cellXml)?.[1] ?? "";
      row[xlsxColumnIndex(ref)] = xlsxCellText(cellXml, sharedStrings);
    }
    rows.push(row.map((cell) => cell ?? ""));
  }
  return rows;
}

function xlsxCellText(cellXml: string, sharedStrings: string[]): string {
  const type = /\bt="([^"]+)"/.exec(cellXml)?.[1] ?? "";
  if (type === "s") {
    const index = Number.parseInt(textBetween(cellXml, "v"), 10);
    return Number.isFinite(index) ? sharedStrings[index]?.trim() ?? "" : "";
  }
  const inline = [...cellXml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
    .map((match) => decodeXmlText(match[1] ?? ""))
    .join("")
    .trim();
  if (inline) return inline;
  return decodeXmlText(textBetween(cellXml, "v")).trim();
}

function textBetween(xml: string, tagName: string): string {
  const match = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`).exec(xml);
  return match?.[1] ?? "";
}

function xlsxColumnIndex(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase() ?? "A";
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return Math.max(0, index - 1);
}

function sheetNumber(path: string): number {
  return Number.parseInt(/sheet(\d+)\.xml$/i.exec(path)?.[1] ?? "", 10) || 0;
}

function splitDelimited(line: string, delimiter: string): string[] {
  if (delimiter !== ",") {
    return line.split(delimiter).map((c) => c.trim());
  }
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current.trim());
  return out;
}

function readZipEntries(bytes: Uint8Array): Array<{ path: string; text: string }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEndOfCentralDirectory(bytes, view);
  if (eocdOffset < 0) return [];

  const entryCount = Math.min(view.getUint16(eocdOffset + 10, true), 2_000);
  const directorySize = view.getUint32(eocdOffset + 12, true);
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  if (directoryOffset + directorySize > bytes.byteLength) return [];

  const files: Array<{ path: string; text: string }> = [];
  let cursor = directoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.byteLength) break;
    if (view.getUint32(cursor, true) !== 0x02014b50) break;

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const filenameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + filenameLength;
    if (nameEnd > bytes.byteLength) break;

    const entryPath = decodeZipEntryName(bytes.subarray(nameStart, nameEnd), flags)
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    cursor = nameEnd + extraLength + commentLength;
    if (!entryPath || entryPath.includes("..") || entryPath.endsWith("/")) continue;

    const entryBytes = inflateZipEntry({
      bytes,
      view,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
      uncompressedSize,
    });
    if (!entryBytes?.byteLength) continue;
    files.push({ path: entryPath, text: Buffer.from(entryBytes).toString("utf8") });
  }

  return files;
}

function inflateZipEntry({
  bytes,
  view,
  compressionMethod,
  compressedSize,
  localHeaderOffset,
  uncompressedSize,
}: {
  bytes: Uint8Array;
  view: DataView;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
  uncompressedSize: number;
}): Uint8Array | null {
  if (localHeaderOffset + 30 > bytes.byteLength) return null;
  if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return null;

  const filenameLength = view.getUint16(localHeaderOffset + 26, true);
  const extraLength = view.getUint16(localHeaderOffset + 28, true);
  const dataStart = localHeaderOffset + 30 + filenameLength + extraLength;
  const dataEnd = dataStart + compressedSize;
  if (dataEnd > bytes.byteLength) return null;

  const compressedBytes = bytes.subarray(dataStart, dataEnd);
  if (compressionMethod === 0) return compressedBytes;
  if (compressionMethod !== 8) return null;

  const inflated = inflateRawSync(compressedBytes);
  if (uncompressedSize > 0 && inflated.byteLength !== uncompressedSize) return null;
  return inflated;
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.byteLength - 65_557);
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  return -1;
}

function decodeZipEntryName(bytes: Uint8Array, flags: number): string {
  const decoder = new TextDecoder(flags & 0x0800 ? "utf-8" : "utf-8", { fatal: false });
  return decoder.decode(bytes);
}

function decodeXmlText(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function detectScheduleTables(
  file: DocumentFileInput,
  sheets: ExcelSheetUnit[]
): DetectedTable[] {
  const tables: DetectedTable[] = [];
  for (const sheet of sheets) {
    if (sheet.rows.length < 2) continue;
    let headerIndex = -1;
    for (let i = 0; i < Math.min(sheet.rows.length, 20); i += 1) {
      const joined = sheet.rows[i]!.join(" ");
      if (
        /\b(tag|type|mark|manufacturer|mfr|model|catalog|description|qty|quantity|price|cost|lead|delivery|alternate|substitution|total)\b/i.test(
          joined
        )
      ) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) continue;
    const headers = sheet.rows[headerIndex]!.map((h) => h.trim());
    const rows = sheet.rows.slice(headerIndex + 1).filter((r) => r.some((c) => c.trim()));
    tables.push({
      sourceFileId: file.id,
      sheetName: sheet.name,
      headerRowIndex: headerIndex,
      headers,
      rows,
    });
  }
  return tables;
}

/** Map header label to canonical field name for candidate detection. */
export function mapHeaderToField(header: string): string | null {
  const canonical = canonicalFieldFromHeader(header);
  if (canonical) return canonical;
  const lower = header.trim().toLowerCase();
  const extra = canonicalExtraFieldKey(header);

  switch (extra) {
    case "Beam":
      return "beamAngle";
    case "Certifications":
      return "certifications";
    case "CRI":
      return "cri";
    case "Cut out required":
      return "cutOutRequired";
    case "Depth":
      return "depth";
    case "Diameter":
      return "diameter";
    case "Dimensions":
      return "dimensions";
    case "Efficacy":
      return "efficacy";
    case "Finish":
      return "finish";
    case "Height":
      return "height";
    case "IP":
      return "environmentRating";
    case "Recess depth":
      return "recessDepth";
    case "Spike length":
      return "spikeLength";
    case "Weight":
      return "weight";
    case "Width":
      return "width";
    default:
      break;
  }

  if (
    /^cat\.?\s*#|^cat\.?\s*no|^catalog|^part|^order\s*code|^product\s*code|^sku$|^ic\s*code|^item\s*(?:code|ref(?:erence)?|part)\b/.test(
      lower
    )
  ) {
    return "model";
  }
  if (/^fixture|^luminaire|^device/.test(lower)) return "description";
  if (/^remarks|^notes|^comment/.test(lower)) return "remarks";
  if (/^accessor(?:y|ies)|^acessor(?:y|ies)/.test(lower)) return "accessories";
  if (/^control/.test(lower)) return "control";
  if (/^distribution|^light\s*distribution|^optic|^optics/.test(lower)) {
    return "distribution";
  }
  if (/^emergency/.test(lower)) return "emergency";
  if (/^finish|^color/.test(lower)) return "finish";
  if (/^lens/.test(lower)) return "lens";
  if (/^cri/.test(lower)) return "cri";
  if (/^cct|^color\s*temp/.test(lower)) return "colorTemp";
  if (/^size/.test(lower)) return "size";
  if (/^location|^room|^area/.test(lower)) return "roomOrArea";
  if (/^(bidder|vendor|supplier)(\s+name|\s+company)?$|^bid\s*company$/.test(lower)) {
    return "bidderCompany";
  }
  if (/^(bidder|vendor|supplier|bid)\s+contact/.test(lower)) return "bidderContact";
  if (/^(bid|quote|quotation|proposal|submitted)\s+date|^bid\s+timestamp/.test(lower)) {
    return "bidTimestamp";
  }
  if (
    /^unit\s*(price|cost|rate|net)|^line\s*item$|^price\s*ea|^each|^ea\.?$|^rate$|^sell$|^net\s*price/.test(
      lower
    )
  ) {
    return "bidUnitPrice";
  }
  if (/^(tax|vat|sales\s*tax)\b/.test(lower)) return "bidTax";
  if (
    /^extended|^ext\.?\s*(price|cost|amount)|^line\s*(total|amount|price|cost)|^total\s*(price|cost|amount)?|^amount|^net\s*amount|^value$/.test(
      lower
    )
  ) {
    return "bidExtendedPrice";
  }
  if (/^lead|^delivery|^ship|^availability/.test(lower)) return "bidLeadTime";
  if (/^alternate|^alt\.?|^substitution|^substitute|^basis\s*of\s*design/.test(lower)) {
    return "bidAlternate";
  }
  if (/^scope|^clarification|^exclusion/.test(lower)) return "bidNotes";
  return null;
}
