import { createHash, randomUUID } from "node:crypto";

import type {
  EvidenceItem,
  ExtractionResult,
  FixtureAttachedFile,
  FixtureSeed,
  FixtureStatus,
  IntakeDocument,
  IntakeDocumentSummary,
  SearchTask,
} from "@/lib/fixture-intake/types";
import { pdfExtractedValuesForOrderCode } from "@/lib/fixture-intake/order-code-extracted-values";
import { productFamilyFallbacksForSeed } from "@/lib/fixture-intake/product-family-fallbacks";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import { encodeFixtureIdForUrl } from "@/lib/fixture-intake/fixture-paths";
import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { extractFirstFixtureProductImageBufferFromPdfBytes } from "@/lib/services/fixtureSchedulePdfImages.service";
import {
  applyCanonicalScheduleFieldEdits,
  normalizeFixtureSeedFromEvidence,
} from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { fetchSpecSheetPdfBytes } from "@/lib/services/fixture-intake/spec-sheet-pdf.service";
import { isLikelySpecDocumentUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  scoreFixtureScheduleOrderSource,
} from "@/lib/services/fixture-intake/fixture-schedule-ordering.service";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";
import { sanitizePersistedSpecFindResult } from "@/lib/services/spec-searcher/spec-finder-agent";
import type { CanonicalScheduleField } from "@/schemas/fixtureScheduleColumns";
import type {
  DocumentClassification,
  DocumentFileInput,
  FixtureCandidate,
  FixtureCandidateStatus,
  FixtureEvidence,
} from "@/lib/services/fixture-intake/types";
import {
  deleteIntakeDocumentBytes,
  deletePersistedFixtureFiles,
  loadPersistedFixtureFile,
  loadPersistedIntakeDocuments,
  persistIntakeDocument,
  persistIntakeFixtureSeed,
  persistModelConfigureResults,
  persistSpecFindResults,
  readIntakeDocumentBytes,
  removePersistedIntakeDocument,
  saveIntakeDocumentBytes,
  savePersistedFixtureFile,
  type PersistedIntakeDocument,
} from "@/lib/services/fixture-intake-local/intake-persistence.service";
import {
  deleteLocalProjectContext,
  hasLocalProjectContextManifest,
  loadLocalProjectContextDocumentFiles,
  updateLocalProjectContextAnalysisFromExtractedFiles,
  uploadLocalProjectContextFiles,
} from "@/lib/services/fixture-intake-local/project-context.service";
import {
  listPersistedBidLinks,
  listPersistedBidDocumentIds,
  removePersistedBidLinksForDocument,
} from "@/lib/services/fixture-intake-local/bid-persistence.service";
import {
  buildConfiguratorMirror,
  ensureConfiguratorMirror,
  syncResolvedFixtureWithConfiguratorMirror,
} from "@/lib/services/spec-searcher/order-code-builder";
import { updateFixtureIntakeDocumentProjectName } from "@/lib/repos/fixture-intake.repo";

type StoredDocument = {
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
    hydratePromise = hydrateLocalIntakeStore()
      .then(() => {
        hydrated = true;
      })
      .catch((error) => {
        hydratePromise = null;
        throw error;
      });
  }
  await hydratePromise;
}

async function hydrateLocalIntakeStore(): Promise<void> {
  const store = getStore();
  const documents = await loadPersistedIntakeDocuments();
  const resanitized: SpecFindResult[] = [];
  const mirroredModelConfigureResults: ResolvedFixture[] = [];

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
      const seed = seedByFixtureId.get(result.fixtureId);
      const mirrored = normalizeModelConfigureResult(
        result,
        sourceTextForSpecFind(store.specFindResults.get(result.fixtureId)),
        seed
      );
      store.modelConfigureResults.set(result.fixtureId, mirrored);
      if (JSON.stringify(mirrored) !== JSON.stringify(result)) {
        mirroredModelConfigureResults.push(mirrored);
      }
    }
  }

  if (resanitized.length > 0) {
    await persistSpecFindResults(resanitized);
  }
  if (mirroredModelConfigureResults.length > 0) {
    await persistModelConfigureResults(mirroredModelConfigureResults);
  }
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
    fixtures: normalizeFixtureSeeds(doc.fixtures),
    specFindResults,
    modelConfigureResults,
  };
}

