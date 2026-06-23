import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { sanitizeFixtureIdForStorage } from "@/lib/fixture-intake/fixture-paths";
import { pdfExtractedValuesForOrderCode } from "@/lib/fixture-intake/order-code-extracted-values";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { normalizeFixtureSeedFromEvidence } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import {
  legacyWorkspaceStoragePath,
  takeoffStoragePath,
} from "@/lib/services/local-storage-root.service";
import {
  deleteFixtureIntakeDocumentFromDb,
  listFixtureIntakeDocumentsFromDb,
  upsertFixtureIntakeDocument,
  upsertFixtureIntakeSeed,
  upsertFixtureIntakeModelConfigureResults,
  upsertFixtureIntakeSeeds,
  upsertFixtureIntakeSpecFindResults,
} from "@/lib/repos/fixture-intake.repo";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";
import { syncResolvedFixtureWithConfiguratorMirror } from "@/lib/services/spec-searcher/order-code-builder";

const UPLOAD_DIR = takeoffStoragePath("fixture-intake", "uploads");
const LEGACY_UPLOAD_DIR = legacyWorkspaceStoragePath("fixture-intake", "uploads");
const FIXTURE_FILES_DIR = takeoffStoragePath("fixture-intake", "fixture-files");
const LEGACY_FIXTURE_FILES_DIR = legacyWorkspaceStoragePath(
  "fixture-intake",
  "fixture-files"
);

export type PersistedIntakeDocument = {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  bytes: Buffer | null;
  storedPath: string;
  documentType: string;
  status: "uploaded" | "extracted";
  classificationReason: string | null;
  extractionWarnings: string[];
  updatedAt: string;
  fixtures: FixtureSeed[];
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
};

function uploadRoot(root = UPLOAD_DIR): string {
  return path.resolve(root);
}

function safeExtension(filename: string): string {
  const match = path.basename(filename).match(/(\.[a-zA-Z0-9]{1,8})$/);
  return match?.[1] ?? "";
}

function absolutePathForStoredPath(storedPath: string, root = UPLOAD_DIR): string {
  const base = path.basename(storedPath);
  if (base !== storedPath || base.includes("..")) {
    throw new Error("Invalid stored path");
  }
  const resolved = path.resolve(root, base);
  const resolvedRoot = uploadRoot(root);
  if (!resolved.startsWith(resolvedRoot + path.sep) && resolved !== resolvedRoot) {
    throw new Error("Path escapes upload root");
  }
  return resolved;
}

function uploadReadCandidates(storedPath: string): string[] {
  return dedupePaths([
    absolutePathForStoredPath(storedPath, UPLOAD_DIR),
    absolutePathForStoredPath(storedPath, LEGACY_UPLOAD_DIR),
  ]);
}

async function ensureUploadDir() {
  await mkdir(UPLOAD_DIR, { recursive: true });
}

async function ensureFixtureFilesDir() {
  await mkdir(FIXTURE_FILES_DIR, { recursive: true });
}

function fixtureFileAbsolutePath(
  fixtureId: string,
  fileId: string,
  filename: string,
  root = FIXTURE_FILES_DIR,
  options?: { sanitizeFixtureId?: boolean }
): string {
  const ext = safeExtension(filename) || ".bin";
  const base = `${fileId}${ext}`;
  const safeFixtureId =
    options?.sanitizeFixtureId === false ? fixtureId : sanitizeFixtureIdForStorage(fixtureId);
  const resolved = path.resolve(root, safeFixtureId, base);
  const resolvedRoot = path.resolve(root);
  if (!resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Path escapes fixture files root");
  }
  return resolved;
}

function fixtureFileReadCandidates(
  fixtureId: string,
  fileId: string,
  filename: string
): string[] {
  return dedupePaths([
    fixtureFileAbsolutePath(fixtureId, fileId, filename, FIXTURE_FILES_DIR),
    fixtureFileAbsolutePath(fixtureId, fileId, filename, FIXTURE_FILES_DIR, {
      sanitizeFixtureId: false,
    }),
    fixtureFileAbsolutePath(fixtureId, fileId, filename, LEGACY_FIXTURE_FILES_DIR),
    fixtureFileAbsolutePath(fixtureId, fileId, filename, LEGACY_FIXTURE_FILES_DIR, {
      sanitizeFixtureId: false,
    }),
  ]);
}

export async function savePersistedFixtureFile(input: {
  fixtureId: string;
  fileId: string;
  filename: string;
  bytes: Buffer;
}): Promise<void> {
  await ensureFixtureFilesDir();
  const target = fixtureFileAbsolutePath(input.fixtureId, input.fileId, input.filename);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, input.bytes);
}

