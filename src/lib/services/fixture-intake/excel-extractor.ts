import { readFile } from "node:fs/promises";

import { canonicalFieldFromHeader } from "@/schemas/fixtureScheduleColumns";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import type {
  DetectedTable,
  DocumentFileInput,
  ExcelExtractionUnit,
  ExcelSheetUnit,
} from "@/lib/services/fixture-intake/types";
import { extractContactsFromExcelText } from "@/lib/services/fixture-intake/contact-extract";

/**
 * Excel intake abstraction.
 * Supports CSV/TSV without extra dependencies.
 * XLSX requires a future parser hook (SheetJS / ExcelJS) — see README.
 */
export async function extractExcelDocument(
  file: DocumentFileInput
): Promise<ExcelExtractionUnit> {
  const text = await readTextContent(file);
  const lower = file.filename.toLowerCase();

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    return extractXlsxStub(file, text);
  }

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

function extractXlsxStub(file: DocumentFileInput, _text: string): ExcelExtractionUnit {
  return {
    fileId: file.id,
    filename: file.filename,
    sheets: [],
    detectedTables: [],
    contacts: [],
  };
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
        /\b(tag|type|mark|manufacturer|mfr|model|catalog|description|qty|quantity)\b/i.test(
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
  if (/^cat\.?\s*#|^cat\.?\s*no|^catalog|^part|^order\s*code/.test(lower)) return "model";
  if (/^fixture|^luminaire|^device/.test(lower)) return "description";
  if (/^remarks|^notes|^comment/.test(lower)) return "remarks";
  if (/^finish|^color/.test(lower)) return "finish";
  if (/^cri/.test(lower)) return "cri";
  if (/^cct|^color\s*temp/.test(lower)) return "colorTemp";
  if (/^location|^room|^area/.test(lower)) return "roomOrArea";
  return null;
}