function normalizeFixtureSeeds(fixtures: FixtureSeed[]): FixtureSeed[] {
  return fixtures.map((seed) => normalizeFixtureSeedFromEvidence(seed));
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

function mapEvidence(evidence: FixtureEvidence, fallbackSourceFile: string) {
  return {
    id: null,
    fieldName: evidence.field,
    value: evidence.value,
    rawText: evidence.evidenceText,
    sourceFile: evidence.sourceFileName || fallbackSourceFile,
    page: evidence.pageNumber ?? null,
    sheet: evidence.sheetName ?? null,
    row: evidence.row ?? null,
    column: evidence.column ?? null,
    inferred: false,
    extractor: "typescript-intake",
  };
}

function dedupeMappedEvidence(evidence: EvidenceItem[]): EvidenceItem[] {
  const out: EvidenceItem[] = [];
  const seen = new Set<string>();

  for (const item of evidence) {
    const key = [
      item.fieldName.trim().toLowerCase(),
      item.value?.trim().toLowerCase() ?? "",
      item.rawText.trim().toLowerCase(),
      item.sourceFile.trim().toLowerCase(),
      item.page ?? "",
      item.sheet ?? "",
      item.row ?? "",
      item.column ?? "",
    ].join("\0");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }

  return out;
}

function mapCandidateToSeed(candidate: FixtureCandidate, fallbackFilename: string): FixtureSeed {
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
      ...(contact.name ? { name: contact.name } : {}),
      ...(contact.company ? { company: contact.company } : {}),
      ...(contact.email ? { email: contact.email } : {}),
      ...(contact.phone ? { phone: contact.phone } : {}),
      ...(contact.domain ? { domain: contact.domain } : {}),
      ...(contact.roleGuess ? { roleGuess: contact.roleGuess } : {}),
    })),
    sourceEvidence: dedupeMappedEvidence(
      candidate.evidence.map((item) => mapEvidence(item, fallbackFilename))
    ),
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

export async function uploadLocalIntakeProject(
  files: File[],
  options?: { projectName?: string | null }
): Promise<IntakeDocument> {
  const uploadFiles = files.filter((file) => file.size > 0);
  const primary = uploadFiles[0];
  if (!primary) {
    throw new LocalIntakeError("At least one project file is required.", 400);
  }

  const document = await uploadLocalIntakeDocument(primary, options);
  await uploadLocalProjectContextFiles(document.id, uploadFiles, { analyze: false });
  return document;
}