export async function loadPersistedFixtureFile(
  fixtureId: string,
  fileId: string,
  filename: string
): Promise<Buffer | null> {
  const primary = fixtureFileAbsolutePath(fixtureId, fileId, filename, FIXTURE_FILES_DIR);
  for (const target of fixtureFileReadCandidates(fixtureId, fileId, filename)) {
    try {
      const bytes = await readFile(target);
      await cacheBytesAtPrimary(bytes, target, primary);
      return bytes;
    } catch {
      /* try next path */
    }
  }
  return null;
}

export async function deletePersistedFixtureFiles(fixtureId: string): Promise<void> {
  const dirs = dedupePaths([
    path.resolve(FIXTURE_FILES_DIR, sanitizeFixtureIdForStorage(fixtureId)),
    path.resolve(FIXTURE_FILES_DIR, fixtureId),
    path.resolve(LEGACY_FIXTURE_FILES_DIR, sanitizeFixtureIdForStorage(fixtureId)),
    path.resolve(LEGACY_FIXTURE_FILES_DIR, fixtureId),
  ]);
  try {
    const { rm } = await import("node:fs/promises");
    for (const dir of dirs) {
      if (!isFixtureFileDir(dir)) continue;
      await rm(dir, { recursive: true, force: true });
    }
  } catch {
    // Missing directory is acceptable.
  }
}

export async function saveIntakeDocumentBytes(
  documentId: string,
  filename: string,
  bytes: Buffer
): Promise<string> {
  await ensureUploadDir();
  const storedPath = `${documentId}${safeExtension(filename)}`;
  await writeFile(absolutePathForStoredPath(storedPath), bytes);
  return storedPath;
}

export async function readIntakeDocumentBytes(storedPath: string): Promise<Buffer> {
  const primary = absolutePathForStoredPath(storedPath, UPLOAD_DIR);
  for (const candidate of uploadReadCandidates(storedPath)) {
    try {
      const bytes = await readFile(candidate);
      await cacheBytesAtPrimary(bytes, candidate, primary);
      return bytes;
    } catch {
      /* try next path */
    }
  }
  return readFile(absolutePathForStoredPath(storedPath));
}

export async function deleteIntakeDocumentBytes(storedPath: string): Promise<void> {
  for (const candidate of uploadReadCandidates(storedPath)) {
    try {
      await unlink(candidate);
    } catch {
      // Missing blob is acceptable after DB delete.
    }
  }
}

function isFixtureFileDir(candidate: string): boolean {
  return [path.resolve(FIXTURE_FILES_DIR), path.resolve(LEGACY_FIXTURE_FILES_DIR)].some(
    (root) => candidate.startsWith(root + path.sep)
  );
}

function dedupePaths(paths: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const candidate of paths) {
    const key = path.resolve(candidate).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
}

async function cacheBytesAtPrimary(
  bytes: Buffer,
  source: string,
  primary: string
): Promise<void> {
  if (samePath(source, primary)) return;
  try {
    await mkdir(path.dirname(primary), { recursive: true });
    await writeFile(primary, bytes);
  } catch {
    // Read-through migration is best-effort; the legacy blob already worked.
  }
}

function samePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

export async function persistIntakeDocument(doc: PersistedIntakeDocument): Promise<void> {
  const updatedAt = new Date(doc.updatedAt);
  const fixtures = doc.fixtures.map((seed) => normalizeFixtureSeedFromEvidence(seed));
  await upsertFixtureIntakeDocument({
    id: doc.id,
    filename: doc.filename,
    projectName: doc.projectName,
    contentType: doc.contentType,
    storedPath: doc.storedPath,
    documentType: doc.documentType,
    status: doc.status,
    classificationReason: doc.classificationReason,
    extractionWarningsJson: JSON.stringify(doc.extractionWarnings),
    updatedAt,
  });
  await upsertFixtureIntakeSeeds(
    doc.id,
    fixtures.map((seed) => ({
      fixtureId: seed.fixtureId,
      seedJson: JSON.stringify(seed),
      updatedAt,
    }))
  );
}

export async function persistIntakeFixtureSeed(
  documentId: string,
  seed: FixtureSeed,
  updatedAt = new Date()
): Promise<void> {
  const normalized = normalizeFixtureSeedFromEvidence(seed);
  await upsertFixtureIntakeSeed(documentId, {
    fixtureId: normalized.fixtureId,
    seedJson: JSON.stringify(normalized),
    updatedAt,
  });
}

