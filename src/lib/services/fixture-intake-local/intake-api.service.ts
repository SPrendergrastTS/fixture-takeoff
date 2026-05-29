import { randomUUID } from "node:crypto";

import type {
  ExtractionResult,
  FixtureAttachedFile,
  FixtureSeed,
  FixtureStatus,
  IntakeDocument,
  SearchTask,
} from "@/lib/fixture-intake/types";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { applyCanonicalScheduleFieldEdits } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";
import { sanitizePersistedSpecFindResult } from "@/lib/services/spec-searcher/spec-finder-agent";
import type { CanonicalScheduleField } from "@/schemas/fixtureScheduleColumns";
import type {
  FixtureCandidate,
  FixtureCandidateStatus,
  FixtureEvidence,
} from "@/lib/services/fixture-intake/types";
import {
  deletePersistedFixtureFiles,
  loadPersistedFixtureFile,
  loadPersistedIntakeDocuments,
  persistIntakeDocument,
  persistIntakeFixtureSeed,
  persistModelConfigureResults,
  persistSpecFindResults,
  removePersistedIntakeDocument,
  saveIntakeDocumentBytes,
  savePersistedFixtureFile,
  type PersistedIntakeDocument,
} from "@/lib/services/fixture-intake-local/intake-persistence.service";

type StoredDocument = {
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
};

type StoredFixtureFile = FixtureAttachedFile & {
  bytes: Buffer;
};

type FixtureIntakeStore = {
  documents: Map<string, StoredDocument>;
  fixtures: Map<string, { documentId: string; seed: FixtureSeed }>;
  searchTasks: Map<string, SearchTask>;
  specFindResults: Map<string, SpecFindResult>;
  modelConfigureResults: Map<string, ResolvedFixture>;
  fixtureFiles: Map<string, Map<string, StoredFixtureFile>>;
};

const globalForIntake = globalThis as typeof globalThis & {
  __fixtureIntakeStore?: FixtureIntakeStore;
};

function getStore(): FixtureIntakeStore {
  if (!globalForIntake.__fixtureIntakeStore) {
    globalForIntake.__fixtureIntakeStore = {
      documents: new Map(),
      fixtures: new Map(),
      searchTasks: new Map(),
      specFindResults: new Map(),
      modelConfigureResults: new Map(),
      fixtureFiles: new Map(),
    };
  } else if (!globalForIntake.__fixtureIntakeStore.fixtureFiles) {
    globalForIntake.__fixtureIntakeStore.fixtureFiles = new Map();
  }
  return globalForIntake.__fixtureIntakeStore;
}

let hydrated = false;
let hydratePromise: Promise<void> | null = null;

export async function ensureLocalIntakeStoreHydrated(): Promise<void> {
  if (hydrated) return;
  if (!hydratePromise) {
    hydratePromise = hydrateLocalIntakeStore().then(() => {
      hydrated = true;
    });
  }
  await hydratePromise;
}

async function hydrateLocalIntakeStore(): Promise<void> {
  const store = getStore();
  const documents = await loadPersistedIntakeDocuments();
  const resanitized: SpecFindResult[] = [];

  for (const doc of documents) {
    store.documents.set(doc.id, {
      id: doc.id,
      filename: doc.filename,
      projectName: doc.projectName,
      contentType: doc.contentType,
      bytes: doc.bytes,
      storedPath: doc.storedPath,
      documentType: doc.documentType,
      status: doc.status,
      classificationReason: doc.classificationReason,
      extractionWarnings: doc.extractionWarnings,
      updatedAt: doc.updatedAt,
      fixtures: doc.fixtures,
    });
    indexFixtures(doc.id, doc.fixtures);

    for (const seed of doc.fixtures) {
      await hydrateFixtureFileFromSeed(seed);
    }

    const seedByFixtureId = new Map(doc.fixtures.map((seed) => [seed.fixtureId, seed]));

    for (const result of doc.specFindResults) {
      const seed = seedByFixtureId.get(result.fixtureId);
      const sanitized = sanitizePersistedSpecFindResult(result, seed?.modelNumberRaw);
      store.specFindResults.set(result.fixtureId, sanitized);
      if (
        sanitized.status !== result.status ||
        sanitized.specSheetUrl !== result.specSheetUrl ||
        sanitized.productPageUrl !== result.productPageUrl
      ) {
        resanitized.push(sanitized);
      }
    }
    for (const result of doc.modelConfigureResults) {
      store.modelConfigureResults.set(result.fixtureId, result);
    }
  }

  if (resanitized.length > 0) {
    await persistSpecFindResults(resanitized);
  }
}

