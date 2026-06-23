import { readFile } from "node:fs/promises";

import { classifyDocumentFile } from "@/lib/services/fixture-intake/file-classifier";
import { extractExcelDocument } from "@/lib/services/fixture-intake/excel-extractor";
import { detectFixtureCandidatesFromExtractions } from "@/lib/services/fixture-intake/fixture-candidate-detector";
import { attachScheduleProductImagesToCandidates } from "@/lib/services/fixture-intake/intake-schedule-image.service";
import { enrichCandidatesFromScheduleDescription } from "@/lib/services/fixture-intake/description-enricher";
import { normalizeFixtureCandidates } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { validateFixtureCandidates } from "@/lib/services/fixture-intake/fixture-validator";
import { buildFixtureHandoffPackage } from "@/lib/services/fixture-intake/handoff-builder";
import { runIntakeVisionPipeline } from "@/lib/services/fixture-intake/intake-vision-pipeline";
import {
  detectTablesFromPages,
  extractPdfDocument,
} from "@/lib/services/fixture-intake/pdf-extractor";
import {
  scoreFixtureScheduleOrderSource,
  sortFixtureCandidatesByScheduleOrder,
} from "@/lib/services/fixture-intake/fixture-schedule-ordering.service";
import {
  LITE_OCR_MAX_PAGES_PER_FILE,
  runLitePdfOcr,
} from "@/lib/services/fixture-intake/lite-ocr.service";
import type {
  DocumentClassification,
  DocumentFileInput,
  ExcelExtractionUnit,
  ExtractedDocumentFileContext,
  FixtureCandidate,
  FixtureContact,
  FixtureHandoffPackage,
  PdfExtractionUnit,
  PdfPageText,
} from "@/lib/services/fixture-intake/types";

export type FixtureDocumentIntakeInput = {
  projectId?: string;
  files: DocumentFileInput[];
  onStep?: (step: string) => void | Promise<void>;
  /**
   * Expensive cleanup pass that reads PDF row zones with OpenAI vision.
   * Keep this off for the first intake extraction so users get fast,
   * deterministic rows before choosing any AI cleanup/enrichment.
   */
  useVision?: boolean;
  /** CPU-heavy schedule image cropping; useful for review, not required for first extraction. */
  attachProductImages?: boolean;
};

