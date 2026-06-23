import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import {
  legacyWorkspaceStoragePath,
  takeoffStoragePath,
} from "@/lib/services/local-storage-root.service";

const UPLOAD_DIR = takeoffStoragePath("fixture-intake", "uploads");
const LEGACY_UPLOAD_DIR = legacyWorkspaceStoragePath("fixture-intake", "uploads");

export async function resolveIntakeDocumentStoredFile(
  storedPath: string
): Promise<{ path: string; size: number }> {
  for (const candidate of uploadReadCandidates(storedPath)) {
    try {
      const stats = await stat(candidate);
      if (stats.isFile()) return { path: candidate, size: stats.size };
    } catch {
      /* try next path */
    }
  }
  throw new Error("Document file not found.");
}

export async function readIntakeDocumentFileBytes(storedPath: string): Promise<Buffer> {
  const target = await resolveIntakeDocumentStoredFile(storedPath);
  return readFile(target.path);
}

function uploadReadCandidates(storedPath: string): string[] {
  return dedupePaths([
    absolutePathForStoredPath(storedPath, UPLOAD_DIR),
    absolutePathForStoredPath(storedPath, LEGACY_UPLOAD_DIR),
  ]);
}

function absolutePathForStoredPath(storedPath: string, root = UPLOAD_DIR): string {
  const base = path.basename(storedPath);
  if (base !== storedPath || base.includes("..")) {
    throw new Error("Invalid stored path");
  }
  const resolved = path.resolve(root, base);
  const resolvedRoot = path.resolve(root);
  if (!resolved.startsWith(resolvedRoot + path.sep) && resolved !== resolvedRoot) {
    throw new Error("Path escapes upload root");
  }
  return resolved;
}

function dedupePaths(paths: string[]): string[] {
  return [...new Set(paths.map((candidate) => path.resolve(candidate)))];
}