async function hydrateFixtureFileFromSeed(seed: FixtureSeed): Promise<void> {
  const fileId = seed.scheduleProductImageFileId;
  if (!fileId) return;

  const store = getStore();
  const existing = store.fixtureFiles.get(seed.fixtureId)?.get(fileId);
  if (existing) return;

  const filename = `${seed.tag ?? seed.fixtureId}-schedule-product.png`;
  const bytes = await loadPersistedFixtureFile(seed.fixtureId, fileId, filename);
  if (!bytes?.length) return;

  const stored: StoredFixtureFile = {
    id: fileId,
    fixtureId: seed.fixtureId,
    filename,
    contentType: "image/png",
    size: bytes.length,
    uploadedAt: new Date().toISOString(),
    bytes,
  };

  const byFixture = store.fixtureFiles.get(seed.fixtureId) ?? new Map<string, StoredFixtureFile>();
  byFixture.set(fileId, stored);
  store.fixtureFiles.set(seed.fixtureId, byFixture);
}

function toPersistedDocument(doc: StoredDocument): PersistedIntakeDocument {
  const store = getStore();
  const specFindResults = doc.fixtures
    .map((seed) => store.specFindResults.get(seed.fixtureId))
    .filter((result): result is SpecFindResult => result != null);
  const modelConfigureResults = doc.fixtures
    .map((seed) => store.modelConfigureResults.get(seed.fixtureId))
    .filter((result): result is ResolvedFixture => result != null);

  return {
    id: doc.id,
    filename: doc.filename,
    projectName: doc.projectName,
    contentType: doc.contentType,
    bytes: doc.bytes,
    storedPath: doc.storedPath,
    documentType: doc.documentType,
    status: doc.status,
    classificationReason: doc.classificationReason,
    extractionWarnings: doc.extractionWarnings,
    updatedAt: doc.updatedAt,
    fixtures: doc.fixtures,
    specFindResults,
    modelConfigureResults,
  };
}

function mapCandidateStatus(status: FixtureCandidateStatus): FixtureStatus {
  switch (status) {
    case "needs_user_review":
    case "likely_duplicate":
      return "needs_review";
    case "low_confidence_extraction":
      return "low_confidence_extraction";
    case "conflicting_data":
      return "conflicting_data";
    case "missing_required_data":
      return "missing_required_data";
    case "ready_for_search":
      return "ready_for_search";
    default:
      return "needs_review";
  }
}

function mapEvidence(evidence: FixtureEvidence, sourceFile: string) {
  return {
    id: null,
    fieldName: evidence.field,
    value: evidence.value,
    rawText: evidence.evidenceText,
    sourceFile,
    page: evidence.pageNumber ?? null,
    sheet: evidence.sheetName ?? null,
    row: evidence.row ?? null,
    column: evidence.column ?? null,
    inferred: false,
    extractor: "typescript-intake",
    highlight: evidence.highlight ?? null,
  };
}