export async function extractLocalIntakeDocument(
  documentId: string,
  options?: { useVision?: boolean; attachProductImages?: boolean }
): Promise<ExtractionResult> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }
  const bytes = await loadLocalDocumentBytes(doc);
  const intakeFiles = await intakeFilesForDocument(doc, bytes);

  const handoff = await runFixtureDocumentIntake({
    projectId: doc.id,
    files: intakeFiles,
    useVision: options?.useVision ?? false,
    attachProductImages: options?.attachProductImages ?? false,
  });
  if (handoff.extractedFileContexts.length > 0) {
    try {
      await updateLocalProjectContextAnalysisFromExtractedFiles(
        doc.id,
        handoff.extractedFileContexts
      );
    } catch (error) {
      handoff.warnings.push(
        `File context metadata update failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  const primaryFile = selectPrimaryScheduleFile(intakeFiles, handoff.sourceDocuments, handoff.fixtures);
  if (primaryFile) {
    await adoptPrimaryDocumentFile(doc, primaryFile);
  }
  const classification =
    handoff.sourceDocuments.find((source) => source.fileId === primaryFile?.id) ??
    handoff.sourceDocuments[0];
  doc.documentType = classification?.classification ?? "unknown";
  doc.classificationReason = formatClassificationReason(
    classification,
    intakeFiles.length,
    primaryFile?.filename
  );
  doc.status = "extracted";
  doc.updatedAt = new Date().toISOString();
  doc.extractionWarnings = handoff.warnings;
  doc.fixtures = [];
  for (const candidate of handoff.fixtures) {
    const seed = normalizeFixtureSeedFromEvidence(mapCandidateToSeed(candidate, doc.filename));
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

export async function mergeLocalIntakeRefreshDocument(
  documentId: string,
  previousFixtures: FixtureSeed[],
  options?: { runId?: string; targetKind?: "project" | "bid" }
): Promise<ExtractionResult> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const previousByIdentity = new Map<string, FixtureSeed>();
  for (const fixture of previousFixtures) {
    previousByIdentity.set(stableRefreshIdentity(fixture, options?.targetKind), fixture);
  }

  const seenIdentities = new Set<string>();
  const conflicts: Array<{ fixtureId: string; field: string; previous: unknown; incoming: unknown }> = [];
  const mergedCurrent = doc.fixtures.map((incoming) => {
    const identity = stableRefreshIdentity(incoming, options?.targetKind);
    seenIdentities.add(identity);
    const previous = previousByIdentity.get(identity);
    if (!previous) {
      return withRefreshMetadata(incoming, {
        runId: options?.runId,
        identity,
        state: "new",
      });
    }
    const merge = mergeRefreshFixture(previous, incoming, {
      runId: options?.runId,
      identity,
      reviewed: isReviewedFixture(previous),
    });
    conflicts.push(...merge.conflicts);
    return merge.fixture;
  });

  const stale = previousFixtures
    .filter((fixture) => !seenIdentities.has(stableRefreshIdentity(fixture, options?.targetKind)))
    .map((fixture) =>
      withRefreshMetadata(fixture, {
        runId: options?.runId,
        identity: stableRefreshIdentity(fixture, options?.targetKind),
        state: "stale",
        stale: true,
      })
    );

  doc.fixtures = [...mergedCurrent, ...stale];
  doc.extractionWarnings = [
    ...doc.extractionWarnings,
    ...refreshMergeWarnings({
      updated: mergedCurrent.filter((fixture) => refreshState(fixture) === "updated").length,
      added: mergedCurrent.filter((fixture) => refreshState(fixture) === "new").length,
      stale: stale.length,
      conflicts: conflicts.length,
    }),
  ];
  doc.updatedAt = new Date().toISOString();

  for (const [fixtureId, record] of store.fixtures.entries()) {
    if (record.documentId === documentId) {
      store.fixtures.delete(fixtureId);
    }
  }
  indexFixtures(documentId, doc.fixtures);
  store.documents.set(documentId, doc);
  await persistIntakeDocument(toPersistedDocument(doc));

  return {
    document: documentOut(doc),
    fixtures: normalizeFixtureSeeds(doc.fixtures),
    warnings: doc.extractionWarnings,
  };
}

type RefreshMergeState = "new" | "updated" | "stale";

type RefreshMergeConflict = {
  fixtureId: string;
  field: string;
  previous: unknown;
  incoming: unknown;
};

const REFRESH_METADATA_KEY = "intakeRefresh";
const REFRESH_SCALAR_FIELDS = [
  "tag",
  "manufacturerRaw",
  "manufacturerNormalized",
  "modelNumberRaw",
  "modelNumberCleanGuess",
  "description",
  "quantity",
] as const;

function mergeRefreshFixture(
  previous: FixtureSeed,
  incoming: FixtureSeed,
  options: { runId?: string; identity: string; reviewed: boolean }
): { fixture: FixtureSeed; conflicts: RefreshMergeConflict[] } {
  const conflicts: RefreshMergeConflict[] = [];
  const fixture: FixtureSeed = {
    ...incoming,
    fixtureId: previous.fixtureId,
    status: options.reviewed ? previous.status : incoming.status,
    contacts: mergeContactRows(previous.contacts, incoming.contacts),
    searchHints: dedupeStrings([...previous.searchHints, ...incoming.searchHints]),
    sourceEvidence:
      incoming.sourceEvidence.length > 0 ? incoming.sourceEvidence : previous.sourceEvidence,
    scheduleProductImageFileId:
      incoming.scheduleProductImageFileId ?? previous.scheduleProductImageFileId ?? null,
    technicalAttributes: mergeRefreshTechnicalAttributes({
      previous: previous.technicalAttributes,
      incoming: incoming.technicalAttributes,
      reviewed: options.reviewed,
      conflicts,
      fixtureId: previous.fixtureId,
    }),
  };

  for (const field of REFRESH_SCALAR_FIELDS) {
    const previousValue = previous[field];
    const incomingValue = incoming[field];
    const next = mergeRefreshField({
      field,
      previousValue,
      incomingValue,
      reviewed: options.reviewed,
      fixtureId: previous.fixtureId,
      conflicts,
    });
    (fixture as Record<string, unknown>)[field] = next;
  }

  return {
    fixture: withRefreshMetadata(fixture, {
      runId: options.runId,
      identity: options.identity,
      state: "updated",
      conflicts,
    }),
    conflicts,
  };
}

function mergeRefreshTechnicalAttributes(input: {
  previous: Record<string, unknown>;
  incoming: Record<string, unknown>;
  reviewed: boolean;
  fixtureId: string;
  conflicts: RefreshMergeConflict[];
}): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...input.previous, ...input.incoming };
  const keys = new Set([...Object.keys(input.previous), ...Object.keys(input.incoming)]);
  for (const key of keys) {
    if (key === REFRESH_METADATA_KEY) continue;
    merged[key] = mergeRefreshField({
      field: `technicalAttributes.${key}`,
      previousValue: input.previous[key],
      incomingValue: input.incoming[key],
      reviewed: input.reviewed,
      fixtureId: input.fixtureId,
      conflicts: input.conflicts,
    });
  }
  return merged;
}

function mergeRefreshField(input: {
  field: string;
  previousValue: unknown;
  incomingValue: unknown;
  reviewed: boolean;
  fixtureId: string;
  conflicts: RefreshMergeConflict[];
}): unknown {
  if (isBlankRefreshValue(input.incomingValue)) return input.previousValue;
  if (isBlankRefreshValue(input.previousValue)) return input.incomingValue;
  if (!input.reviewed) return input.incomingValue;
  if (refreshValuesEqual(input.previousValue, input.incomingValue)) return input.incomingValue;

  input.conflicts.push({
    fixtureId: input.fixtureId,
    field: input.field,
    previous: input.previousValue,
    incoming: input.incomingValue,
  });
  return input.previousValue;
}

function withRefreshMetadata(
  seed: FixtureSeed,
  input: {
    runId?: string;
    identity: string;
    state: RefreshMergeState;
    stale?: boolean;
    conflicts?: RefreshMergeConflict[];
  }
): FixtureSeed {
  const now = new Date().toISOString();
  const existing =
    parseRefreshMetadata(seed.technicalAttributes[REFRESH_METADATA_KEY]) ?? {};
  const conflictSummary = input.conflicts?.map((conflict) => ({
    field: conflict.field,
    previous: conflict.previous,
    incoming: conflict.incoming,
  }));

  return {
    ...seed,
    technicalAttributes: {
      ...seed.technicalAttributes,
      [REFRESH_METADATA_KEY]: JSON.stringify({
        ...existing,
        stableIdentity: input.identity,
        state: input.state,
        sourceRunId: input.runId ?? existing.sourceRunId ?? null,
        lastSeenRunId: input.stale ? existing.lastSeenRunId ?? null : input.runId ?? null,
        staleRunId: input.stale ? input.runId ?? null : null,
        notSeenInLatestRun: Boolean(input.stale),
        reviewedOrLocked: isReviewedFixture(seed),
        conflicts: conflictSummary ?? existing.conflicts ?? [],
        updatedAt: now,
      }),
    },
  };
}

function refreshState(seed: FixtureSeed): string | null {
  const metadata = parseRefreshMetadata(seed.technicalAttributes[REFRESH_METADATA_KEY]);
  const state = metadata?.state;
  return typeof state === "string" ? state : null;
}

function refreshMergeWarnings(input: {
  updated: number;
  added: number;
  stale: number;
  conflicts: number;
}): string[] {
  const warnings: string[] = [
    `Refresh merge: ${input.updated} updated, ${input.added} new, ${input.stale} stale.`,
  ];
  if (input.conflicts > 0) {
    warnings.push(
      `Refresh merge preserved reviewed values and recorded ${input.conflicts} field conflict${input.conflicts === 1 ? "" : "s"}.`
    );
  }
  return warnings;
}

function stableRefreshIdentity(seed: FixtureSeed, targetKind?: "project" | "bid"): string {
  const bidder =
    targetKind === "bid"
      ? normalizeRefreshToken(
          stringAttribute(seed.technicalAttributes.bidderCompany) ??
            stringAttribute(seed.technicalAttributes.bidderContact)
        )
      : "";
  const tag = normalizeRefreshToken(seed.tag);
  if (tag) return `${targetKind ?? "project"}:${bidder}:tag:${tag}`;

  const manufacturer = normalizeRefreshToken(
    seed.manufacturerNormalized ?? seed.manufacturerRaw
  );
  const model = normalizeRefreshToken(seed.modelNumberCleanGuess ?? seed.modelNumberRaw);
  if (manufacturer || model) {
    return `${targetKind ?? "project"}:${bidder}:model:${manufacturer}|${model}`;
  }

  const description = normalizeRefreshToken(seed.description);
  if (description) {
    return `${targetKind ?? "project"}:${bidder}:description:${description.slice(0, 80)}`;
  }

  return `${targetKind ?? "project"}:${bidder}:fixture:${seed.fixtureId}`;
}

function isReviewedFixture(seed: FixtureSeed): boolean {
  if (seed.status === "approved_for_search") return true;
  const metadata = parseRefreshMetadata(seed.technicalAttributes[REFRESH_METADATA_KEY]);
  if (metadata) {
    const reviewed = metadata.reviewedOrLocked;
    if (reviewed === true) return true;
  }
  return Boolean(
    seed.technicalAttributes.reviewed === true ||
      seed.technicalAttributes.locked === true ||
      seed.technicalAttributes.manuallyReviewed === true
  );
}

function parseRefreshMetadata(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function mergeContactRows(
  previous: Array<Record<string, string>>,
  incoming: Array<Record<string, string>>
): Array<Record<string, string>> {
  const rows = [...previous, ...incoming];
  const seen = new Set<string>();
  const out: Array<Record<string, string>> = [];
  for (const row of rows) {
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function stringAttribute(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function isBlankRefreshValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function refreshValuesEqual(left: unknown, right: unknown): boolean {
  if (typeof left === "string" || typeof right === "string") {
    return normalizeRefreshToken(String(left ?? "")) === normalizeRefreshToken(String(right ?? ""));
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeRefreshToken(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

async function intakeFilesForDocument(
  doc: StoredDocument,
  bytes: Buffer
): Promise<DocumentFileInput[]> {
  const contextFiles = await loadLocalProjectContextDocumentFiles(doc.id).catch(() => []);
  const hasContextManifest = await hasLocalProjectContextManifest(doc.id).catch(() => false);
  if (contextFiles.length > 0 || hasContextManifest) {
    return dedupeDocumentFileInputs(contextFiles);
  }

  const anchorFile: DocumentFileInput = {
    id: doc.id,
    filename: doc.filename,
    mimeType: doc.contentType || guessMimeType(doc.filename),
    uploadedAt: doc.updatedAt,
    content: bytes,
  };
  return [anchorFile];
}

function dedupeDocumentFileInputs(files: DocumentFileInput[]): DocumentFileInput[] {
  const out: DocumentFileInput[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const size = file.content?.byteLength ?? 0;
    const key = `${file.filename.trim().toLowerCase()}|${size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(file);
  }
  return out;
}

function selectPrimaryScheduleFile(
  files: DocumentFileInput[],
  classifications: DocumentClassification[],
  candidates: FixtureCandidate[]
): DocumentFileInput | null {
  if (files.length === 0) return null;
  const scores = new Map<string, number>();
  const classificationByFileId = new Map(classifications.map((item) => [item.fileId, item]));

  for (const file of files) {
    const classification = classificationByFileId.get(file.id);
    let score = scoreFixtureScheduleOrderSource({
      file,
      classification,
      fixtures: candidates,
    });
    score += scheduleClassificationScore(classification);
    if (/\b(lighting|luminaire|fixture)[\s_-]*(schedule|sched)\b/i.test(file.filename)) score += 25;
    if (/\b(schedule|sched)\b/i.test(file.filename)) score += 10;
    scores.set(file.id, score);
  }

  return [...files].sort(
    (left, right) => (scores.get(right.id) ?? 0) - (scores.get(left.id) ?? 0)
  )[0] ?? null;
}

function scheduleClassificationScore(classification: DocumentClassification | undefined): number {
  if (!classification) return 0;
  const confidence = classification.confidence * 10;
  switch (classification.classification) {
    case "fixture_schedule":
      return 100 + confidence;
    case "lighting_schedule":
      return 90 + confidence;
    case "equipment_schedule":
      return 45 + confidence;
    case "reflected_ceiling_plan":
    case "floor_plan":
      return 10 + confidence;
    case "spec_book":
    case "catalog":
    case "submittal":
    case "quote":
      return -10 + confidence;
    default:
      return confidence;
  }
}

async function adoptPrimaryDocumentFile(
  doc: StoredDocument,
  file: DocumentFileInput
): Promise<void> {
  if (!file.content) return;
  const bytes = Buffer.from(file.content);
  const previousStoredPath = doc.storedPath;
  const storedPath = await saveIntakeDocumentBytes(doc.id, file.filename, bytes);
  if (previousStoredPath !== storedPath) {
    await deleteIntakeDocumentBytes(previousStoredPath).catch(() => undefined);
  }
  doc.filename = file.filename;
  doc.contentType = file.mimeType || guessMimeType(file.filename);
  doc.bytes = bytes;
  doc.storedPath = storedPath;
}

function formatClassificationReason(
  classification: DocumentClassification | undefined,
  fileCount: number,
  selectedFilename: string | undefined
): string | null {
  const reasons = classification?.reasons ?? [];
  const contextReason =
    fileCount > 1 && selectedFilename
      ? `Analyzed ${fileCount} project files and found fixture schedule rows in ${selectedFilename}`
      : null;
  const allReasons = [...reasons, contextReason].filter(
    (reason): reason is string => Boolean(reason?.trim())
  );
  return allReasons.length > 0 ? allReasons.join("; ") : null;
}

export async function listLocalIntakeDocuments(): Promise<ExtractionResult[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const bidDocumentIds = await listPersistedBidDocumentIds();
  return [...store.documents.values()]
    .filter((doc) => !bidDocumentIds.has(doc.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((doc) => ({
      document: documentOut(doc),
      fixtures: normalizeFixtureSeeds(doc.fixtures),
      warnings: doc.extractionWarnings,
    }));
}

export async function listLocalIntakeDocumentSummaries(): Promise<IntakeDocumentSummary[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const bidDocumentIds = await listPersistedBidDocumentIds();
  return [...store.documents.values()]
    .filter((doc) => !bidDocumentIds.has(doc.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((doc) => ({
      document: documentOut(doc),
      fixtureCount: doc.fixtures.length,
      warnings: doc.extractionWarnings,
    }));
}

export async function getLocalIntakeDocumentResult(
  documentId: string
): Promise<ExtractionResult> {
  await ensureLocalIntakeStoreHydrated();
  const doc = getStore().documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }
  return {
    document: documentOut(doc),
    fixtures: normalizeFixtureSeeds(doc.fixtures),
    warnings: doc.extractionWarnings,
  };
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
  const updatedAt = new Date();
  doc.updatedAt = updatedAt.toISOString();
  store.documents.set(documentId, doc);
  await updateFixtureIntakeDocumentProjectName(documentId, trimmed, updatedAt);
  return documentOut(doc);
}

export async function deleteLocalIntakeDocument(documentId: string): Promise<void> {
  await deleteLocalIntakeDocumentCascade(documentId, new Set());
}

async function deleteLocalIntakeDocumentCascade(
  documentId: string,
  visited: Set<string>
): Promise<void> {
  if (visited.has(documentId)) return;
  visited.add(documentId);

  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }

  const linkedBidDocumentIds = (
    await listPersistedBidLinks(documentId).catch(() => [])
  )
    .map((link) => link.bidDocumentId)
    .filter((bidDocumentId) => bidDocumentId && bidDocumentId !== documentId);
  for (const bidDocumentId of linkedBidDocumentIds) {
    if (getStore().documents.has(bidDocumentId)) {
      await deleteLocalIntakeDocumentCascade(bidDocumentId, visited);
    }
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
  await deleteLocalProjectContext(documentId);
  await removePersistedBidLinksForDocument(documentId);
}

export async function getLocalIntakeDocumentBytes(documentId: string): Promise<Buffer> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const doc = store.documents.get(documentId);
  if (!doc) {
    throw new LocalIntakeError("Document not found.", 404);
  }
  return loadLocalDocumentBytes(doc);
}

export async function getLocalIntakeFixture(fixtureId: string): Promise<FixtureSeed> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const record = store.fixtures.get(fixtureId);
  if (!record) {
    throw new LocalIntakeError("Fixture not found.", 404);
  }
  return normalizeFixtureSeedFromEvidence(record.seed);
}

export async function getLocalIntakeDocumentIdForFixture(
  fixtureId: string
): Promise<string | null> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const record = store.fixtures.get(fixtureId);
  if (record) return record.documentId;

  for (const doc of store.documents.values()) {
    if (doc.fixtures.some((fixture) => fixture.fixtureId === fixtureId)) {
      return doc.id;
    }
  }
  return null;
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

  const approved: FixtureSeed = {
    ...normalizeFixtureSeedFromEvidence(record.seed),
    status: "approved_for_search",
  };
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

  const updated = normalizeFixtureSeedFromEvidence(
    applyCanonicalScheduleFieldEdits(record.seed, fields, page)
  );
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
      payload: normalizeFixtureSeedFromEvidence(record.seed),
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

export async function saveLocalSpecSheetForSpecFindResult(
  result: SpecFindResult
): Promise<SpecFindResult> {
  await ensureLocalIntakeStoreHydrated();
  const record = getStore().fixtures.get(result.fixtureId);
  let prepared = withSourceProductImageUrl(result, record?.seed);
  const originalSpecSheetUrl = prepared.specSheetUrl?.trim();
  if (!originalSpecSheetUrl) return prepared;
  const fetchedPdf =
    prepared.fetchedSource?.mimeType === "application/pdf" &&
    prepared.fetchedSource.url.trim() === originalSpecSheetUrl;
  if (!isLikelySpecDocumentUrl(originalSpecSheetUrl) && !fetchedPdf) return prepared;
  let bytes: Buffer | null = null;
  if (
    prepared.savedSpecSheetOriginalUrl === originalSpecSheetUrl &&
    prepared.savedSpecSheetUrl &&
    prepared.savedSpecSheetFileId
  ) {
    return saveLocalProductImageForSpecFindResult(prepared, {
      sourceUrl: originalSpecSheetUrl,
      specSheetBytes: undefined,
      seed: record?.seed,
    });
  }

  assertLocalFixtureExists(prepared.fixtureId);
  bytes = await fetchSpecSheetPdfBytes(originalSpecSheetUrl);
  if (!bytes?.length) {
    throw new LocalIntakeError(
      `Could not download spec sheet for ${prepared.tag?.trim() || prepared.fixtureId}.`,
      502
    );
  }

  const fileId = deterministicSpecSheetFileId(originalSpecSheetUrl);
  const filename = specSheetFilename(prepared, record?.seed);
  const saved = await saveLocalFixtureGeneratedFile(
    prepared.fixtureId,
    filename,
    bytes,
    "application/pdf",
    { fileId }
  );

  prepared = {
    ...prepared,
    savedSpecSheetFileId: saved.id,
    savedSpecSheetFilename: saved.filename,
    savedSpecSheetOriginalUrl: originalSpecSheetUrl,
    savedSpecSheetUrl: localFixtureFileUrl(prepared.fixtureId, saved.id),
  };
  return saveLocalProductImageForSpecFindResult(prepared, {
    sourceUrl: originalSpecSheetUrl,
    specSheetBytes: bytes,
    seed: record?.seed,
  });
}

async function saveLocalProductImageForSpecFindResult(
  result: SpecFindResult,
  options: {
    sourceUrl: string;
    specSheetBytes?: Buffer;
    seed?: FixtureSeed;
  }
): Promise<SpecFindResult> {
  if (
    result.savedProductImageUrl &&
    result.savedProductImageFileId &&
    result.savedProductImageFilename
  ) {
    return {
      ...result,
      productImageUrl: result.savedProductImageUrl,
    };
  }

  let bytes: Buffer | undefined = options.specSheetBytes;
  if (!bytes?.length) {
    try {
      bytes = (await fetchSpecSheetPdfBytes(options.sourceUrl)) ?? undefined;
    } catch {
      bytes = undefined;
    }
  }
  if (!bytes?.length) return result;

  let png: Buffer | null = null;
  try {
    png = await extractFirstFixtureProductImageBufferFromPdfBytes(
      Uint8Array.from(bytes),
      { maxPages: 4 }
    );
  } catch {
    png = null;
  }
  if (!png?.length) return result;

  const fileId = deterministicProductImageFileId(options.sourceUrl);
  const filename = productImageFilename(result, options.seed);
  const saved = await saveLocalFixtureGeneratedFile(
    result.fixtureId,
    filename,
    png,
    "image/png",
    { fileId }
  );
  const savedUrl = localFixtureFileUrl(result.fixtureId, saved.id);

  return {
    ...result,
    productImageUrl: savedUrl,
    savedProductImageUrl: savedUrl,
    savedProductImageFileId: saved.id,
    savedProductImageFilename: saved.filename,
    savedProductImageSourceUrl: options.sourceUrl,
  };
}

function withSourceProductImageUrl(
  result: SpecFindResult,
  seed: FixtureSeed | undefined
): SpecFindResult {
  if (result.productImageUrl?.trim()) return result;
  const fileId = seed?.scheduleProductImageFileId?.trim();
  if (!fileId) return result;
  return {
    ...result,
    productImageUrl: localFixtureFileUrl(result.fixtureId, fileId),
  };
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
  const mirroredResults = results.map((result) =>
    normalizeModelConfigureResult(
      result,
      sourceTextForSpecFind(store.specFindResults.get(result.fixtureId)),
      store.fixtures.get(result.fixtureId)?.seed
    )
  );
  for (const result of mirroredResults) {
    store.modelConfigureResults.set(result.fixtureId, result);
  }
  await persistModelConfigureResults(mirroredResults);
}

export async function updateLocalModelConfiguratorSelections(input: {
  clearSegments?: string[];
  fixtureId: string;
  selections: Record<string, string>;
}): Promise<ResolvedFixture> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  const existing = store.modelConfigureResults.get(input.fixtureId);
  if (!existing) {
    throw new LocalIntakeError("Model configurator result not found.", 404);
  }

  const specFind = store.specFindResults.get(input.fixtureId);
  const sourceText = specFind?.fetchedSource?.pdfText ?? specFind?.fetchedSource?.text ?? null;
  const updated = syncResolvedFixtureWithConfiguratorMirror(existing, {
    mirror: buildConfiguratorMirror(existing, input.selections, {
      clearSegments: input.clearSegments,
      sourceText,
    }),
    sourceText,
  });

  store.modelConfigureResults.set(input.fixtureId, updated);
  await persistModelConfigureResults([updated]);
  return updated;
}

export async function getLocalModelConfigureResult(
  fixtureId: string
): Promise<ResolvedFixture | null> {
  await ensureLocalIntakeStoreHydrated();
  const result = getStore().modelConfigureResults.get(fixtureId);
  return result
    ? normalizeModelConfigureResult(
        result,
        sourceTextForSpecFind(getStore().specFindResults.get(fixtureId)),
        getStore().fixtures.get(fixtureId)?.seed
      )
    : null;
}

export async function listLocalModelConfigureResults(
  fixtureIds: string[]
): Promise<ResolvedFixture[]> {
  await ensureLocalIntakeStoreHydrated();
  const store = getStore();
  return fixtureIds
    .map((fixtureId) => store.modelConfigureResults.get(fixtureId))
    .filter((result): result is ResolvedFixture => result != null)
    .map((result) =>
      normalizeModelConfigureResult(
        result,
        sourceTextForSpecFind(store.specFindResults.get(result.fixtureId)),
        store.fixtures.get(result.fixtureId)?.seed
      )
    );
}

function sourceTextForSpecFind(result: SpecFindResult | null | undefined): string | null {
  return result?.fetchedSource?.pdfText ?? result?.fetchedSource?.text ?? null;
}

function normalizeModelConfigureResult(
  result: ResolvedFixture,
  sourceText?: string | null,
  seed?: FixtureSeed
): ResolvedFixture {
  const extractedValues = seed ? pdfExtractedValuesForOrderCode(seed) : undefined;
  const productFamilyFallbacks = productFamilyFallbacksForSeed(seed);
  if (!result.configuratorMirror) {
    return syncResolvedFixtureWithConfiguratorMirror(ensureConfiguratorMirror(result), {
      extractedValues,
      productFamilyFallbacks,
      sourceText,
    });
  }
  return syncResolvedFixtureWithConfiguratorMirror(result, {
    extractedValues,
    productFamilyFallbacks,
    sourceText,
  });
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
  contentType = "image/png",
  options?: { fileId?: string }
): Promise<FixtureAttachedFile> {
  assertLocalFixtureExists(fixtureId);
  const store = getStore();
  const id = options?.fileId ?? randomUUID();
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
  const persisted = persistedFixtureFileRef(fixtureId, fileId);
  const cached = store.fixtureFiles.get(fixtureId)?.get(fileId);
  if (cached && !persisted) return cached;
  if (cached && persisted) {
    const refreshedBytes = await loadPersistedFixtureFile(
      fixtureId,
      fileId,
      persisted.filename
    );
    if (!refreshedBytes?.length || refreshedBytes.length === cached.bytes.length) {
      return cached;
    }

    const refreshed: StoredFixtureFile = {
      ...cached,
      filename: persisted.filename,
      contentType: persisted.contentType,
      size: refreshedBytes.length,
      bytes: refreshedBytes,
    };
    const byFixture = store.fixtureFiles.get(fixtureId) ?? new Map<string, StoredFixtureFile>();
    byFixture.set(fileId, refreshed);
    store.fixtureFiles.set(fixtureId, byFixture);
    return refreshed;
  }

  if (!persisted) {
    const recoveredBytes = await loadPersistedFixtureFile(fixtureId, fileId, `${fileId}.png`);
    if (!recoveredBytes?.length) {
      throw new LocalIntakeError("File not found.", 404);
    }

    const seed = store.fixtures.get(fixtureId)?.seed;
    const stored: StoredFixtureFile = {
      id: fileId,
      fixtureId,
      filename: `${seed?.tag ?? fixtureId}-schedule-product.png`,
      contentType: "image/png",
      size: recoveredBytes.length,
      uploadedAt: new Date().toISOString(),
      bytes: recoveredBytes,
    };

    const byFixture = store.fixtureFiles.get(fixtureId) ?? new Map<string, StoredFixtureFile>();
    byFixture.set(fileId, stored);
    store.fixtureFiles.set(fixtureId, byFixture);
    return stored;
  }

  const bytes = await loadPersistedFixtureFile(fixtureId, fileId, persisted.filename);
  if (!bytes?.length) {
    throw new LocalIntakeError("File not found.", 404);
  }

  const stored: StoredFixtureFile = {
    id: fileId,
    fixtureId,
    filename: persisted.filename,
    contentType: persisted.contentType,
    size: bytes.length,
    uploadedAt: new Date().toISOString(),
    bytes,
  };

  const byFixture = store.fixtureFiles.get(fixtureId) ?? new Map<string, StoredFixtureFile>();
  byFixture.set(fileId, stored);
  store.fixtureFiles.set(fixtureId, byFixture);
  return stored;
}

async function loadLocalDocumentBytes(doc: StoredDocument): Promise<Buffer> {
  if (doc.bytes?.length) return doc.bytes;
  try {
    const bytes = await readIntakeDocumentBytes(doc.storedPath);
    doc.bytes = bytes;
    return bytes;
  } catch {
    throw new LocalIntakeError("Document file not found.", 404);
  }
}

function persistedFixtureFileRef(
  fixtureId: string,
  fileId: string
): { filename: string; contentType: string } | null {
  const store = getStore();
  const seed = store.fixtures.get(fixtureId)?.seed;
  if (seed?.scheduleProductImageFileId === fileId) {
    return {
      filename: `${seed.tag ?? fixtureId}-schedule-product.png`,
      contentType: "image/png",
    };
  }

  const specFind = store.specFindResults.get(fixtureId);
  if (specFind?.savedProductImageFileId === fileId && specFind.savedProductImageFilename) {
    return {
      filename: specFind.savedProductImageFilename,
      contentType: "image/png",
    };
  }
  if (specFind?.savedSpecSheetFileId === fileId && specFind.savedSpecSheetFilename) {
    return {
      filename: specFind.savedSpecSheetFilename,
      contentType: "application/pdf",
    };
  }

  return null;
}

export class LocalIntakeError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LocalIntakeError";
    this.status = status;
  }
}

