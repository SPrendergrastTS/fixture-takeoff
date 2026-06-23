import { readFile } from "node:fs/promises";
import path from "node:path";

import type {
  ProjectContextFile,
  ProjectContextResponse,
} from "@/lib/fixture-intake/project-context";
import { takeoffStoragePath } from "@/lib/services/local-storage-root.service";

const PROJECT_CONTEXT_ROOT = takeoffStoragePath("fixture-intake", "project-context");
const MANIFEST_FILENAME = "manifest.json";
const RESPONSE_CACHE_TTL_MS = 5_000;

type StoredProjectContextFile = ProjectContextFile & {
  storedPath: string;
  extractedTextPath: string;
  extractionVersion?: number;
};

type ProjectContextManifest = {
  documentId: string;
  files: StoredProjectContextFile[];
};

const responseCache = new Map<
  string,
  { response: ProjectContextResponse; cachedAt: number }
>();
const pendingResponseReads = new Map<string, Promise<ProjectContextResponse>>();

export class ProjectContextReadError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ProjectContextReadError";
    this.status = status;
  }
}

export async function listLocalProjectContextFilesFast(
  documentId: string
): Promise<ProjectContextResponse> {
  const cached = responseCache.get(documentId);
  if (cached && Date.now() - cached.cachedAt < RESPONSE_CACHE_TTL_MS) {
    return cached.response;
  }

  const pending = pendingResponseReads.get(documentId);
  if (pending) return pending;

  const read = readManifest(documentId)
    .then(responseFromManifest)
    .then((response) => {
      responseCache.set(documentId, { response, cachedAt: Date.now() });
      return response;
    })
    .finally(() => {
      pendingResponseReads.delete(documentId);
    });
  pendingResponseReads.set(documentId, read);
  return read;
}

export function invalidateLocalProjectContextFilesFast(documentId: string): void {
  responseCache.delete(documentId);
  pendingResponseReads.delete(documentId);
}

export async function getLocalProjectContextFileBytesFast(
  documentId: string,
  fileId: string
): Promise<{ file: ProjectContextFile; bytes: Buffer }> {
  const manifest = await readManifest(documentId);
  const target = manifest.files.find((file) => file.id === fileId);
  if (!target) {
    throw new ProjectContextReadError("Project file not found.", 404);
  }

  return {
    file: projectContextFileOut(target),
    bytes: await readContextBlob(documentId, target.storedPath),
  };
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

async function readContextBlob(documentId: string, storedPath: string): Promise<Buffer> {
  return readFile(contextBlobAbsolutePath(documentId, storedPath));
}

function manifestAbsolutePath(documentId: string): string {
  return path.resolve(documentContextDir(documentId), MANIFEST_FILENAME);
}

function documentContextDir(documentId: string): string {
  return path.resolve(PROJECT_CONTEXT_ROOT, safeStorageSegment(documentId));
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

function safeStorageSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "project";
}

function guessMimeType(filename: string): string | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".tsv")) return "text/tab-separated-values";
  if (lower.endsWith(".txt") || lower.endsWith(".md")) return "text/plain";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".xlsm")) {
    return "application/vnd.ms-excel.sheet.macroEnabled.12";
  }
  return null;
}

function sanitizeProjectContextWarnings(warnings: string[]): string[] {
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

function isString(value: unknown): value is string {
  return typeof value === "string";
}