function mapCandidateToSeed(candidate: FixtureCandidate, filename: string): FixtureSeed {
  const modelConfidence =
    candidate.modelNumberRaw && candidate.manufacturerRaw ? 0.85 : candidate.modelNumberRaw ? 0.6 : 0.35;
  const requiredFields =
    candidate.tag && candidate.manufacturerRaw && candidate.modelNumberRaw
      ? 1
      : candidate.tag
        ? 0.5
        : 0.2;
  const quantityConfidence = candidate.quantity != null ? 0.8 : 0.4;

  return {
    fixtureId: candidate.id,
    tag: candidate.tag ?? null,
    manufacturerRaw: candidate.manufacturerRaw ?? null,
    manufacturerNormalized: candidate.manufacturerNormalized ?? null,
    modelNumberRaw: candidate.modelNumberRaw ?? null,
    modelNumberCleanGuess: candidate.modelNumberCleanGuess ?? null,
    description: candidate.description ?? null,
    quantity: candidate.quantity ?? null,
    technicalAttributes: candidate.technicalAttributes ?? {},
    contacts: candidate.contacts.map((contact) => ({
      ...(contact.email ? { email: contact.email } : {}),
      ...(contact.phone ? { phone: contact.phone } : {}),
      ...(contact.domain ? { domain: contact.domain } : {}),
      ...(contact.roleGuess ? { roleGuess: contact.roleGuess } : {}),
    })),
    sourceEvidence: candidate.evidence.map((item) => mapEvidence(item, filename)),
    confidence: {
      requiredFields,
      modelConfidence,
      quantityConfidence,
      overall: candidate.confidence,
    },
    status: mapCandidateStatus(candidate.status),
    searchHints: candidate.searchHints,
    scheduleProductImageFileId: null,
  };
}

function documentOut(doc: StoredDocument): IntakeDocument {
  return {
    id: doc.id,
    filename: doc.filename,
    projectName: doc.projectName,
    contentType: doc.contentType,
    documentType: doc.documentType,
    status: doc.status,
    classificationReason: doc.classificationReason,
  };
}

function indexFixtures(documentId: string, fixtures: FixtureSeed[]) {
  const store = getStore();
  for (const seed of fixtures) {
    store.fixtures.set(seed.fixtureId, { documentId, seed });
  }
}

export async function uploadLocalIntakeDocument(
  file: File,
  options?: { projectName?: string | null }
): Promise<IntakeDocument> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const id = randomUUID();
  const bytes = Buffer.from(await file.arrayBuffer());
  const projectName = options?.projectName?.trim() || null;
  const storedPath = await saveIntakeDocumentBytes(id, file.name, bytes);
  const doc: StoredDocument = {
    id,
    filename: file.name,
    projectName,
    contentType: file.type || null,
    bytes,
    storedPath,
    documentType: "unknown",
    status: "uploaded",
    classificationReason: null,
    extractionWarnings: [],
    updatedAt: new Date().toISOString(),
    fixtures: [],
  };
  store.documents.set(id, doc);
  await persistIntakeDocument(toPersistedDocument(doc));
  return documentOut(doc);
}

export async function extractLocalIntakeDocument(documentId: string): Promise<ExtractionResult> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const handoff = await runFixtureDocumentIntake({
    files: [
      {
        id: doc.id,
        filename: doc.filename,
        mimeType: doc.contentType || guessMimeType(doc.filename),
        uploadedAt: doc.updatedAt,
        content: doc.bytes,
      },
    ],
  });

  const classification = handoff.sourceDocuments[0];
  doc.documentType = classification?.classification ?? "unknown";
  doc.classificationReason = classification?.reasons.join("; ") ?? null;
  doc.status = "extracted";
  doc.updatedAt = new Date().toISOString();
  doc.extractionWarnings = handoff.warnings;
  doc.fixtures = [];
  for (const candidate of handoff.fixtures) {
    const seed = mapCandidateToSeed(candidate, doc.filename);
    if (candidate.scheduleProductImagePng?.length) {
      getStore().fixtures.set(seed.fixtureId, { documentId: doc.id, seed });
      const file = await saveLocalFixtureGeneratedFile(
        seed.fixtureId,
        `${seed.tag ?? seed.fixtureId}-schedule-product.png`,
        candidate.scheduleProductImagePng
      );
      seed.scheduleProductImageFileId = file.id;
    }
    getStore().fixtures.set(seed.fixtureId, { documentId: doc.id, seed });
    doc.fixtures.push(seed);
  }
  indexFixtures(doc.id, doc.fixtures);
  store.documents.set(doc.id, doc);
  await persistIntakeDocument(toPersistedDocument(doc));

  return {
    document: documentOut(doc),
    fixtures: doc.fixtures,
    warnings: doc.extractionWarnings,
  };
}

