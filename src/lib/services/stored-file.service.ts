import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

import {
  createStoredFile,
  deleteStoredFileById,
  findStoredFileById,
  listStoredFiles,
} from "@/lib/repos/stored-file.repo";

const MAX_BYTES = 20 * 1024 * 1024;
import { MAX_DRAWING_PDF_BYTES } from "@/schemas/fixtureSchedule";

const FILESTORE_DIR = path.join(process.cwd(), "storage", "filestore");

function getRootRealPath(): string {
  return path.resolve(FILESTORE_DIR);
}

export async function ensureFilestoreDir() {
  await mkdir(FILESTORE_DIR, { recursive: true });
}

function isSafeOriginalName(name: string): boolean {
  if (name.length === 0 || name.length > 255) return false;
  if (name.includes("\0") || name.includes("..")) return false;
  if (name.includes("/") || name.includes("\\")) return false;
  return true;
}

function safeExtension(originalName: string): string {
  const base = path.basename(originalName);
  const m = base.match(/(\.[a-zA-Z0-9]{1,8})$/);
  if (!m) return "";
  return m[1] ?? "";
}

/**
 * `storedPath` in DB is a single filename segment (no directories).
 * Returns the absolute path on disk after containment checks.
 */
export function absolutePathForStoredFile(storedPath: string): string {
  const base = path.basename(storedPath);
  if (base !== storedPath || base.includes("..")) {
    throw new Error("Invalid stored path");
  }
  const resolved = path.resolve(FILESTORE_DIR, base);
  const root = getRootRealPath();
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error("Path escapes storage root");
  }
  return resolved;
}

export type StoredFileRow = Awaited<
  ReturnType<typeof listStoredFiles>
>[number];

export async function getStoredFileList() {
  return listStoredFiles();
}

/**
 * Locate a stored file by id and return its bytes + content metadata for the download
 * route handler. Returns `null` on missing row, invalid path, or unreadable blob so the
 * caller can render a single 404 without leaking which condition was hit.
 */
export async function loadStoredFileForDownload(id: string): Promise<{
  bytes: Buffer;
  mimeType: string;
  originalName: string;
} | null> {
  const trimmed = id.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("..")) return null;
  const row = await findStoredFileById(trimmed);
  if (!row) return null;
  try {
    const bytes = await readFile(absolutePathForStoredFile(row.storedPath));
    return {
      bytes,
      mimeType: row.mimeType || "application/octet-stream",
      originalName: row.originalName,
    };
  } catch {
    return null;
  }
}

async function saveUploadedFileInternal(
  input: {
    originalName: string;
    bytes: Buffer;
    mimeType: string;
    sizeBytes: number;
  },
  maxBytes: number
) {
  if (input.sizeBytes > maxBytes) {
    throw new Error(`File exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
  }
  if (!isSafeOriginalName(input.originalName)) {
    throw new Error("Invalid file name");
  }

  await ensureFilestoreDir();

  const ext = safeExtension(input.originalName);
  const diskName = `${randomUUID()}${ext}`;
  const absolute = path.join(FILESTORE_DIR, diskName);

  const root = getRootRealPath();
  if (!absolute.startsWith(root + path.sep) && absolute !== root) {
    throw new Error("Invalid storage path");
  }

  await writeFile(absolute, input.bytes);

  return createStoredFile({
    originalName: input.originalName,
    storedPath: diskName,
    mimeType: input.mimeType || "application/octet-stream",
    sizeBytes: input.sizeBytes,
  });
}

export async function saveUploadedFile(input: {
  originalName: string;
  bytes: Buffer;
  mimeType: string;
  sizeBytes: number;
}) {
  return saveUploadedFileInternal(input, MAX_BYTES);
}

/** PDF-only upload path for architectural drawings (higher size cap). */
export async function saveDrawingPdfFile(input: {
  originalName: string;
  bytes: Buffer;
  mimeType: string;
  sizeBytes: number;
}) {
  const mime = (input.mimeType || "").toLowerCase();
  if (mime !== "application/pdf" && !input.originalName.toLowerCase().endsWith(".pdf")) {
    throw new Error("Only PDF files are allowed for drawing uploads.");
  }
  return saveUploadedFileInternal(
    {
      ...input,
      mimeType: "application/pdf",
    },
    MAX_DRAWING_PDF_BYTES
  );
}

/** Public path used in `propertyPhotosJson` for same-origin uploaded gallery images. */
export function galleryPathForStoredFileId(id: string): string {
  return `/api/filestore/${id}`;
}

export function tryStoredFileIdFromGalleryPath(url: string): string | null {
  const t = url.trim();
  const m = /^\/api\/filestore\/([^/]+)$/.exec(t);
  return m?.[1] ?? null;
}

export async function removeStoredFile(id: string) {
  const row = await findStoredFileById(id);
  if (!row) {
    throw new Error("File not found");
  }

  const absolute = absolutePathForStoredFile(row.storedPath);

  await deleteStoredFileById(id);

  try {
    await unlink(absolute);
  } catch {
    // Record removed; orphan blob is acceptable if already missing
  }
}

export { MAX_BYTES };
