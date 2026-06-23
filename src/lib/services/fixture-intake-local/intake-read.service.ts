import type {
  ExtractionResult,
  FixtureSeed,
  IntakeDocument,
  IntakeDocumentSummary,
} from "@/lib/fixture-intake/types";
import { listAllBidLinksFromDb } from "@/lib/repos/fixture-intake-bid-link.repo";
import {
  listFixtureIntakeDocumentRowsFromDb,
  listFixtureIntakeSeedRefsFromDb,
  listFixtureIntakeSeedsForDocumentFromDb,
  type FixtureIntakeDocumentRow,
} from "@/lib/repos/fixture-intake.repo";
import {
  readIntakeDocumentFileBytes,
  resolveIntakeDocumentStoredFile,
} from "@/lib/services/fixture-intake-local/intake-file-read.service";
import { normalizeFixtureSeedFromEvidence } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";

export class LocalIntakeReadError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LocalIntakeReadError";
    this.status = status;
  }
}

export async function listLocalIntakeDocumentSummariesFast(): Promise<
  IntakeDocumentSummary[]
> {
  const [documents, seedRefs, bidDocumentIds] = await Promise.all([
    listFixtureIntakeDocumentRowsFromDb(),
    listFixtureIntakeSeedRefsFromDb(),
    listBidDocumentIdsFast(),
  ]);
  const fixtureCounts = fixtureCountsByDocumentId(seedRefs);
  return documents
    .filter((doc) => !bidDocumentIds.has(doc.id))
    .slice(0, 8)
    .map((doc) => ({
      document: documentOut(doc),
      fixtureCount: fixtureCounts.get(doc.id) ?? 0,
      warnings: warningsOut(doc.extractionWarningsJson),
    }));
}

export async function listLocalIntakeDocumentsFast(): Promise<ExtractionResult[]> {
  const [documents, bidDocumentIds] = await Promise.all([
    listFixtureIntakeDocumentRowsFromDb(),
    listBidDocumentIdsFast(),
  ]);
  const visibleDocuments = documents
    .filter((doc) => !bidDocumentIds.has(doc.id))
    .slice(0, 8);
  return Promise.all(visibleDocuments.map(extractionResultOut));
}

export async function getLocalIntakeDocumentResultFast(
  documentId: string
): Promise<ExtractionResult> {
  const documents = await listFixtureIntakeDocumentRowsFromDb();
  const target = documents.find((doc) => doc.id === documentId);
  if (!target) {
    throw new LocalIntakeReadError("Document not found.", 404);
  }
  return extractionResultOut(target);
}

export async function listLocalIntakeDocumentMetadataByIdsFast(
  documentIds: string[]
): Promise<Map<string, IntakeDocument>> {
  const ids = new Set(documentIds.filter(Boolean));
  if (ids.size === 0) return new Map();

  const documents = await listFixtureIntakeDocumentRowsFromDb();
  return new Map(
    documents
      .filter((doc) => ids.has(doc.id))
      .map((doc) => [doc.id, documentOut(doc)])
  );
}

export async function getLocalIntakeDocumentFileFast(
  documentId: string
): Promise<{ document: IntakeDocument; bytes: Buffer }> {
  const target = await getLocalIntakeDocumentRowFast(documentId);
  return {
    document: documentOut(target),
    bytes: await readIntakeDocumentFileBytes(target.storedPath),
  };
}

export async function getLocalIntakeDocumentFileStreamFast(
  documentId: string
): Promise<{ document: IntakeDocument; path: string; size: number }> {
  const target = await getLocalIntakeDocumentRowFast(documentId);
  const file = await resolveIntakeDocumentStoredFile(target.storedPath);
  return {
    document: documentOut(target),
    path: file.path,
    size: file.size,
  };
}

async function listBidDocumentIdsFast(): Promise<Set<string>> {
  const links = await listAllBidLinksFromDb();
  return new Set(links.map((link) => link.bidDocumentId));
}

async function getLocalIntakeDocumentRowFast(
  documentId: string
): Promise<FixtureIntakeDocumentRow> {
  const documents = await listFixtureIntakeDocumentRowsFromDb();
  const target = documents.find((doc) => doc.id === documentId);
  if (!target) {
    throw new LocalIntakeReadError("Document not found.", 404);
  }
  return target;
}

async function extractionResultOut(doc: FixtureIntakeDocumentRow): Promise<ExtractionResult> {
  const seeds = await listFixtureIntakeSeedsForDocumentFromDb(doc.id);
  const fixtures = await Promise.all(
    seeds.map((fixture) => fixtureSeedOut(fixture.seedJson))
  );
  return {
    document: documentOut(doc),
    fixtures,
    warnings: warningsOut(doc.extractionWarningsJson),
  };
}

function documentOut(doc: FixtureIntakeDocumentRow): IntakeDocument {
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

function fixtureCountsByDocumentId(
  seedRefs: Array<Pick<{ fixtureId: string; documentId: string }, "fixtureId" | "documentId">>
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const seed of seedRefs) {
    counts.set(seed.documentId, (counts.get(seed.documentId) ?? 0) + 1);
  }
  return counts;
}

function fixtureSeedOut(seedJson: string): FixtureSeed {
  return normalizeFixtureSeedFromEvidence(JSON.parse(seedJson) as FixtureSeed);
}

function warningsOut(warningsJson: string): string[] {
  try {
    const warnings = JSON.parse(warningsJson) as unknown;
    return Array.isArray(warnings) ? warnings.filter(isString) : [];
  } catch {
    return [];
  }
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