export async function listLocalIntakeDocuments(): Promise<ExtractionResult[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  return [...store.documents.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((doc) => ({
      document: documentOut(doc),
      fixtures: doc.fixtures,
      warnings: doc.extractionWarnings,
    }));
}

export async function renameLocalIntakeDocument(
  documentId: string,
  projectName: string
): Promise<IntakeDocument> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const trimmed = projectName.trim();
  if (!trimmed) {
    throw new LocalIntakeError("Project name is required.", 400);
  }

  doc.projectName = trimmed;
  doc.updatedAt = new Date().toISOString();
  store.documents.set(documentId, doc);
  await persistIntakeDocument(toPersistedDocument(doc));
  return documentOut(doc);
}

export async function deleteLocalIntakeDocument(documentId: string): Promise<void> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const fixtureIds = new Set(doc.fixtures.map((fixture) => fixture.fixtureId));
  for (const fixtureId of fixtureIds) {
    store.fixtures.delete(fixtureId);
    store.specFindResults.delete(fixtureId);
    store.modelConfigureResults.delete(fixtureId);
    store.fixtureFiles.delete(fixtureId);
    await deletePersistedFixtureFiles(fixtureId);
  }
  for (const [taskId, task] of store.searchTasks.entries()) {
    if (fixtureIds.has(task.fixtureId)) {
      store.searchTasks.delete(taskId);
    }
  }
  const storedPath = doc.storedPath;
  store.documents.delete(documentId);
  await removePersistedIntakeDocument(documentId, storedPath);
}

export async function getLocalIntakeDocumentBytes(documentId: string): Promise<Buffer> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }
  return doc.bytes;
}

export async function getLocalIntakeFixture(fixtureId: string): Promise<FixtureSeed> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const record = store.fixtures.get(fixtureId);
  if (!record) {
    throw new LocalIntakeError("Fixture not found.", 404);
  }
  return record.seed;
}

export async function getLocalIntakeDocumentBytesForFixture(
  fixtureId: string
): Promise<Buffer | null> {
  await ensureLocalIntakeStoreHydrated();
  const record = getStore().fixtures.get(fixtureId);
  if (!record) return null;
  try {
    return await getLocalIntakeDocumentBytes(record.documentId);
  } catch {
    return null;
  }
}

export async function approveLocalIntakeFixture(fixtureId: string): Promise<FixtureSeed> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const record = store.fixtures.get(fixtureId);
  if (!record) {
    throw new LocalIntakeError("Fixture not found.", 404);
  }
  if (
    record.seed.status !== "ready_for_search" &&
    record.seed.status !== "approved_for_search" &&
    record.seed.status !== "needs_review" &&
    record.seed.status !== "low_confidence_extraction"
  ) {
    throw new LocalIntakeError(
      `Fixture status must be ready_for_search before approval; got ${record.seed.status}.`,
      409
    );
  }
  if (!isFixtureSearchable(record.seed)) {
    throw new LocalIntakeError("Fixture does not have enough data to approve for search.", 409);
  }

  const approved: FixtureSeed = { ...record.seed, status: "approved_for_search" };
  record.seed = approved;
  store.fixtures.set(fixtureId, record);

  const doc = store.documents.get(record.documentId);
  if (doc) {
    doc.fixtures = doc.fixtures.map((fixture) =>
      fixture.fixtureId === fixtureId ? approved : fixture
    );
    store.documents.set(doc.id, doc);
    await persistIntakeFixtureSeed(doc.id, approved);
  }

  return approved;
}

