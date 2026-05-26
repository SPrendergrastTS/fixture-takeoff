import { randomUUID } from "node:crypto";

import type {
  ExtractionResult,
  FixtureSeed,
  FixtureStatus,
  IntakeDocument,
  SearchTask,
} from "@/lib/fixture-intake/types";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import type {
  FixtureCandidate,
  FixtureCandidateStatus,
  FixtureEvidence,
} from "@/lib/services/fixture-intake/types";

type StoredDocument = {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  bytes: Buffer;
  documentType: string;
  status: "uploaded" | "extracted";
  classificationReason: string | null;
  updatedAt: string;
  fixtures: FixtureSeed[];
};

type FixtureIntakeStore = {
  documents: Map<string, StoredDocument>;
  fixtures: Map<string, { documentId: string; seed: FixtureSeed }>;
  searchTasks: Map<string, SearchTask>;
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
    };
  }
  return globalForIntake.__fixtureIntakeStore;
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
  const store = getStore();
  const id = randomUUID();
  const bytes = Buffer.from(await file.arrayBuffer());
  const projectName = options?.projectName?.trim() || null;
  const doc: StoredDocument = {
    id,
    filename: file.name,
    projectName,
    contentType: file.type || null,
    bytes,
    documentType: "unknown",
    status: "uploaded",
    classificationReason: null,
    updatedAt: new Date().toISOString(),
    fixtures: [],
  };
  store.documents.set(id, doc);
  return documentOut(doc);
}

export async function extractLocalIntakeDocument(documentId: string): Promise<ExtractionResult> {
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
  doc.fixtures = handoff.fixtures.map((candidate) =>
    mapCandidateToSeed(candidate, doc.filename)
  );
  indexFixtures(doc.id, doc.fixtures);
  store.documents.set(doc.id, doc);

  return {
    document: documentOut(doc),
    fixtures: doc.fixtures,
  };
}

export function listLocalIntakeDocuments(): ExtractionResult[] {
  const store = getStore();
  return [...store.documents.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((doc) => ({
      document: documentOut(doc),
      fixtures: doc.fixtures,
    }));
}

export function renameLocalIntakeDocument(
  documentId: string,
  filename: string
): IntakeDocument {
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const trimmed = filename.trim();
  if (!trimmed) {
    throw new LocalIntakeError("Filename is required.", 400);
  }

  doc.filename = trimmed;
  doc.updatedAt = new Date().toISOString();
  store.documents.set(documentId, doc);
  return documentOut(doc);
}

export function deleteLocalIntakeDocument(documentId: string): void {
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const fixtureIds = new Set(doc.fixtures.map((fixture) => fixture.fixtureId));
  for (const fixtureId of fixtureIds) {
    store.fixtures.delete(fixtureId);
  }
  for (const [taskId, task] of store.searchTasks.entries()) {
    if (fixtureIds.has(task.fixtureId)) {
      store.searchTasks.delete(taskId);
    }
  }
  store.documents.delete(documentId);
}

export function getLocalIntakeDocumentBytes(documentId: string): Buffer {
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }
  return doc.bytes;
}

export function getLocalIntakeFixture(fixtureId: string): FixtureSeed {
  const store = getStore();
  const record = store.fixtures.get(fixtureId);
  if (!record) {
    throw new LocalIntakeError("Fixture not found.", 404);
  }
  return record.seed;
}

export function approveLocalIntakeFixture(fixtureId: string): FixtureSeed {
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
  }

  return approved;
}

export function createLocalIntakeSearchTasks(fixtureIds: string[]): SearchTask[] {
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