export async function persistSpecFindResults(results: SpecFindResult[]): Promise<void> {
  if (results.length === 0) return;
  const updatedAt = new Date();
  await upsertFixtureIntakeSpecFindResults(
    results.map((result) => ({
      fixtureId: result.fixtureId,
      resultJson: JSON.stringify(result),
      updatedAt,
    }))
  );
}

export async function persistModelConfigureResults(results: ResolvedFixture[]): Promise<void> {
  if (results.length === 0) return;
  const updatedAt = new Date();
  await upsertFixtureIntakeModelConfigureResults(
    results.map((result) => ({
      fixtureId: result.fixtureId,
      resultJson: JSON.stringify(result),
      updatedAt,
    }))
  );
}

export async function removePersistedIntakeDocument(documentId: string, storedPath: string) {
  await deleteFixtureIntakeDocumentFromDb(documentId);
  await deleteIntakeDocumentBytes(storedPath);
}

export async function loadPersistedIntakeDocuments(): Promise<PersistedIntakeDocument[]> {
  const rows = await listFixtureIntakeDocumentsFromDb();
  const documents: PersistedIntakeDocument[] = [];

  for (const row of rows) {
    const fixtures = row.fixtures.map((seedRow) =>
      normalizeFixtureSeedFromEvidence(JSON.parse(seedRow.seedJson) as FixtureSeed)
    );
    const seedByFixtureId = new Map(fixtures.map((seed) => [seed.fixtureId, seed]));
    const specFindResults = row.fixtures
      .map((seed) => seed.specFindResult)
      .filter((result): result is NonNullable<typeof result> => result != null)
      .map((result) => JSON.parse(result.resultJson) as SpecFindResult);
    const specFindByFixtureId = new Map(
      specFindResults.map((result) => [result.fixtureId, result])
    );
    const modelConfigureResults = row.fixtures
      .map((seed) => seed.modelConfigureResult)
      .filter((result): result is NonNullable<typeof result> => result != null)
      .map((result) => {
        const parsed = JSON.parse(result.resultJson) as ResolvedFixture;
        const seed = seedByFixtureId.get(parsed.fixtureId);
        return syncResolvedFixtureWithConfiguratorMirror(parsed, {
          extractedValues: seed ? pdfExtractedValuesForOrderCode(seed) : undefined,
          sourceText: sourceTextForSpecFind(specFindByFixtureId.get(parsed.fixtureId)),
        });
      });

    documents.push({
      id: row.id,
      filename: row.filename,
      projectName: row.projectName,
      contentType: row.contentType,
      bytes: null,
      storedPath: row.storedPath,
      documentType: row.documentType,
      status: row.status === "extracted" ? "extracted" : "uploaded",
      classificationReason: row.classificationReason,
      extractionWarnings: JSON.parse(row.extractionWarningsJson || "[]") as string[],
      updatedAt: row.updatedAt.toISOString(),
      fixtures,
      specFindResults,
      modelConfigureResults,
    });
  }

  return documents;
}

export async function loadPersistedAgentResultsForDocument(documentId: string): Promise<{
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}> {
  const rows = await listFixtureIntakeDocumentsFromDb();
  const row = rows.find((entry) => entry.id === documentId);
  if (!row) {
    return { specFindResults: [], modelConfigureResults: [] };
  }

  const specFindResults = row.fixtures
    .map((seed) => seed.specFindResult)
    .filter((result): result is NonNullable<typeof result> => result != null)
    .map((result) => JSON.parse(result.resultJson) as SpecFindResult);
  const specFindByFixtureId = new Map(
    specFindResults.map((result) => [result.fixtureId, result])
  );
  const fixtures = row.fixtures.map((seedRow) =>
    normalizeFixtureSeedFromEvidence(JSON.parse(seedRow.seedJson) as FixtureSeed)
  );
  const seedByFixtureId = new Map(fixtures.map((seed) => [seed.fixtureId, seed]));

  const modelConfigureResults = row.fixtures
    .map((seed) => seed.modelConfigureResult)
    .filter((result): result is NonNullable<typeof result> => result != null)
    .map((result) => {
      const parsed = JSON.parse(result.resultJson) as ResolvedFixture;
      const seed = seedByFixtureId.get(parsed.fixtureId);
      return syncResolvedFixtureWithConfiguratorMirror(parsed, {
        extractedValues: seed ? pdfExtractedValuesForOrderCode(seed) : undefined,
        sourceText: sourceTextForSpecFind(specFindByFixtureId.get(parsed.fixtureId)),
      });
    });

  return { specFindResults, modelConfigureResults };
}

function sourceTextForSpecFind(result: SpecFindResult | null | undefined): string | null {
  return result?.fetchedSource?.pdfText ?? result?.fetchedSource?.text ?? null;
}
