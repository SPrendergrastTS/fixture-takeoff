import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { sanitizeFixtureIdForStorage } from "@/lib/fixture-intake/fixture-paths";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  deleteFixtureIntakeDocumentFromDb,
  listFixtureIntakeDocumentsFromDb,
  upsertFixtureIntakeDocument,
  upsertFixtureIntakeModelConfigureResults,
  upsertFixtureIntakeSeeds,
  upsertFixtureIntakeSpecFindResults,
} from "@/lib/repos/fixture-intake.repo";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";

const UPLOAD_DIR = path.join(process.cwd(), "storage", "fixture-intake", "uploads");
const FIXTURE_FILES_DIR = path.join(process.cwd(), "storage", "fixture-intake", "fixture-files");

export type PersistedIntakeDocument = {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  bytes: Buffer;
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

function uploadRoot(): string {
  return path.resolve(UPLOAD_DIR);
}

function safeExtension(filename: string): string {
  const match = path.basename(filename).match(/(\.[a-zA-Z0-9]{1,8})$/);
  return match?.[1] ?? "";
}

function absolutePathForStoredPath(storedPath: string): string {
  const base = path.basename(storedPath);
  if (base !== storedPath || base.includes("..")) {
    throw new Error("Invalid stored path");
  }
  const resolved = path.resolve(UPLOAD_DIR, base);
  const root = uploadRoot();
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error("Path escapes upload root");
  }
  return resolved;
}

async function ensureUploadDir() {
  await mkdir(UPLOAD_DIR, { recursive: true });
}

async function ensureFixtureFilesDir() {
  await mkdir(FIXTURE_FILES_DIR, { recursive: true });
}

function fixtureFileAbsolutePath(fixtureId: string, fileId: string, filename: string): string {
  const ext = safeExtension(filename) || ".bin";
  const base = `${fileId}${ext}`;
  const safeFixtureId = sanitizeFixtureIdForStorage(fixtureId);
  const resolved = path.resolve(FIXTURE_FILES_DIR, safeFixtureId, base);
  const root = path.resolve(FIXTURE_FILES_DIR);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("Path escapes fixture files root");
  }
  return resolved;
}

function legacyFixtureFileAbsolutePath(
  fixtureId: string,
  fileId: string,
  filename: string
): string {
  const ext = safeExtension(filename) || ".bin";
  const base = `${fileId}${ext}`;
  const resolved = path.resolve(FIXTURE_FILES_DIR, fixtureId, base);
  const root = path.resolve(FIXTURE_FILES_DIR);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("Path escapes fixture files root");
  }
  return resolved;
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
  for (const target of [
    fixtureFileAbsolutePath(fixtureId, fileId, filename),
    legacyFixtureFileAbsolutePath(fixtureId, fileId, filename),
  ]) {
    try {
      return await readFile(target);
    } catch {
      /* try next path */
    }
  }
  return null;
}

export async function deletePersistedFixtureFiles(fixtureId: string): Promise<void> {
  const root = path.resolve(FIXTURE_FILES_DIR);
  const dirs = [
    path.resolve(FIXTURE_FILES_DIR, sanitizeFixtureIdForStorage(fixtureId)),
    path.resolve(FIXTURE_FILES_DIR, fixtureId),
  ];
  try {
    const { rm } = await import("node:fs/promises");
    for (const dir of dirs) {
      if (!dir.startsWith(root + path.sep) && dir !== root) continue;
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
  return readFile(absolutePathForStoredPath(storedPath));
}

export async function deleteIntakeDocumentBytes(storedPath: string): Promise<void> {
  try {
    await unlink(absolutePathForStoredPath(storedPath));
  } catch {
    // Missing blob is acceptable after DB delete.
  }
}

export async function persistIntakeDocument(doc: PersistedIntakeDocument): Promise<void> {
  const updatedAt = new Date(doc.updatedAt);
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
    doc.fixtures.map((seed) => ({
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
  await upsertFixtureIntakeSeeds(documentId, [
    {
      fixtureId: seed.fixtureId,
      seedJson: JSON.stringify(seed),
      updatedAt,
    },
  ]);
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
    let bytes: Buffer;
    try {
      bytes = await readIntakeDocumentBytes(row.storedPath);
    } catch {
      continue;
    }

    const fixtures = row.fixtures.map((seedRow) => JSON.parse(seedRow.seedJson) as FixtureSeed);
    const specFindResults = row.fixtures
      .map((seed) => seed.specFindResult)
      .filter((result): result is NonNullable<typeof result> => result != null)
      .map((result) => JSON.parse(result.resultJson) as SpecFindResult);
    const modelConfigureResults = row.fixtures
      .map((seed) => seed.modelConfigureResult)
      .filter((result): result is NonNullable<typeof result> => result != null)
      .map((result) => JSON.parse(result.resultJson) as ResolvedFixture);

    documents.push({
      id: row.id,
      filename: row.filename,
      projectName: row.projectName,
      contentType: row.contentType,
      bytes,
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

  const modelConfigureResults = row.fixtures
    .map((seed) => seed.modelConfigureResult)
    .filter((result): result is NonNullable<typeof result> => result != null)
    .map((result) => JSON.parse(result.resultJson) as ResolvedFixture);

  return { specFindResults, modelConfigureResults };
}
