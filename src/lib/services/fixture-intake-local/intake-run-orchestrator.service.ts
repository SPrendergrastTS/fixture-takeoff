import { randomUUID } from "node:crypto";

import {
  isEmailBidUploadFile,
  isSupportedBidUploadFile,
  isZipBidUploadFile,
  unsupportedBidUploadMessage,
} from "@/lib/fixture-intake/bid-upload";
import { extractBidEmailPackageFiles } from "@/lib/fixture-intake/bid-email-server";
import { extractSupportedBidFilesFromZip } from "@/lib/fixture-intake/bid-upload-server";
import type { BidComparisonResponse } from "@/lib/fixture-intake/bids";
import type { ExtractionResult, IntakeDocument } from "@/lib/fixture-intake/types";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import { inferBidVendorName } from "@/lib/services/fixture-intake/bid-comparison.service";
import {
  runFixtureIntakeOemResolution,
  type FixtureIntakeOemResolutionProgressEvent,
} from "@/lib/services/fixture-intake/oem-resolution.service";
import type {
  FixtureIntakeRunMode,
  FixtureIntakeRunRow,
  FixtureIntakeRunTargetKind,
} from "@/lib/repos/fixture-intake-run.repo";
import {
  createFixtureIntakeFiles,
  createFixtureIntakeRun,
  getFixtureIntakeRun,
  listFixtureIntakeFiles,
  updateFixtureIntakeRun,
} from "@/lib/repos/fixture-intake-run.repo";
import {
  extractLocalIntakeDocument,
  getLocalFixtureFileBytes,
  getLocalIntakeDocumentResult,
  LocalIntakeError,
  mergeLocalIntakeRefreshDocument,
  saveLocalSpecSheetForSpecFindResult,
  setLocalModelConfigureResults,
  setLocalSpecFindResults,
  uploadLocalIntakeProject,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import { getLocalBidComparison } from "@/lib/services/fixture-intake-local/bid-api.service";
import {
  listPersistedBidLinks,
  upsertPersistedBidLink,
} from "@/lib/services/fixture-intake-local/bid-persistence.service";
import {
  buildLocalProjectContextLines,
  replaceLocalProjectContextFiles,
} from "@/lib/services/fixture-intake-local/project-context.service";

export type IntakeRunStartInput =
  | {
      targetKind: "project";
      mode: "intake";
      files: File[];
      projectName?: string | null;
      resolveOem?: boolean;
    }
  | {
      targetKind: "project";
      mode: "refresh";
      projectDocumentId: string;
      files?: File[];
      resolveOem?: boolean;
    }
  | {
      targetKind: "bid";
      mode: "intake";
      projectDocumentId: string;
      files: File[];
      resolveOem?: boolean;
    }
  | {
      targetKind: "bid";
      mode: "refresh";
      projectDocumentId: string;
      bidDocumentId: string;
      files?: File[];
      resolveOem?: boolean;
    };

export type IntakeRunStatusResponse = {
  id: string;
  targetKind: FixtureIntakeRunTargetKind;
  mode: FixtureIntakeRunMode;
  status: FixtureIntakeRunRow["status"];
  step: string;
  documentId: string | null;
  projectDocumentId: string | null;
  bidDocumentId: string | null;
  inputSummary: unknown;
  resultSummary: unknown;
  errorMessage: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
  files: Array<{
    id: string;
    runId: string;
    documentId: string | null;
    role: string;
    filename: string;
    contentType: string | null;
    sizeBytes: number;
    sourcePath: string | null;
    storedPath: string | null;
    extractionStatus: string;
    warnings: string[];
    updatedAt: Date;
    createdAt: Date;
  }>;
};

type PreparedIntakeRun = {
  runId: string;
  targetKind: FixtureIntakeRunTargetKind;
  mode: FixtureIntakeRunMode;
  documentId: string;
  projectDocumentId: string | null;
  bidDocumentId: string | null;
  files: File[];
  resolveOem: boolean;
  initialDocument?: IntakeDocument;
};

export type RunExecutionPayload =
  | { kind: "project"; extraction: ExtractionResult }
  | { kind: "bid"; extraction: ExtractionResult; comparison: BidComparisonResponse };

const globalForRuns = globalThis as typeof globalThis & {
  __fixtureIntakeRunPromises?: Map<string, Promise<RunExecutionPayload>>;
};

const STALE_RUNNING_RUN_MS = 60_000;
const STALLED_ACTIVE_RUN_MS = 5 * 60_000;

function activeRunPromises(): Map<string, Promise<RunExecutionPayload>> {
  globalForRuns.__fixtureIntakeRunPromises ??= new Map();
  return globalForRuns.__fixtureIntakeRunPromises;
}

export async function startFixtureIntakeRun(
  input: IntakeRunStartInput,
  options?: { awaitCompletion?: boolean }
): Promise<{
  run: IntakeRunStatusResponse;
  document?: IntakeDocument;
  payload?: RunExecutionPayload;
}> {
  const runId = randomUUID();
  await createFixtureIntakeRun({
    id: runId,
    targetKind: input.targetKind,
    mode: input.mode,
    projectDocumentId: "projectDocumentId" in input ? input.projectDocumentId : null,
    bidDocumentId: "bidDocumentId" in input ? input.bidDocumentId : null,
    inputSummary: inputSummary(input),
  });

  try {
    await updateFixtureIntakeRun(runId, {
      status: "running",
      step: "upload",
      startedAt: new Date(),
    });
    const prepared = await prepareIntakeRun(runId, input);
    await recordRunFiles(runId, prepared);

    const promise = executePreparedRun(prepared).finally(() => {
      activeRunPromises().delete(runId);
    });
    promise.catch(() => undefined);
    activeRunPromises().set(runId, promise);

    if (options?.awaitCompletion) {
      const payload = await promise;
      return {
        run: await getIntakeRunStatus(runId),
        document: prepared.initialDocument,
        payload,
      };
    }

    return {
      run: await getIntakeRunStatus(runId),
      document: prepared.initialDocument,
    };
  } catch (error) {
    await failRun(runId, error);
    throw error;
  }
}

export async function waitForFixtureIntakeRun(
  runId: string
): Promise<RunExecutionPayload | null> {
  const promise = activeRunPromises().get(runId);
  return promise ? promise : null;
}

export async function getIntakeRunStatus(runId: string): Promise<IntakeRunStatusResponse> {
  let run = await getFixtureIntakeRun(runId);
  if (!run) {
    throw new LocalIntakeError("Fixture intake run not found.", 404);
  }

  if (runIsStale(run)) {
    run = await updateFixtureIntakeRun(runId, {
      status: "failed",
      step: "failed",
      errorMessage: "Intake worker stopped before completing. Please retry this run.",
      finishedAt: new Date(),
    });
  }

  const files = await listFixtureIntakeFiles({ runId });
  return {
    ...run,
    inputSummary: parseJson(run.inputSummaryJson, {}),
    resultSummary: parseJson(run.resultSummaryJson, null),
    files: files.map((file) => ({
      ...file,
      warnings: parseStringArrayJson(file.warningsJson),
    })),
  };
}

function runIsStale(run: FixtureIntakeRunRow): boolean {
  if (run.status !== "running" && run.status !== "queued") return false;
  const staleAfterMs = activeRunPromises().has(run.id)
    ? STALLED_ACTIVE_RUN_MS
    : STALE_RUNNING_RUN_MS;
  const lastTouched = run.updatedAt instanceof Date ? run.updatedAt : new Date(run.updatedAt);
  return Date.now() - lastTouched.getTime() > staleAfterMs;
}

async function prepareIntakeRun(
  runId: string,
  input: IntakeRunStartInput
): Promise<PreparedIntakeRun> {
  const files = await normalizeIntakePackageFiles(input.targetKind, input.files ?? []);
  if (input.mode === "intake" && files.length === 0) {
    throw new LocalIntakeError("At least one file is required.", 400);
  }

  if (input.targetKind === "project" && input.mode === "intake") {
    const document = await uploadLocalIntakeProject(files, {
      projectName: input.projectName ?? null,
    });
    await updateFixtureIntakeRun(runId, {
      documentId: document.id,
      projectDocumentId: document.id,
      step: "queued",
    });
    return {
      runId,
      targetKind: "project",
      mode: "intake",
      documentId: document.id,
      projectDocumentId: document.id,
      bidDocumentId: null,
      files,
      resolveOem: input.resolveOem ?? true,
      initialDocument: document,
    };
  }

  if (input.targetKind === "project" && input.mode === "refresh") {
    if (files.length > 0) {
      await replaceLocalProjectContextFiles(input.projectDocumentId, files, { analyze: false });
    }
    const existing = await getLocalIntakeDocumentResult(input.projectDocumentId);
    await updateFixtureIntakeRun(runId, {
      documentId: input.projectDocumentId,
      projectDocumentId: input.projectDocumentId,
      step: "queued",
    });
    return {
      runId,
      targetKind: "project",
      mode: "refresh",
      documentId: input.projectDocumentId,
      projectDocumentId: input.projectDocumentId,
      bidDocumentId: null,
      files,
      resolveOem: input.resolveOem ?? true,
      initialDocument: existing.document,
    };
  }

  if (input.targetKind === "bid" && input.mode === "intake") {
    const spec = await getLocalIntakeDocumentResult(input.projectDocumentId);
    const document = await uploadLocalIntakeProject(files, {
      projectName: spec.document.projectName ?? spec.document.filename,
    });
    const uploadedAt = new Date().toISOString();
    await upsertPersistedBidLink({
      specDocumentId: input.projectDocumentId,
      bidDocumentId: document.id,
      uploadedAt,
      vendorName: inferBidVendorName(document, []),
      fixtureDecisions: {},
      fixtureLinks: {},
    });
    await updateFixtureIntakeRun(runId, {
      documentId: document.id,
      projectDocumentId: input.projectDocumentId,
      bidDocumentId: document.id,
      step: "queued",
    });
    return {
      runId,
      targetKind: "bid",
      mode: "intake",
      documentId: document.id,
      projectDocumentId: input.projectDocumentId,
      bidDocumentId: document.id,
      files,
      resolveOem: input.resolveOem ?? true,
      initialDocument: document,
    };
  }

  if (input.targetKind === "bid" && input.mode === "refresh") {
    if (files.length > 0) {
      await replaceLocalProjectContextFiles(input.bidDocumentId, files, { analyze: false });
    }
    const existing = await getLocalIntakeDocumentResult(input.bidDocumentId);
    await ensureBidLink(input.projectDocumentId, input.bidDocumentId, existing.document);
    await updateFixtureIntakeRun(runId, {
      documentId: input.bidDocumentId,
      projectDocumentId: input.projectDocumentId,
      bidDocumentId: input.bidDocumentId,
      step: "queued",
    });
    return {
      runId,
      targetKind: "bid",
      mode: "refresh",
      documentId: input.bidDocumentId,
      projectDocumentId: input.projectDocumentId,
      bidDocumentId: input.bidDocumentId,
      files,
      resolveOem: input.resolveOem ?? true,
      initialDocument: existing.document,
    };
  }

  throw new LocalIntakeError("Unsupported intake run input.", 400);
}

async function executePreparedRun(prepared: PreparedIntakeRun): Promise<RunExecutionPayload> {
  try {
    const previous =
      prepared.mode === "refresh"
        ? await getLocalIntakeDocumentResult(prepared.documentId).catch(() => null)
        : null;
    await updateFixtureIntakeRun(prepared.runId, { step: "extract" });
    let extraction = await extractLocalIntakeDocument(prepared.documentId, {
      useVision: prepared.resolveOem,
      attachProductImages: false,
    });

    if (prepared.mode === "refresh" && previous) {
      await updateFixtureIntakeRun(prepared.runId, { step: "merge" });
      extraction = await mergeLocalIntakeRefreshDocument(
        prepared.documentId,
        previous.fixtures,
        {
          runId: prepared.runId,
          targetKind: prepared.targetKind,
        }
      );
    }

    let enrichmentSummary: Awaited<ReturnType<typeof enrichExtraction>> | null = null;
    if (prepared.resolveOem) {
      await updateFixtureIntakeRun(prepared.runId, { step: "enrich" });
      enrichmentSummary = await enrichExtraction(prepared.runId, prepared.documentId, extraction);
    }

    if (prepared.targetKind === "bid" && prepared.projectDocumentId && prepared.bidDocumentId) {
      await updateFixtureIntakeRun(prepared.runId, { step: "comparison" });
      await upsertBidLinkAfterExtraction(
        prepared.projectDocumentId,
        prepared.bidDocumentId,
        extraction
      );
      const comparison = await getLocalBidComparison(prepared.projectDocumentId);
      await succeedRun(prepared.runId, {
        fixtureCount: extraction.fixtures.length,
        warnings: extraction.warnings ?? [],
        enrichment: enrichmentSummary,
        bidCount: comparison.bids.length,
      });
      return { kind: "bid", extraction, comparison };
    }

    await succeedRun(prepared.runId, {
      fixtureCount: extraction.fixtures.length,
      warnings: extraction.warnings ?? [],
      enrichment: enrichmentSummary,
    });
    return { kind: "project", extraction };
  } catch (error) {
    await failRun(prepared.runId, error);
    throw error;
  }
}

async function enrichExtraction(
  runId: string,
  documentId: string,
  extraction: ExtractionResult
): Promise<{
  attemptedFixtures: number;
  specFindResults: number;
  modelConfigureResults: number;
}> {
  const searchable = extraction.fixtures.filter(isFixtureSearchable);
  if (searchable.length === 0) {
    return { attemptedFixtures: 0, specFindResults: 0, modelConfigureResults: 0 };
  }

  const projectContextLines = await buildLocalProjectContextLines(documentId).catch(() => []);
  const resolution = await runFixtureIntakeOemResolution(searchable, {
    projectContextLines,
    deepSearch: true,
    onProgress: async (event) => {
      await updateFixtureIntakeRun(runId, {
        step: formatEnrichmentProgressStep(event),
      }).catch(() => undefined);
    },
    prepareSpecFindResult: saveLocalSpecSheetForSpecFindResult,
    loadFileBytes: async (fixtureId, fileId) =>
      (await getLocalFixtureFileBytes(fixtureId, fileId).catch(() => null))?.bytes ?? null,
  });
  await setLocalSpecFindResults(resolution.specFindResults);
  await setLocalModelConfigureResults(resolution.modelConfigureResults);
  return {
    attemptedFixtures: searchable.length,
    specFindResults: resolution.specFindResults.length,
    modelConfigureResults: resolution.modelConfigureResults.length,
  };
}

function formatEnrichmentProgressStep(event: FixtureIntakeOemResolutionProgressEvent): string {
  const progress = event.event;
  const tag = progress.tag?.trim() || progress.fixtureId;
  const safeTag = tag.replace(/\s+/g, "-").slice(0, 32);
  return `enrich:${event.stage}:${progress.phase}:${safeTag}`;
}

async function ensureBidLink(
  specDocumentId: string,
  bidDocumentId: string,
  document: IntakeDocument
): Promise<void> {
  const links = await listPersistedBidLinks(specDocumentId);
  const existing = links.find((link) => link.bidDocumentId === bidDocumentId);
  if (existing) return;
  await upsertPersistedBidLink({
    specDocumentId,
    bidDocumentId,
    uploadedAt: new Date().toISOString(),
    vendorName: inferBidVendorName(document, []),
    fixtureDecisions: {},
    fixtureLinks: {},
  });
}

async function upsertBidLinkAfterExtraction(
  specDocumentId: string,
  bidDocumentId: string,
  extraction: ExtractionResult
): Promise<void> {
  const links = await listPersistedBidLinks(specDocumentId);
  const existing = links.find((link) => link.bidDocumentId === bidDocumentId);
  await upsertPersistedBidLink({
    specDocumentId,
    bidDocumentId,
    uploadedAt: existing?.uploadedAt ?? new Date().toISOString(),
    vendorName:
      existing?.vendorName ??
      inferBidVendorName(extraction.document, extraction.fixtures),
    fixtureDecisions: existing?.fixtureDecisions ?? {},
    fixtureLinks: existing?.fixtureLinks ?? {},
  });
}

async function normalizeIntakePackageFiles(
  targetKind: FixtureIntakeRunTargetKind,
  files: File[]
): Promise<File[]> {
  const out: File[] = [];
  for (const file of dedupeFiles(files.filter((item) => item.size > 0))) {
    if (targetKind === "bid" && !isSupportedBidUploadFile(file)) {
      throw new LocalIntakeError(unsupportedBidUploadMessage(file), 415);
    }
    if (isZipBidUploadFile(file)) {
      const extracted = await extractSupportedBidFilesFromZip(file);
      out.push(...(extracted.length > 0 ? extracted : [file]));
      continue;
    }
    if (isEmailBidUploadFile(file)) {
      const extracted = await extractBidEmailPackageFiles(file);
      out.push(...(extracted.length > 0 ? extracted : [file]));
      continue;
    }
    out.push(file);
  }
  return dedupeFiles(out);
}

async function recordRunFiles(runId: string, prepared: PreparedIntakeRun): Promise<void> {
  await createFixtureIntakeFiles(
    prepared.files.map((file) => ({
      id: randomUUID(),
      runId,
      documentId: prepared.documentId,
      role: prepared.targetKind,
      filename: file.name,
      contentType: file.type || null,
      sizeBytes: file.size,
      sourcePath: file.name,
      extractionStatus: "accepted",
    }))
  );
}

async function succeedRun(runId: string, resultSummary: unknown): Promise<void> {
  await updateFixtureIntakeRun(runId, {
    status: "succeeded",
    step: "complete",
    resultSummary,
    errorMessage: null,
    finishedAt: new Date(),
  });
}

async function failRun(runId: string, error: unknown): Promise<void> {
  await updateFixtureIntakeRun(runId, {
    status: "failed",
    step: "failed",
    errorMessage: error instanceof Error ? error.message : String(error),
    finishedAt: new Date(),
  }).catch(() => undefined);
}

function inputSummary(input: IntakeRunStartInput): Record<string, unknown> {
  const files = "files" in input ? input.files ?? [] : [];
  return {
    targetKind: input.targetKind,
    mode: input.mode,
    projectDocumentId: "projectDocumentId" in input ? input.projectDocumentId : null,
    bidDocumentId: "bidDocumentId" in input ? input.bidDocumentId : null,
    fileCount: files.length,
    files: files.map((file) => ({
      name: file.name,
      size: file.size,
      type: file.type || null,
    })),
    resolveOem: input.resolveOem ?? true,
  };
}

function parseJson(value: string | null, fallback: unknown): unknown {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function parseStringArrayJson(value: string | null): string[] {
  const parsed = parseJson(value, []);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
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