export async function updateLocalIntakeFixtureCanonicalFields(
  fixtureId: string,
  fields: CanonicalScheduleField[],
  page?: number
): Promise<FixtureSeed> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const record = store.fixtures.get(fixtureId);
  if (!record) {
    throw new LocalIntakeError("Fixture not found.", 404);
  }

  const updated = applyCanonicalScheduleFieldEdits(record.seed, fields, page);
  record.seed = updated;
  store.fixtures.set(fixtureId, record);

  const doc = store.documents.get(record.documentId);
  if (doc) {
    doc.fixtures = doc.fixtures.map((fixture) =>
      fixture.fixtureId === fixtureId ? updated : fixture
    );
    store.documents.set(doc.id, doc);
    await persistIntakeFixtureSeed(doc.id, updated);
  }

  return updated;
}

export async function createLocalIntakeSearchTasks(fixtureIds: string[]): Promise<SearchTask[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const tasks: SearchTask[] = [];

  for (const fixtureId of fixtureIds) {
    const record = store.fixtures.get(fixtureId);
    if (!record) {
      throw new LocalIntakeError(`Fixture ${fixtureId} not found.`, 404);
    }
    if (!isFixtureSearchable(record.seed)) {
      throw new LocalIntakeError(`Fixture ${fixtureId} is not ready for search.`, 409);
    }

    const task: SearchTask = {
      id: randomUUID(),
      fixtureId,
      status: "queued",
      payload: record.seed,
    };
    store.searchTasks.set(task.id, task);
    tasks.push(task);
  }

  return tasks;
}

export async function setLocalSpecFindResults(results: SpecFindResult[]): Promise<void> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  for (const result of results) {
    const sanitized = sanitizePersistedSpecFindResult(result);
    store.specFindResults.set(result.fixtureId, sanitized);
  }
  await persistSpecFindResults(
    results.map((result) => sanitizePersistedSpecFindResult(result))
  );
}

export async function getLocalSpecFindResult(fixtureId: string): Promise<SpecFindResult | null> {
  await ensureLocalIntakeStoreHydrated();
  const result = getStore().specFindResults.get(fixtureId);
  return result ? sanitizePersistedSpecFindResult(result) : null;
}

export async function listLocalSpecFindResults(fixtureIds: string[]): Promise<SpecFindResult[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  return fixtureIds
    .map((fixtureId) => store.specFindResults.get(fixtureId))
    .filter((result): result is SpecFindResult => result != null)
    .map((result) => sanitizePersistedSpecFindResult(result));
}

export async function listLocalAgentResultsForDocument(documentId: string): Promise<{
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }
  const fixtureIds = doc.fixtures.map((fixture) => fixture.fixtureId);
  return {
    specFindResults: await listLocalSpecFindResults(fixtureIds),
    modelConfigureResults: await listLocalModelConfigureResults(fixtureIds),
  };
}

export async function setLocalModelConfigureResults(results: ResolvedFixture[]): Promise<void> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  for (const result of results) {
    store.modelConfigureResults.set(result.fixtureId, result);
  }
  await persistModelConfigureResults(results);
}

export async function getLocalModelConfigureResult(
  fixtureId: string
): Promise<ResolvedFixture | null> {
  await ensureLocalIntakeStoreHydrated();
  return getStore().modelConfigureResults.get(fixtureId) ?? null;
}

export async function listLocalModelConfigureResults(
  fixtureIds: string[]
): Promise<ResolvedFixture[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  return fixtureIds
    .map((fixtureId) => store.modelConfigureResults.get(fixtureId))
    .filter((result): result is ResolvedFixture => result != null);
}

function assertLocalFixtureExists(fixtureId: string) {
  const store = getStore();
  if (store.fixtures.has(fixtureId)) return;

  for (const doc of store.documents.values()) {
    const seed = doc.fixtures.find((fixture) => fixture.fixtureId === fixtureId);
    if (seed) {
      store.fixtures.set(fixtureId, { documentId: doc.id, seed });
      return;
    }
  }

  throw new LocalIntakeError("Fixture not found.", 404);
}

function fixtureFileOut(file: StoredFixtureFile): FixtureAttachedFile {
  return {
    id: file.id,
    fixtureId: file.fixtureId,
    filename: file.filename,
    contentType: file.contentType,
    size: file.size,
    uploadedAt: file.uploadedAt,
  };
}