export async function runFixtureDocumentIntake(
  input: FixtureDocumentIntakeInput
): Promise<FixtureHandoffPackage> {
  const useVision = input.useVision ?? true;
  const attachProductImages = input.attachProductImages ?? true;
  const warnings: string[] = [];
  const pdfUnits: PdfExtractionUnit[] = [];
  const excelUnits: ExcelExtractionUnit[] = [];

  for (const file of input.files) {
    const mime = file.mimeType.toLowerCase();
    const name = file.filename.toLowerCase();
    try {
      if (mime.includes("pdf") || name.endsWith(".pdf")) {
        pdfUnits.push(await extractPdfDocument(file));
        continue;
      }
      if (
        mime.includes("spreadsheet") ||
        mime.includes("excel") ||
        mime.startsWith("text/") ||
        name.endsWith(".csv") ||
        name.endsWith(".tsv") ||
        name.endsWith(".txt") ||
        name.endsWith(".md") ||
        name.endsWith(".xlsx") ||
        name.endsWith(".xlsm")
      ) {
        const unit = await extractExcelDocument(file);
        excelUnits.push(unit);
        continue;
      }
      warnings.push(`Unsupported file type for intake: ${file.filename} (${file.mimeType})`);
    } catch (error) {
      warnings.push(
        `Failed to extract ${file.filename}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  if (pdfUnits.length > 0) {
    warnings.push(
      ...(await applyAutomaticOcrToUnclearPdfPages({
        files: input.files,
        pdfUnits,
        onStep: input.onStep,
      }))
    );
  }

  await input.onStep?.("intake:classify");

  const sourceDocuments = input.files.map((file) => {
    const pdf = pdfUnits.find((u) => u.fileId === file.id);
    const excel = excelUnits.find((u) => u.fileId === file.id);
    return classifyDocumentFile(file, pdf ?? excel);
  });
  const orderedFiles = orderFilesForCandidateDetection(input.files, sourceDocuments);
  const candidateDetectionFiles = filesForCandidateDetection(orderedFiles, sourceDocuments);
  const orderedPdfUnits = orderUnitsByFileOrder(
    pdfUnits.filter((unit) => candidateDetectionFiles.some((file) => file.id === unit.fileId)),
    candidateDetectionFiles,
    (unit) => unit.fileId
  );
  const orderedExcelUnits = orderUnitsByFileOrder(
    excelUnits.filter((unit) => candidateDetectionFiles.some((file) => file.id === unit.fileId)),
    candidateDetectionFiles,
    (unit) => unit.fileId
  );

  await input.onStep?.("intake:extract");

  const rawCandidates = detectFixtureCandidatesFromExtractions({
    files: candidateDetectionFiles,
    pdfUnits: orderedPdfUnits,
    excelUnits: orderedExcelUnits,
  });

  let candidatesForPipeline = rawCandidates;
  if (useVision && pdfUnits.length > 0 && rawCandidates.length > 0) {
    const vision = await runIntakeVisionPipeline({
      files: input.files,
      pdfUnits,
      deterministicCandidates: rawCandidates,
      onStep: input.onStep,
    });
    if (vision.usedVision) {
      candidatesForPipeline = vision.candidates;
      warnings.push(...vision.warnings);
    }
  }

  await input.onStep?.("intake:detect");

  let candidatesWithImages = candidatesForPipeline;
  if (attachProductImages && pdfUnits.length > 0) {
    const pdfUnit =
      selectSchedulePdfUnit(pdfUnits, candidatesForPipeline, input.files, sourceDocuments) ??
      pdfUnits[0]!;
    const pdfFile = input.files.find((file) => file.id === pdfUnit.fileId);
    const pdfBytes = pdfFile?.content
      ? Uint8Array.from(pdfFile.content)
      : null;
    if (pdfBytes) {
      try {
        const attached = await attachScheduleProductImagesToCandidates(
          candidatesForPipeline,
          pdfBytes,
          pdfUnit
        );
        candidatesWithImages = attached.candidates;
        if (attached.attached === 0) {
          warnings.push(
            "No fixture product images could be extracted from the schedule PDF (TYPE column / embedded images)."
          );
        }
      } catch {
        warnings.push("Fixture product image extraction failed for the schedule PDF.");
      }
    }
  }

  const candidates = normalizeFixtureCandidates(
    enrichCandidatesFromScheduleDescription(candidatesWithImages)
  );
  const searchableCandidates = dropBareTagOnlyCandidates(candidates);

  await input.onStep?.("intake:validate");

  const { fixtures, warnings: validationWarnings } =
    validateFixtureCandidates(searchableCandidates);
  const orderedFixtures = sortFixtureCandidatesByScheduleOrder({
    fixtures,
    files: input.files,
    sourceDocuments,
  });
  const globalContacts = collectGlobalContacts(pdfUnits, excelUnits);

  if (fixtures.length === 0) {
    warnings.push(
      "No fixture schedule rows detected. Upload a page with TYPE/Manufacturer/Model columns or a BPR-style fixture card schedule."
    );
  }

  return buildFixtureHandoffPackage({
    projectId: input.projectId,
    sourceDocuments,
    extractedFileContexts: buildExtractedFileContexts(pdfUnits, excelUnits),
    fixtures: orderedFixtures,
    globalContacts,
    warnings: [...warnings, ...validationWarnings],
  });
}

async function applyAutomaticOcrToUnclearPdfPages(input: {
  files: DocumentFileInput[];
  pdfUnits: PdfExtractionUnit[];
  onStep?: (step: string) => void | Promise<void>;
}): Promise<string[]> {
  const warnings: string[] = [];
  const fileById = new Map(input.files.map((file) => [file.id, file]));

  for (const unit of input.pdfUnits) {
    const pageNumbers = automaticOcrPageNumbers(unit);
    if (pageNumbers.length === 0) continue;

    const file = fileById.get(unit.fileId);
    if (!file) continue;

    try {
      await input.onStep?.("intake:ocr");
      const bytes = await documentFileBytes(file);
      const pageResults = await runLitePdfOcr(bytes, pageNumbers);
      const recoveredLineCount = mergeOcrTextIntoPdfUnit(file, unit, pageResults);
      const pageWarnings = pageResults.flatMap((page) => page.warnings);

      if (recoveredLineCount > 0) {
        warnings.push(
          `Automatic OCR recovered ${recoveredLineCount} fixture-relevant text line${recoveredLineCount === 1 ? "" : "s"} from ${file.filename}.`
        );
      }
      warnings.push(...pageWarnings.map((warning) => `${file.filename}: ${warning}`));
    } catch (error) {
      warnings.push(
        `Automatic OCR failed for ${file.filename}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  return warnings;
}

function automaticOcrPageNumbers(unit: PdfExtractionUnit): number[] {
  return unit.pages
    .filter(isUnclearPdfPage)
    .map((page) => page.pageNumber)
    .slice(0, LITE_OCR_MAX_PAGES_PER_FILE);
}

function isUnclearPdfPage(page: PdfPageText): boolean {
  const text = `${page.tableTsv}\n${page.text}`.replace(/\s+/g, "");
  if (text.length < 40) return true;
  const rowCount = page.tableTsv.split(/\n+/).filter((line) => line.trim()).length;
  if (rowCount === 0 && text.length < 120) return true;
  return false;
}

function mergeOcrTextIntoPdfUnit(
  file: DocumentFileInput,
  unit: PdfExtractionUnit,
  pageResults: Array<{ pageNumber: number; lines: string[] }>
): number {
  const ocrByPage = new Map(pageResults.map((page) => [page.pageNumber, page.lines]));
  let recoveredLineCount = 0;

  unit.pages = unit.pages.map((page) => {
    const lines = ocrByPage.get(page.pageNumber) ?? [];
    if (lines.length === 0) return page;

    recoveredLineCount += lines.length;
    const ocrText = lines.join("\n");
    return {
      ...page,
      text: mergeDistinctText(page.text, ocrText),
      tableTsv: mergeDistinctText(page.tableTsv, ocrText),
    };
  });

  if (recoveredLineCount > 0) {
    unit.detectedTables = detectTablesFromPages(file, unit.pages);
    unit.ocrPending = unit.pages.some(isUnclearPdfPage);
  }

  return recoveredLineCount;
}

function mergeDistinctText(existing: string, next: string): string {
  const trimmedExisting = existing.trim();
  const trimmedNext = next.trim();
  if (!trimmedExisting) return trimmedNext;
  if (!trimmedNext) return trimmedExisting;
  if (trimmedExisting.includes(trimmedNext)) return trimmedExisting;
  return `${trimmedExisting}\n${trimmedNext}`;
}

async function documentFileBytes(file: DocumentFileInput): Promise<Buffer> {
  if (file.content) return Buffer.from(file.content);
  if (file.localPath) return readFile(file.localPath);
  throw new Error(`Cannot OCR ${file.filename}; no file content is available.`);
}

function buildExtractedFileContexts(
  pdfUnits: PdfExtractionUnit[],
  excelUnits: ExcelExtractionUnit[]
): ExtractedDocumentFileContext[] {
  return [
    ...pdfUnits.map((unit) => {
      const text = unit.pages
        .map((page) => {
          const pageText = page.tableTsv.trim() || page.text.trim();
          return pageText ? `Page ${page.pageNumber}\n${pageText}` : "";
        })
        .filter(Boolean)
        .join("\n\n");
      const readablePageCount = unit.pages.filter(
        (page) => (page.tableTsv.trim() || page.text.trim()).length >= 8
      ).length;
      return {
        fileId: unit.fileId,
        filename: unit.filename,
        text,
        warnings: unit.ocrPending
          ? ["Some PDF pages have little or no text layer; OCR may be needed for those pages."]
          : [],
        pageCount: unit.pages.length,
        readablePageCount,
      };
    }),
    ...excelUnits.map((unit) => ({
      fileId: unit.fileId,
      filename: unit.filename,
      text: unit.sheets
        .flatMap((sheet) => [
          `Sheet: ${sheet.name}`,
          ...sheet.rows.map((row) => row.map((cell) => cell.trim()).join("\t")),
        ])
        .join("\n"),
      warnings: [],
      pageCount: null,
      readablePageCount: null,
    })),
  ];
}

function orderFilesForCandidateDetection(
  files: DocumentFileInput[],
  sourceDocuments: DocumentClassification[]
): DocumentFileInput[] {
  const classificationByFileId = new Map(sourceDocuments.map((item) => [item.fileId, item]));
  return [...files].sort((left, right) => {
    const leftScore = scoreFixtureScheduleOrderSource({
      file: left,
      classification: classificationByFileId.get(left.id),
      fixtures: [],
    });
    const rightScore = scoreFixtureScheduleOrderSource({
      file: right,
      classification: classificationByFileId.get(right.id),
      fixtures: [],
    });
    return rightScore - leftScore || left.uploadedAt.localeCompare(right.uploadedAt);
  });
}

function filesForCandidateDetection(
  files: DocumentFileInput[],
  sourceDocuments: DocumentClassification[]
): DocumentFileInput[] {
  const classificationByFileId = new Map(sourceDocuments.map((item) => [item.fileId, item]));
  const hasQuote = sourceDocuments.some((item) => item.classification === "quote");
  if (hasQuote) {
    const quoteFocused = files.filter((file) => {
      const classification = classificationByFileId.get(file.id)?.classification;
      return classification === "quote" || isTextOrTabularBidFile(file);
    });
    if (quoteFocused.length > 0) return quoteFocused;
  }

  const filtered = files.filter((file) => {
    const classification = classificationByFileId.get(file.id)?.classification;
    if (classification !== "catalog" && classification !== "spec_book" && classification !== "submittal") {
      return true;
    }
    return scoreFixtureScheduleOrderSource({
      file,
      classification: classificationByFileId.get(file.id),
      fixtures: [],
    }) >= 50;
  });
  return filtered.length > 0 ? filtered : files;
}

function isTextOrTabularBidFile(file: DocumentFileInput): boolean {
  const name = file.filename.toLowerCase();
  const mime = file.mimeType.toLowerCase();
  return (
    mime.startsWith("text/") ||
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    name.endsWith(".csv") ||
    name.endsWith(".tsv") ||
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    name.endsWith(".xlsx") ||
    name.endsWith(".xlsm")
  );
}

function orderUnitsByFileOrder<T>(
  units: T[],
  files: DocumentFileInput[],
  fileIdForUnit: (unit: T) => string
): T[] {
  const order = new Map(files.map((file, index) => [file.id, index]));
  return [...units].sort(
    (left, right) =>
      (order.get(fileIdForUnit(left)) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(fileIdForUnit(right)) ?? Number.MAX_SAFE_INTEGER)
  );
}

function dropBareTagOnlyCandidates(candidates: FixtureCandidate[]): FixtureCandidate[] {
  return candidates.filter((candidate) => {
    if (candidate.manufacturerRaw?.trim() || candidate.modelNumberRaw?.trim()) return true;
    if (candidate.description?.trim()) return true;
    return Object.values(candidate.technicalAttributes ?? {}).some((value) =>
      typeof value === "string" ? value.trim().length > 0 : value != null
    );
  });
}

function selectSchedulePdfUnit(
  pdfUnits: PdfExtractionUnit[],
  candidates: FixtureCandidate[],
  files: DocumentFileInput[],
  sourceDocuments: DocumentClassification[]
): PdfExtractionUnit | null {
  if (pdfUnits.length === 0) return null;
  const scores = new Map<string, number>();
  const fileById = new Map(files.map((file) => [file.id, file]));
  const classificationByFileId = new Map(sourceDocuments.map((item) => [item.fileId, item]));

  for (const unit of pdfUnits) {
    const file = fileById.get(unit.fileId) ?? {
      id: unit.fileId,
      filename: unit.filename,
    };
    scores.set(
      unit.fileId,
      scoreFixtureScheduleOrderSource({
        file,
        classification: classificationByFileId.get(unit.fileId),
        fixtures: candidates,
      })
    );
  }

  return [...pdfUnits].sort(
    (left, right) => (scores.get(right.fileId) ?? 0) - (scores.get(left.fileId) ?? 0)
  )[0] ?? null;
}

function collectGlobalContacts(
  pdfUnits: Array<{ contacts: FixtureContact[] }>,
  excelUnits: Array<{ contacts: FixtureContact[] }>
): FixtureContact[] {
  const out: FixtureContact[] = [];
  const seen = new Set<string>();
  for (const unit of [...pdfUnits, ...excelUnits]) {
    for (const contact of unit.contacts) {
      const key = contact.email ?? contact.phone ?? contact.domain ?? "";
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(contact);
    }
  }
  return out;
}

export type {
  DocumentFile,
  DocumentFileInput,
  FixtureCandidate,
  FixtureHandoffPackage,
} from "@/lib/services/fixture-intake/types";
