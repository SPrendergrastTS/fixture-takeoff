import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

import type {
  ProjectContextLiteOcrResponse,
  ProjectContextExtractionStatus,
  ProjectContextFile,
  ProjectContextResponse,
} from "@/lib/fixture-intake/project-context";
import type {
  DocumentFileInput,
  ExtractedDocumentFileContext,
  PdfExtractionUnit,
  PdfPageText,
} from "@/lib/services/fixture-intake/types";
import { sanitizeFixtureIdForStorage } from "@/lib/fixture-intake/fixture-paths";
import { takeoffStoragePath } from "@/lib/services/local-storage-root.service";
import {
  LITE_OCR_MAX_PAGES_PER_FILE,
  runLitePdfOcr,
} from "@/lib/services/fixture-intake/lite-ocr.service";
import { extractPdfDocument } from "@/lib/services/fixture-intake/pdf-extractor";
import { getLocalIntakeDocumentResult, LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";
import { invalidateLocalProjectContextFilesFast } from "@/lib/services/fixture-intake-local/project-context-read.service";

const PROJECT_CONTEXT_ROOT = takeoffStoragePath("fixture-intake", "project-context");
const MANIFEST_FILENAME = "manifest.json";
const PROJECT_CONTEXT_EXTRACTION_VERSION = 3;
const MAX_EXTRACTED_TEXT_CHARS = 250_000;
const MAX_CONTEXT_LINES_PER_FILE = 80;
const MAX_PROJECT_CONTEXT_LINES = 240;
const MAX_CONTEXT_LINE_CHARS = 700;
const LITE_OCR_MAX_FILES_PER_RUN = 6;
const MAX_ZIP_ENTRIES = 2_000;
const CENTRAL_DIRECTORY_FILE_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const MAX_EOCD_SEARCH_BYTES = 65_557;
const ZIP_UTF8_FLAG = 0x0800;

type StoredProjectContextFile = ProjectContextFile & {
  storedPath: string;
  extractedTextPath: string;
  extractionVersion?: number;
};

type ProjectContextExtraction = {
  text: string;
  warnings: string[];
  extractionStatus: ProjectContextExtractionStatus;
  pageCount?: number | null;
  readablePageCount?: number | null;
};

type ProjectContextManifest = {
  documentId: string;
  files: StoredProjectContextFile[];
};

export async function listLocalProjectContextFiles(
  documentId: string
): Promise<ProjectContextResponse> {
  return responseFromManifest(await readManifest(documentId));
}

export async function uploadLocalProjectContextFiles(
  documentId: string,
  files: File[],
  options?: { analyze?: boolean }
): Promise<ProjectContextResponse> {
  await assertProjectDocumentExists(documentId);
  const manifest = await readManifest(documentId);
  const expandedFiles = await expandProjectContextFiles(files);
  const existingKeys = new Set(manifest.files.map(projectContextFileDedupeKey));
  const analyze = options?.analyze ?? true;

  for (const file of expandedFiles) {
    if (file.size === 0) continue;
    const uploadedAt = new Date().toISOString();
    const id = randomUUID();
    const bytes = Buffer.from(await file.arrayBuffer());
    const filename = normalizeUploadPath(file.name) ?? path.basename(file.name);
    const dedupeKey = projectContextFileDedupeKey({ filename, size: file.size });
    if (existingKeys.has(dedupeKey)) continue;
    existingKeys.add(dedupeKey);
    const contentType = file.type || guessMimeType(filename);
    const storedPath = await saveContextOriginal(documentId, id, filename, bytes);
    const extracted = analyze
      ? await extractProjectContextText({
          id,
          filename,
          contentType,
          uploadedAt,
          bytes,
        })
      : null;
    const extractedTextPath = await saveContextText(documentId, id, extracted?.text ?? "");
    const contextLineCount = extracted
      ? contextLinesForFile({
          filename,
          text: extracted.text,
          warnings: extracted.warnings,
        }).length
      : 0;

    manifest.files.push({
      id,
      documentId,
      filename,
      contentType,
      size: file.size,
      uploadedAt,
      storedPath,
      extractedTextPath,
      extractedTextLength: extracted?.text.length ?? 0,
      contextLineCount,
      summary: extracted ? summarizeContextText(filename, extracted.text, extracted.warnings) : null,
      warnings: extracted?.warnings ?? [],
      extractionStatus: extracted?.extractionStatus ?? "pending",
      analyzedAt: extracted ? uploadedAt : null,
      pageCount: extracted?.pageCount ?? null,
      readablePageCount: extracted?.readablePageCount ?? null,
      extractionVersion: extracted ? PROJECT_CONTEXT_EXTRACTION_VERSION : 0,
    });
  }

  manifest.files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  await writeManifest(documentId, manifest);
  return responseFromManifest(manifest);
}

export async function replaceLocalProjectContextFiles(
  documentId: string,
  files: File[],
  options?: { analyze?: boolean }
): Promise<ProjectContextResponse> {
  await deleteLocalProjectContext(documentId);
  return uploadLocalProjectContextFiles(documentId, files, options);
}

export async function updateLocalProjectContextAnalysisFromExtractedFiles(
  documentId: string,
  extractedFiles: ExtractedDocumentFileContext[]
): Promise<ProjectContextResponse> {
  await assertProjectDocumentExists(documentId);
  const manifest = await readManifest(documentId);
  if (manifest.files.length === 0 || extractedFiles.length === 0) {
    return responseFromManifest(manifest);
  }

  const extractedByFileId = new Map(extractedFiles.map((file) => [file.fileId, file]));
  const analyzedAt = new Date().toISOString();
  let changed = false;
  const nextFiles: StoredProjectContextFile[] = [];

  for (const file of manifest.files) {
    const extracted = extractedByFileId.get(file.id);
    if (!extracted) {
      nextFiles.push(file);
      continue;
    }

    const text = truncateExtractedText(extracted.text);
    const warnings = dedupeLines(extracted.warnings ?? []).slice(0, 8);
    await writeContextBlob(documentId, file.extractedTextPath, Buffer.from(text, "utf8"));
    nextFiles.push({
      ...file,
      extractedTextLength: text.length,
      contextLineCount: contextLinesForFile({
        filename: file.filename,
        text,
        warnings,
      }).length,
      summary: summarizeContextText(file.filename, text, warnings),
      warnings,
      extractionStatus: projectContextStatusFromExtractedText({
        text,
        pageCount: extracted.pageCount,
        readablePageCount: extracted.readablePageCount,
      }),
      analyzedAt,
      pageCount: extracted.pageCount ?? file.pageCount ?? null,
      readablePageCount: extracted.readablePageCount ?? file.readablePageCount ?? null,
      extractionVersion: PROJECT_CONTEXT_EXTRACTION_VERSION,
    });
    changed = true;
  }

  if (!changed) return responseFromManifest(manifest);
  const nextManifest = { ...manifest, files: nextFiles };
  await writeManifest(documentId, nextManifest);
  invalidateLocalProjectContextFilesFast(documentId);
  return responseFromManifest(nextManifest);
}

export async function deleteLocalProjectContextFile(
  documentId: string,
  fileId: string
): Promise<ProjectContextResponse> {
  await assertProjectDocumentExists(documentId);
  const manifest = await readManifest(documentId);
  const target = manifest.files.find((file) => file.id === fileId);
  if (!target) {
    throw new LocalIntakeError("Project file not found.", 404);
  }

  manifest.files = manifest.files.filter((file) => file.id !== fileId);
  await Promise.all([
    deleteContextBlob(documentId, target.storedPath),
    deleteContextBlob(documentId, target.extractedTextPath),
  ]);
  await writeManifest(documentId, manifest);
  return responseFromManifest(manifest);
}

export async function runLiteOcrForLocalProjectContext(
  documentId: string,
  options?: { fileId?: string }
): Promise<ProjectContextLiteOcrResponse> {
  await assertProjectDocumentExists(documentId);
  const manifest = await reanalyzeProjectContextManifestIfNeeded(
    documentId,
    await readManifest(documentId)
  );
  if (options?.fileId && !manifest.files.some((file) => file.id === options.fileId)) {
    throw new LocalIntakeError("Project file not found.", 404);
  }
  const candidateFileIds = new Set(
    manifest.files
      .filter((file) => isLiteOcrCandidate(file))
      .filter((file) => !options?.fileId || file.id === options.fileId)
      .map((file) => file.id)
  );
  const warnings: string[] = [];
  let filesProcessed = 0;
  let pagesProcessed = 0;
  let textLineCount = 0;
  let changed = false;
  const nextFiles: StoredProjectContextFile[] = [];

  for (const file of manifest.files) {
    const shouldOcr = candidateFileIds.has(file.id) && filesProcessed < LITE_OCR_MAX_FILES_PER_RUN;
    if (!shouldOcr) {
      nextFiles.push(file);
      continue;
    }

    try {
      const bytes = await readContextBlob(documentId, file.storedPath);
      const pageLimit = Math.min(
        Math.max(1, file.pageCount ?? LITE_OCR_MAX_PAGES_PER_FILE),
        LITE_OCR_MAX_PAGES_PER_FILE
      );
      const pageResults = await runLitePdfOcr(
        bytes,
        Array.from({ length: pageLimit }, (_value, index) => index + 1)
      );
      const text = truncateExtractedText(
        pageResults
          .flatMap((page) => page.lines.map((line) => `Page ${page.pageNumber}: ${line}`))
          .join("\n")
      );
      const recoveredLineCount = extractMeaningfulLines(text).length;
      const pageWarnings = pageResults.flatMap((page) => page.warnings);
      const readablePageCount = pageResults.filter((page) => page.lines.length > 0).length;
      const analyzedAt = new Date().toISOString();

      pagesProcessed += pageResults.length;
      filesProcessed += 1;
      textLineCount += recoveredLineCount;

      if (text.trim()) {
        await writeContextBlob(documentId, file.extractedTextPath, Buffer.from(text, "utf8"));
        nextFiles.push({
          ...file,
          extractedTextLength: text.length,
          contextLineCount: contextLinesForFile({
            filename: file.filename,
            text,
            warnings: pageWarnings,
          }).length,
          summary: summarizeContextText(file.filename, text, pageWarnings),
          warnings: dedupeLines(pageWarnings).slice(0, 8),
          extractionStatus:
            readablePageCount >= (file.pageCount ?? readablePageCount) ? "readable" : "partial",
          analyzedAt,
          readablePageCount,
          extractionVersion: PROJECT_CONTEXT_EXTRACTION_VERSION,
        });
      } else {
        const nextWarnings = dedupeLines([
          ...withoutPriorLiteOcrWarnings(file.warnings),
          ...pageWarnings,
          "Lite OCR did not recover useful text from this PDF.",
        ]).slice(0, 8);
        nextFiles.push({
          ...file,
          warnings: nextWarnings,
          summary: summarizeContextText(file.filename, "", nextWarnings),
          extractionStatus: "needs_ocr",
          analyzedAt,
          readablePageCount: 0,
          extractionVersion: PROJECT_CONTEXT_EXTRACTION_VERSION,
        });
      }
      changed = true;
    } catch (error) {
      filesProcessed += 1;
      const message = liteOcrFailureMessage(file.filename, error);
      warnings.push(message);
      nextFiles.push({
        ...file,
        warnings: dedupeLines([...withoutPriorLiteOcrWarnings(file.warnings), message]).slice(0, 8),
        extractionStatus: "needs_ocr",
        analyzedAt: new Date().toISOString(),
        extractionVersion: PROJECT_CONTEXT_EXTRACTION_VERSION,
      });
      changed = true;
    }
  }

  const remainingOcrCandidateCount = options?.fileId
    ? 0
    : manifest.files.filter(isLiteOcrCandidate).length - filesProcessed;
  if (remainingOcrCandidateCount > 0 && filesProcessed > 0) {
    warnings.push(
      `Lite OCR processed ${filesProcessed} files this run. Run OCR again for ${remainingOcrCandidateCount} remaining image-only PDF${remainingOcrCandidateCount === 1 ? "" : "s"}.`
    );
  }
  if (candidateFileIds.size === 0 && options?.fileId) {
    warnings.push("Selected file does not need OCR.");
  }

  const nextManifest = changed ? { ...manifest, files: nextFiles } : manifest;
  if (changed) await writeManifest(documentId, nextManifest);

  return {
    context: responseFromManifest(nextManifest),
    filesProcessed,
    pagesProcessed,
    textLineCount,
    warnings: dedupeLines(sanitizeProjectContextWarnings(warnings)),
  };
}

export async function getLocalProjectContextFileBytes(
  documentId: string,
  fileId: string
): Promise<{ file: ProjectContextFile; bytes: Buffer }> {
  const manifest = await readManifest(documentId);
  const target = manifest.files.find((file) => file.id === fileId);
  if (!target) {
    throw new LocalIntakeError("Project file not found.", 404);
  }

  return {
    file: projectContextFileOut(target),
    bytes: await readContextBlob(documentId, target.storedPath),
  };
}

export async function deleteLocalProjectContext(documentId: string): Promise<void> {
  const dir = documentContextDir(documentId);
  if (!isInsideProjectContextRoot(dir)) return;
  await rm(dir, { recursive: true, force: true });
}

export async function buildLocalProjectContextLines(documentId: string): Promise<string[]> {
  await assertProjectDocumentExists(documentId);
  const manifest = await reanalyzeProjectContextManifestIfNeeded(
    documentId,
    await readManifest(documentId)
  );
  const lines: string[] = [];

  for (const file of manifest.files) {
    const text = await readContextText(documentId, file.extractedTextPath);
    lines.push(
      ...contextLinesForFile({
        filename: file.filename,
        text,
        warnings: file.warnings,
      })
    );
    if (lines.length >= MAX_PROJECT_CONTEXT_LINES) break;
  }

  return dedupeLines(lines).slice(0, MAX_PROJECT_CONTEXT_LINES);
}

export async function loadLocalProjectContextDocumentFiles(
  documentId: string
): Promise<DocumentFileInput[]> {
  await assertProjectDocumentExists(documentId);
  const manifest = await readManifest(documentId);
  const files: DocumentFileInput[] = [];

  for (const file of manifest.files) {
    try {
      files.push({
        id: file.id,
        filename: file.filename,
        mimeType: file.contentType || guessMimeType(file.filename),
        uploadedAt: file.uploadedAt,
        content: await readContextBlob(documentId, file.storedPath),
      });
    } catch {
      // Missing context blobs are reflected by the project-context manifest warnings.
    }
  }

  return files;
}

export async function hasLocalProjectContextManifest(documentId: string): Promise<boolean> {
  try {
    await readFile(manifestAbsolutePath(documentId), "utf8");
    return true;
  } catch {
    return false;
  }
}

async function assertProjectDocumentExists(documentId: string): Promise<void> {
  await getLocalIntakeDocumentResult(documentId);
}

function responseFromManifest(manifest: ProjectContextManifest): ProjectContextResponse {
  const files = manifest.files.map(projectContextFileOut);
  return {
    documentId: manifest.documentId,
    files,
    contextLineCount: files.reduce((count, file) => count + file.contextLineCount, 0),
  };
}

function projectContextFileOut(file: StoredProjectContextFile): ProjectContextFile {
  return {
    id: file.id,
    documentId: file.documentId,
    filename: file.filename,
    contentType: file.contentType,
    size: file.size,
    uploadedAt: file.uploadedAt,
    extractedTextLength: file.extractedTextLength,
    contextLineCount: file.contextLineCount,
    summary: file.summary,
    warnings: sanitizeProjectContextWarnings(file.warnings),
    extractionStatus: file.extractionStatus,
    analyzedAt: file.analyzedAt ?? null,
    pageCount: file.pageCount ?? null,
    readablePageCount: file.readablePageCount ?? null,
  };
}

function projectContextFileDedupeKey(file: { filename: string; size: number }): string {
  const filename = normalizeUploadPath(file.filename) ?? path.basename(file.filename);
  return `${filename.toLowerCase()}|${file.size}`;
}

async function readManifest(documentId: string): Promise<ProjectContextManifest> {
  const manifestPath = manifestAbsolutePath(documentId);
  try {
    const parsed = JSON.parse(await readFile(manifestPath, "utf8")) as ProjectContextManifest;
    return {
      documentId,
      files: (parsed.files ?? [])
        .filter((file) => file.documentId === documentId)
        .map((file) => normalizeStoredProjectContextFile(documentId, file))
        .filter((file): file is StoredProjectContextFile => Boolean(file)),
    };
  } catch {
    return { documentId, files: [] };
  }
}

async function writeManifest(
  documentId: string,
  manifest: ProjectContextManifest
): Promise<void> {
  const manifestPath = manifestAbsolutePath(documentId);
  await mkdir(path.dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  invalidateLocalProjectContextFilesFast(documentId);
}

function normalizeStoredProjectContextFile(
  documentId: string,
  file: Partial<StoredProjectContextFile>
): StoredProjectContextFile | null {
  if (!file.id || !file.filename || !file.storedPath || !file.extractedTextPath) return null;
  return {
    id: file.id,
    documentId,
    filename: file.filename,
    contentType: file.contentType ?? guessMimeType(file.filename),
    size: Number.isFinite(file.size) ? Number(file.size) : 0,
    uploadedAt: file.uploadedAt ?? new Date(0).toISOString(),
    storedPath: file.storedPath,
    extractedTextPath: file.extractedTextPath,
    extractedTextLength: Number.isFinite(file.extractedTextLength)
      ? Number(file.extractedTextLength)
      : 0,
    contextLineCount: Number.isFinite(file.contextLineCount)
      ? Number(file.contextLineCount)
      : 0,
    summary: file.summary ?? null,
    warnings: Array.isArray(file.warnings) ? file.warnings.filter(isString) : [],
    extractionStatus: file.extractionStatus ?? "partial",
    analyzedAt: file.analyzedAt ?? null,
    pageCount: Number.isFinite(file.pageCount) ? Number(file.pageCount) : null,
    readablePageCount: Number.isFinite(file.readablePageCount)
      ? Number(file.readablePageCount)
      : null,
    extractionVersion: Number.isFinite(file.extractionVersion)
      ? Number(file.extractionVersion)
      : 0,
  };
}

async function reanalyzeProjectContextManifestIfNeeded(
  documentId: string,
  manifest: ProjectContextManifest
): Promise<ProjectContextManifest> {
  let changed = false;
  const nextFiles: StoredProjectContextFile[] = [];

  for (const file of manifest.files) {
    if (!shouldReanalyzeProjectContextFile(file)) {
      nextFiles.push(file);
      continue;
    }

    try {
      const bytes = await readContextBlob(documentId, file.storedPath);
      const analyzedAt = new Date().toISOString();
      const extracted = await extractProjectContextText({
        id: file.id,
        filename: file.filename,
        contentType: file.contentType,
        uploadedAt: file.uploadedAt,
        bytes,
      });
      await writeContextBlob(documentId, file.extractedTextPath, Buffer.from(extracted.text, "utf8"));
      nextFiles.push({
        ...file,
        extractedTextLength: extracted.text.length,
        contextLineCount: contextLinesForFile({
          filename: file.filename,
          text: extracted.text,
          warnings: extracted.warnings,
        }).length,
        summary: summarizeContextText(file.filename, extracted.text, extracted.warnings),
        warnings: extracted.warnings,
        extractionStatus: extracted.extractionStatus,
        analyzedAt,
        pageCount: extracted.pageCount ?? null,
        readablePageCount: extracted.readablePageCount ?? null,
        extractionVersion: PROJECT_CONTEXT_EXTRACTION_VERSION,
      });
      changed = true;
    } catch (error) {
      nextFiles.push({
        ...file,
        warnings: dedupeLines([
          ...(file.warnings ?? []),
          `Text reanalysis failed: ${error instanceof Error ? error.message : String(error)}`,
        ]),
        extractionStatus: "failed",
        analyzedAt: new Date().toISOString(),
        extractionVersion: PROJECT_CONTEXT_EXTRACTION_VERSION,
      });
      changed = true;
    }
  }

  if (!changed) return manifest;
  const nextManifest = { ...manifest, files: nextFiles };
  await writeManifest(documentId, nextManifest);
  return nextManifest;
}

function shouldReanalyzeProjectContextFile(file: StoredProjectContextFile): boolean {
  if ((file.extractionVersion ?? 0) < PROJECT_CONTEXT_EXTRACTION_VERSION) return true;
  if (!file.analyzedAt || !file.extractionStatus) return true;
  return false;
}

async function saveContextOriginal(
  documentId: string,
  fileId: string,
  filename: string,
  bytes: Buffer
): Promise<string> {
  const storedPath = path.posix.join("files", `${fileId}${safeExtension(filename) || ".bin"}`);
  await writeContextBlob(documentId, storedPath, bytes);
  return storedPath;
}

async function saveContextText(
  documentId: string,
  fileId: string,
  text: string
): Promise<string> {
  const storedPath = path.posix.join("text", `${fileId}.txt`);
  await writeContextBlob(documentId, storedPath, Buffer.from(text, "utf8"));
  return storedPath;
}

async function writeContextBlob(
  documentId: string,
  storedPath: string,
  bytes: Buffer
): Promise<void> {
  const target = contextBlobAbsolutePath(documentId, storedPath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

async function readContextText(documentId: string, storedPath: string): Promise<string> {
  try {
    return await readFile(contextBlobAbsolutePath(documentId, storedPath), "utf8");
  } catch {
    return "";
  }
}

async function readContextBlob(documentId: string, storedPath: string): Promise<Buffer> {
  return readFile(contextBlobAbsolutePath(documentId, storedPath));
}

async function deleteContextBlob(documentId: string, storedPath: string): Promise<void> {
  try {
    await unlink(contextBlobAbsolutePath(documentId, storedPath));
  } catch {
    // Missing context blobs are harmless after a manifest edit.
  }
}

function documentContextDir(documentId: string): string {
  return path.resolve(PROJECT_CONTEXT_ROOT, safeStorageSegment(documentId));
}

function manifestAbsolutePath(documentId: string): string {
  return path.resolve(documentContextDir(documentId), MANIFEST_FILENAME);
}

function contextBlobAbsolutePath(documentId: string, storedPath: string): string {
  const normalized = storedPath.replace(/\\/g, "/");
  if (normalized.includes("\0") || normalized.split("/").some((part) => part === "..")) {
    throw new Error("Invalid project context path.");
  }
  const resolved = path.resolve(documentContextDir(documentId), normalized);
  if (!isInsideProjectContextRoot(resolved)) {
    throw new Error("Project context path escapes storage root.");
  }
  return resolved;
}

function isInsideProjectContextRoot(candidate: string): boolean {
  const root = path.resolve(PROJECT_CONTEXT_ROOT);
  const resolved = path.resolve(candidate);
  return resolved === root || resolved.startsWith(root + path.sep);
}

async function extractProjectContextText(input: {
  id: string;
  filename: string;
  contentType: string | null;
  uploadedAt: string;
  bytes: Buffer;
}): Promise<ProjectContextExtraction> {
  const lowerName = input.filename.toLowerCase();
  const mime = input.contentType?.toLowerCase() ?? "";
  const warnings: string[] = [];

  try {
    if (mime.includes("pdf") || lowerName.endsWith(".pdf")) {
      const unit = await extractPdfDocument({
        id: input.id,
        filename: input.filename,
        mimeType: input.contentType || "application/pdf",
        uploadedAt: input.uploadedAt,
        content: input.bytes,
      });
      const pageCount = unit.pages.length;
      let readablePageCount = unit.pages.filter(hasReadablePdfPageText).length;
      let text = truncateExtractedText(projectContextTextFromPdfUnit(unit));
      let extractionStatus = pdfExtractionStatus(pageCount, readablePageCount, unit.ocrPending);
      if (extractionStatus !== "readable") {
        const ocr = await automaticProjectContextPdfOcr(input.bytes, unit);
        if (ocr.text.trim()) {
          text = truncateExtractedText([text, ocr.text].filter(Boolean).join("\n"));
          readablePageCount = Math.min(pageCount, readablePageCount + ocr.readablePageCount);
          extractionStatus = projectContextStatusFromExtractedText({
            text,
            pageCount,
            readablePageCount,
          });
          warnings.push(
            `Automatic OCR recovered ${ocr.lineCount} fixture-relevant text line${ocr.lineCount === 1 ? "" : "s"}.`
          );
        }
        warnings.push(...ocr.warnings);
      }
      if (extractionStatus === "needs_ocr") {
        warnings.push("No usable text layer was found and automatic OCR did not recover useful fixture text.");
      } else if (extractionStatus === "partial") {
        warnings.push("Some PDF pages still have little or no readable text after automatic OCR.");
      }
      return {
        text,
        warnings,
        extractionStatus,
        pageCount,
        readablePageCount,
      };
    }

    if (isDelimitedOrTextFile(lowerName, mime)) {
      const text = truncateExtractedText(input.bytes.toString("utf8"));
      return {
        text,
        warnings,
        extractionStatus: text.trim() ? "readable" : "unsupported",
      };
    }

    if (isOfficeXmlFile(lowerName)) {
      const text = extractTextFromOfficeZip(input.bytes, lowerName);
      if (!text.trim()) {
        warnings.push("No readable text was found in this Office file.");
      }
      return {
        text: truncateExtractedText(text),
        warnings,
        extractionStatus: text.trim() ? "readable" : "unsupported",
      };
    }
  } catch (error) {
    warnings.push(
      `Text extraction failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return {
      text: "",
      warnings,
      extractionStatus: "failed",
    };
  }

  warnings.push("This file type was saved but not converted to AI context text.");
  return { text: "", warnings, extractionStatus: "unsupported" };
}

function isLiteOcrCandidate(file: StoredProjectContextFile): boolean {
  if (file.extractionStatus !== "needs_ocr" && file.extractionStatus !== "partial") return false;
  if (!isPdfProjectContextFile(file)) return false;
  return (file.pageCount ?? 0) > 0;
}

function isPdfProjectContextFile(file: Pick<StoredProjectContextFile, "filename" | "contentType">): boolean {
  const filename = file.filename.toLowerCase();
  const contentType = file.contentType?.toLowerCase() ?? "";
  return filename.endsWith(".pdf") || contentType.includes("pdf");
}

async function automaticProjectContextPdfOcr(
  bytes: Buffer,
  unit: PdfExtractionUnit
): Promise<{
  text: string;
  lineCount: number;
  readablePageCount: number;
  warnings: string[];
}> {
  const pageNumbers = unit.pages
    .filter(isUnclearPdfContextPage)
    .map((page) => page.pageNumber)
    .slice(0, LITE_OCR_MAX_PAGES_PER_FILE);
  if (pageNumbers.length === 0) {
    return { text: "", lineCount: 0, readablePageCount: 0, warnings: [] };
  }

  const pageResults = await runLitePdfOcr(bytes, pageNumbers);
  return {
    text: truncateExtractedText(
      pageResults
        .flatMap((page) => page.lines.map((line) => `Page ${page.pageNumber}: ${line}`))
        .join("\n")
    ),
    lineCount: pageResults.reduce((count, page) => count + page.lines.length, 0),
    readablePageCount: pageResults.filter((page) => page.lines.length > 0).length,
    warnings: pageResults.flatMap((page) => page.warnings),
  };
}

function isUnclearPdfContextPage(page: PdfPageText): boolean {
  const text = `${page.tableTsv}\n${page.text}`.replace(/\s+/g, "");
  if (text.length < 40) return true;
  const rowCount = page.tableTsv.split(/\n+/).filter((line) => line.trim()).length;
  if (rowCount === 0 && text.length < 120) return true;
  return false;
}

function withoutPriorLiteOcrWarnings(warnings: string[]): string[] {
  return warnings.filter(
    (warning) =>
      !/\bOCR\b/i.test(warning) &&
      !/chat\/completions/i.test(warning) &&
      !/unterminated|string in JSON|unexpected end|valid JSON/i.test(warning) &&
      !/Uint8Array|Buffer|binary data/i.test(warning)
  );
}

export function sanitizeProjectContextWarnings(warnings: string[]): string[] {
  return warnings.filter((warning) => {
    if (/Page \d+ OCR failed:.*(?:OpenAI|chat\/completions|JSON|unterminated|unexpected end)/i.test(warning)) {
      return false;
    }
    if (/Lite OCR failed .*?(?:OpenAI|chat\/completions|JSON|unterminated|unexpected end)/i.test(warning)) {
      return false;
    }
    if (/Lite OCR failed .*?(?:Uint8Array|Buffer|binary data)/i.test(warning)) {
      return false;
    }
    return true;
  });
}

function liteOcrFailureMessage(filename: string, error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  if (/Uint8Array|Buffer|binary data/i.test(rawMessage)) {
    return `Retry processing could not render ${filename} for OCR.`;
  }
  if (/password|encrypted/i.test(rawMessage)) {
    return `Retry processing could not read ${filename}; the PDF appears to be encrypted or password protected.`;
  }
  return `Retry processing could not extract text from ${filename}.`;
}

export function projectContextTextFromPdfUnit(unit: PdfExtractionUnit): string {
  return unit.pages
    .flatMap((page) => projectContextTextLinesFromPdfPage(page))
    .join("\n")
    .trim();
}

function projectContextTextLinesFromPdfPage(page: PdfPageText): string[] {
  const tsvLines = page.tableTsv
    .replace(/\r/g, "\n")
    .split(/\n+/)
    .map((line) => cleanPdfContextLine(line))
    .filter(isUsefulContextLine);

  if (tsvLines.length > 0) {
    return tsvLines.map((line) => `Page ${page.pageNumber}: ${line}`);
  }

  const text = cleanPdfContextLine(page.text);
  return isUsefulContextLine(text) ? [`Page ${page.pageNumber}: ${text}`] : [];
}

function cleanPdfContextLine(line: string): string {
  return line.replace(/\t+/g, " | ").replace(/\s+/g, " ").trim();
}

function hasReadablePdfPageText(page: PdfPageText): boolean {
  return projectContextTextLinesFromPdfPage(page).length > 0;
}

function pdfExtractionStatus(
  pageCount: number,
  readablePageCount: number,
  ocrPending: boolean
): ProjectContextExtractionStatus {
  if (pageCount > 0 && readablePageCount === 0) return "needs_ocr";
  if (ocrPending || readablePageCount < pageCount) return "partial";
  return "readable";
}

async function expandProjectContextFiles(files: File[]): Promise<File[]> {
  const expanded: File[] = [];

  for (const file of dedupeFiles(files)) {
    if (!isZipFile(file)) {
      expanded.push(file);
      continue;
    }
    const nested = await extractContextFilesFromZip(file);
    expanded.push(...(nested.length > 0 ? nested : [file]));
  }

  return dedupeFiles(expanded);
}

async function extractContextFilesFromZip(zipFile: File): Promise<File[]> {
  const bytes = new Uint8Array(await zipFile.arrayBuffer());
  const entries = readZipEntries(bytes);
  const rootName = zipFile.name.replace(/[\\/]+$/g, "").replace(/\.zip$/i, "") || "zip";
  const files: File[] = [];

  for (const entry of entries) {
    const normalizedPath = normalizeUploadPath(entry.path);
    if (!normalizedPath || !isSupportedProjectContextFilename(normalizedPath)) continue;
    const uploadPath = `${rootName}/${normalizedPath}`;
    files.push(
      new File([arrayBufferForFile(entry.bytes)], uploadPath, {
        type: guessMimeType(uploadPath),
        lastModified: zipFile.lastModified,
      })
    );
  }

  return files;
}

function extractTextFromOfficeZip(bytes: Buffer, lowerName: string): string {
  const entries = readZipEntries(new Uint8Array(bytes));
  const interesting = lowerName.endsWith(".docx")
    ? entries.filter((entry) => /^word\/(document|header\d*|footer\d*)\.xml$/i.test(entry.path))
    : entries.filter((entry) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(entry.path));

  return interesting
    .map((entry) => xmlText(Buffer.from(entry.bytes).toString("utf8")))
    .filter(Boolean)
    .join("\n");
}

function readZipEntries(bytes: Uint8Array): Array<{ path: string; bytes: Uint8Array }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEndOfCentralDirectory(bytes, view);
  if (eocdOffset < 0) return [];

  const entryCount = Math.min(view.getUint16(eocdOffset + 10, true), MAX_ZIP_ENTRIES);
  const directorySize = view.getUint32(eocdOffset + 12, true);
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  if (directoryOffset + directorySize > bytes.byteLength) return [];

  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  let cursor = directoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.byteLength) break;
    if (view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_FILE_HEADER) break;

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

    const entryPath = normalizeZipEntryPath(decodeZipEntryName(bytes.subarray(nameStart, nameEnd), flags));
    cursor = nameEnd + extraLength + commentLength;
    if (!entryPath) continue;

    const entryBytes = inflateZipEntry({
      bytes,
      view,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
      uncompressedSize,
    });
    if (!entryBytes?.byteLength) continue;
    files.push({ path: entryPath, bytes: entryBytes });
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
  if (view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_HEADER) return null;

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
  const minOffset = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH_BYTES);
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  return -1;
}

function decodeZipEntryName(bytes: Uint8Array, flags: number): string {
  const decoder = new TextDecoder(flags & ZIP_UTF8_FLAG ? "utf-8" : "utf-8", { fatal: false });
  return decoder.decode(bytes);
}

function normalizeZipEntryPath(candidate: string): string | null {
  const normalized = normalizeUploadPath(candidate);
  if (!normalized || normalized.endsWith("/")) return null;
  const parts = normalized.split("/");
  if (parts[0]?.toLowerCase() === "__macosx") return null;
  if (parts.some((part) => part === "__MACOSX" || part.startsWith("._"))) return null;
  if (parts.at(-1)?.toLowerCase() === ".ds_store") return null;
  return normalized;
}

function contextLinesForFile(input: {
  filename: string;
  text: string;
  warnings: string[];
}): string[] {
  const lines = prioritizeContextLines(extractMeaningfulLines(input.text))
    .slice(0, MAX_CONTEXT_LINES_PER_FILE)
    .map((line) => `${input.filename}: ${line}`);
  return lines;
}

export function extractMeaningfulProjectContextLines(text: string): string[] {
  return extractMeaningfulLines(text);
}

function extractMeaningfulLines(text: string): string[] {
  const lines = text
    .replace(/\r/g, "\n")
    .split(/\n+/)
    .map((line) => cleanContextLine(line))
    .filter(isUsefulContextLine);
  return dedupeLines(lines);
}

function prioritizeContextLines(lines: string[]): string[] {
  return lines
    .map((line, index) => ({ line, index, score: contextLineScore(line) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.line);
}

function contextLineScore(line: string): number {
  let score = 0;
  if (/\b(luminaire|lighting|fixture|lamp|led|light)\b/i.test(line)) score += 8;
  if (/\b(control|scene|dimming|dali|driver|emergency|sensor)\b/i.test(line)) score += 6;
  if (/\b(manufacturer|catalog|model|product|finish|mounting|mount|voltage|watt|lumen|cct|cri|ip\s*rating|beam|lens)\b/i.test(line)) {
    score += 6;
  }
  if (/\bL\d{1,3}[A-Z]?\b/i.test(line)) score += 5;
  if (/\b(section|division|specification|basis of design|approved equal|substitution|addendum|revision|note)\b/i.test(line)) {
    score += 4;
  }
  if (/\b\d+(?:\.\d+)?\s*(?:mm|m|lm|w|v|k|ft|in|ip\d{2})\b/i.test(line)) score += 3;
  if (line.length > 500) score -= 2;
  return score;
}

function isUsefulContextLine(line: string): boolean {
  if (!/[A-Za-z0-9]/.test(line)) return false;
  if (line.length >= 8) return true;
  return /\b[A-Z]{0,3}\d{1,4}[A-Z]?\b/i.test(line);
}

function cleanContextLine(line: string): string {
  return line.replace(/\s+/g, " ").trim().slice(0, MAX_CONTEXT_LINE_CHARS);
}

function dedupeLines(lines: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const trimmed = line.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function summarizeContextText(
  filename: string,
  text: string,
  warnings: string[]
): string | null {
  const firstLine = extractMeaningfulLines(text)[0];
  if (firstLine) return firstLine.slice(0, 180);
  return warnings[0] ? `${filename}: ${warnings[0]}`.slice(0, 180) : null;
}

function projectContextStatusFromExtractedText(input: {
  text: string;
  pageCount?: number | null;
  readablePageCount?: number | null;
}): ProjectContextExtractionStatus {
  if (input.text.trim()) {
    if (
      typeof input.pageCount === "number" &&
      typeof input.readablePageCount === "number" &&
      input.readablePageCount < input.pageCount
    ) {
      return "partial";
    }
    return "readable";
  }
  if ((input.pageCount ?? 0) > 0 && (input.readablePageCount ?? 0) === 0) {
    return "needs_ocr";
  }
  return "unsupported";
}

function truncateExtractedText(text: string): string {
  const cleaned = text.replace(/\0/g, "").trim();
  return cleaned.length > MAX_EXTRACTED_TEXT_CHARS
    ? cleaned.slice(0, MAX_EXTRACTED_TEXT_CHARS)
    : cleaned;
}

function xmlText(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isZipFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith(".zip") ||
    type === "application/zip" ||
    type === "application/x-zip-compressed" ||
    type === "multipart/x-zip"
  );
}

function isSupportedProjectContextFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    lower.endsWith(".pdf") ||
    lower.endsWith(".csv") ||
    lower.endsWith(".tsv") ||
    lower.endsWith(".txt") ||
    lower.endsWith(".md") ||
    lower.endsWith(".json") ||
    lower.endsWith(".docx") ||
    lower.endsWith(".xlsx") ||
    lower.endsWith(".xlsm")
  );
}

function isDelimitedOrTextFile(lowerName: string, mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    lowerName.endsWith(".txt") ||
    lowerName.endsWith(".md") ||
    lowerName.endsWith(".json") ||
    lowerName.endsWith(".csv") ||
    lowerName.endsWith(".tsv")
  );
}

function isOfficeXmlFile(lowerName: string): boolean {
  return (
    lowerName.endsWith(".docx") ||
    lowerName.endsWith(".xlsx") ||
    lowerName.endsWith(".xlsm")
  );
}

function normalizeUploadPath(candidate: string | undefined): string | null {
  if (!candidate) return null;
  const parts = candidate
    .replace(/\\/g, "/")
    .replace(/^[a-z]:/i, "")
    .replace(/^\/+/, "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) return null;
  if (parts.some((part) => part === "." || part === ".." || part.includes("\0"))) return null;
  return parts.join("/");
}

function safeExtension(filename: string): string {
  const match = path.basename(filename).match(/(\.[a-zA-Z0-9]{1,8})$/);
  return match?.[1] ?? "";
}

function safeStorageSegment(value: string): string {
  const sanitized = sanitizeFixtureIdForStorage(value)
    .replace(/\.+/g, "_")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return sanitized || "project";
}

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".tsv")) return "text/tab-separated-values";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".xlsm")) return "application/vnd.ms-excel.sheet.macroEnabled.12";
  if (lower.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

function arrayBufferForFile(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function dedupeFiles(files: File[]): File[] {
  const seen = new Set<string>();
  const out: File[] = [];
  for (const file of files) {
    const key = `${file.name}\0${file.size}\0${file.type}\0${file.lastModified}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(file);
  }
  return out;
}