export function listLocalFixtureFiles(fixtureId: string): FixtureAttachedFile[] {
  assertLocalFixtureExists(fixtureId);
  const store = getStore();
  const files = store.fixtureFiles.get(fixtureId);
  if (!files) return [];
  return [...files.values()]
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
    .map(fixtureFileOut);
}

export async function uploadLocalFixtureFile(
  fixtureId: string,
  file: File
): Promise<FixtureAttachedFile> {
  assertLocalFixtureExists(fixtureId);
  if (file.size === 0) {
    throw new LocalIntakeError("File is empty.", 400);
  }

  const store = getStore();
  const id = randomUUID();
  const bytes = Buffer.from(await file.arrayBuffer());
  const stored: StoredFixtureFile = {
    id,
    fixtureId,
    filename: file.name,
    contentType: file.type || guessMimeType(file.name),
    size: file.size,
    uploadedAt: new Date().toISOString(),
    bytes,
  };

  const byFixture = store.fixtureFiles.get(fixtureId) ?? new Map<string, StoredFixtureFile>();
  byFixture.set(id, stored);
  store.fixtureFiles.set(fixtureId, byFixture);
  return fixtureFileOut(stored);
}

export async function saveLocalFixtureGeneratedFile(
  fixtureId: string,
  filename: string,
  bytes: Buffer,
  contentType = "image/png"
): Promise<FixtureAttachedFile> {
  assertLocalFixtureExists(fixtureId);
  const store = getStore();
  const id = randomUUID();
  const stored: StoredFixtureFile = {
    id,
    fixtureId,
    filename,
    contentType,
    size: bytes.length,
    uploadedAt: new Date().toISOString(),
    bytes,
  };

  const byFixture = store.fixtureFiles.get(fixtureId) ?? new Map<string, StoredFixtureFile>();
  byFixture.set(id, stored);
  store.fixtureFiles.set(fixtureId, byFixture);
  await savePersistedFixtureFile({ fixtureId, fileId: id, filename, bytes });
  return fixtureFileOut(stored);
}

export function deleteLocalFixtureFile(fixtureId: string, fileId: string): void {
  assertLocalFixtureExists(fixtureId);
  const store = getStore();
  const byFixture = store.fixtureFiles.get(fixtureId);
  if (!byFixture?.has(fileId)) {
    throw new LocalIntakeError("File not found.", 404);
  }
  byFixture.delete(fileId);
  if (byFixture.size === 0) {
    store.fixtureFiles.delete(fixtureId);
  } else {
    store.fixtureFiles.set(fixtureId, byFixture);
  }
}

export async function getLocalFixtureFileBytes(
  fixtureId: string,
  fileId: string
): Promise<StoredFixtureFile> {
  await ensureLocalIntakeStoreHydrated();
  assertLocalFixtureExists(fixtureId);

  const store = getStore();
  const cached = store.fixtureFiles.get(fixtureId)?.get(fileId);
  if (cached) return cached;

  const seed = store.fixtures.get(fixtureId)?.seed;
  const filename = `${seed?.tag ?? fixtureId}-schedule-product.png`;
  const bytes = await loadPersistedFixtureFile(fixtureId, fileId, filename);
  if (!bytes?.length) {
    throw new LocalIntakeError("File not found.", 404);
  }

  const stored: StoredFixtureFile = {
    id: fileId,
    fixtureId,
    filename,
    contentType: "image/png",
    size: bytes.length,
    uploadedAt: new Date().toISOString(),
    bytes,
  };

  const byFixture = store.fixtureFiles.get(fixtureId) ?? new Map<string, StoredFixtureFile>();
  byFixture.set(fileId, stored);
  store.fixtureFiles.set(fixtureId, byFixture);
  return stored;
}

export class LocalIntakeError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LocalIntakeError";
    this.status = status;
  }
}

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
  if (lower.endsWith(".csv")) return "text/csv";
  return "application/octet-stream";
}