function deterministicSpecSheetFileId(url: string): string {
  const digest = createHash("sha256").update(url).digest("hex").slice(0, 24);
  return `spec-sheet-${digest}`;
}

function deterministicProductImageFileId(url: string): string {
  const digest = createHash("sha256").update(`${url}:product-image`).digest("hex").slice(0, 24);
  return `product-image-${digest}`;
}

function localFixtureFileUrl(fixtureId: string, fileId: string): string {
  return `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(fixtureId)}/files/${encodeURIComponent(fileId)}?inline=1`;
}

function specSheetFilename(result: SpecFindResult, seed?: FixtureSeed): string {
  const parts = [
    seed?.tag ?? result.tag,
    result.manufacturer,
    seed?.modelNumberRaw ?? seed?.modelNumberCleanGuess,
    "spec-sheet",
  ]
    .map((part) => safeFilenamePart(part))
    .filter(Boolean);
  return `${parts.join("_") || "spec-sheet"}.pdf`;
}

function productImageFilename(result: SpecFindResult, seed?: FixtureSeed): string {
  const parts = [
    seed?.tag ?? result.tag,
    result.manufacturer,
    seed?.modelNumberRaw ?? seed?.modelNumberCleanGuess,
    "product-image",
  ]
    .map((part) => safeFilenamePart(part))
    .filter(Boolean);
  return `${parts.join("_") || "product-image"}.png`;
}

function safeFilenamePart(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .replace(/[^\w.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".xlsm")) return "application/vnd.ms-excel.sheet.macroEnabled.12";
  if (lower.endsWith(".csv")) return "text/csv";
  return "application/octet-stream";
}
