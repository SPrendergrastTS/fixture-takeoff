import { db } from "@/lib/repos/db";

export type FixtureIntakeRunStatus = "queued" | "running" | "succeeded" | "failed";
export type FixtureIntakeRunTargetKind = "project" | "bid";
export type FixtureIntakeRunMode = "intake" | "refresh";

export type FixtureIntakeRunRow = {
  id: string;
  targetKind: FixtureIntakeRunTargetKind;
  mode: FixtureIntakeRunMode;
  status: FixtureIntakeRunStatus;
  step: string;
  documentId: string | null;
  projectDocumentId: string | null;
  bidDocumentId: string | null;
  inputSummaryJson: string;
  resultSummaryJson: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
};

export type FixtureIntakeFileRow = {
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
  warningsJson: string;
  updatedAt: Date;
  createdAt: Date;
};

export async function createFixtureIntakeRun(data: {
  id: string;
  targetKind: FixtureIntakeRunTargetKind;
  mode: FixtureIntakeRunMode;
  documentId?: string | null;
  projectDocumentId?: string | null;
  bidDocumentId?: string | null;
  inputSummary?: unknown;
}): Promise<FixtureIntakeRunRow> {
  return db.fixtureIntakeRun.create({
    data: {
      id: data.id,
      targetKind: data.targetKind,
      mode: data.mode,
      status: "queued",
      step: "queued",
      documentId: data.documentId ?? null,
      projectDocumentId: data.projectDocumentId ?? null,
      bidDocumentId: data.bidDocumentId ?? null,
      inputSummaryJson: JSON.stringify(data.inputSummary ?? {}),
      resultSummaryJson: null,
      errorMessage: null,
      startedAt: null,
      finishedAt: null,
    },
  }) as Promise<FixtureIntakeRunRow>;
}

export async function updateFixtureIntakeRun(
  runId: string,
  data: Partial<{
    status: FixtureIntakeRunStatus;
    step: string;
    documentId: string | null;
    projectDocumentId: string | null;
    bidDocumentId: string | null;
    inputSummary: unknown;
    resultSummary: unknown;
    errorMessage: string | null;
    startedAt: Date | null;
    finishedAt: Date | null;
  }>
): Promise<FixtureIntakeRunRow> {
  const update: Record<string, unknown> = {};
  if (data.status) update.status = data.status;
  if (data.step) update.step = data.step;
  if ("documentId" in data) update.documentId = data.documentId ?? null;
  if ("projectDocumentId" in data) update.projectDocumentId = data.projectDocumentId ?? null;
  if ("bidDocumentId" in data) update.bidDocumentId = data.bidDocumentId ?? null;
  if ("inputSummary" in data) update.inputSummaryJson = JSON.stringify(data.inputSummary ?? {});
  if ("resultSummary" in data) {
    update.resultSummaryJson =
      data.resultSummary === undefined ? null : JSON.stringify(data.resultSummary ?? null);
  }
  if ("errorMessage" in data) update.errorMessage = data.errorMessage ?? null;
  if ("startedAt" in data) update.startedAt = data.startedAt ?? null;
  if ("finishedAt" in data) update.finishedAt = data.finishedAt ?? null;

  return db.fixtureIntakeRun.update({
    where: { id: runId },
    data: update,
  }) as Promise<FixtureIntakeRunRow>;
}

export async function getFixtureIntakeRun(
  runId: string
): Promise<FixtureIntakeRunRow | null> {
  return db.fixtureIntakeRun.findUnique({ where: { id: runId } }) as Promise<
    FixtureIntakeRunRow | null
  >;
}

export async function listFixtureIntakeRuns(where?: {
  documentId?: string;
  projectDocumentId?: string;
  bidDocumentId?: string;
  status?: FixtureIntakeRunStatus;
}): Promise<FixtureIntakeRunRow[]> {
  return db.fixtureIntakeRun.findMany({
    where,
    orderBy: { createdAt: "desc" },
  }) as Promise<FixtureIntakeRunRow[]>;
}

export async function createFixtureIntakeFiles(
  files: Array<{
    id: string;
    runId: string;
    documentId?: string | null;
    role: string;
    filename: string;
    contentType?: string | null;
    sizeBytes: number;
    sourcePath?: string | null;
    storedPath?: string | null;
    extractionStatus?: string;
    warnings?: string[];
  }>
): Promise<void> {
  if (files.length === 0) return;
  await db.fixtureIntakeFile.createMany({
    data: files.map((file) => ({
      id: file.id,
      runId: file.runId,
      documentId: file.documentId ?? null,
      role: file.role,
      filename: file.filename,
      contentType: file.contentType ?? null,
      sizeBytes: file.sizeBytes,
      sourcePath: file.sourcePath ?? file.filename,
      storedPath: file.storedPath ?? null,
      extractionStatus: file.extractionStatus ?? "queued",
      warningsJson: JSON.stringify(file.warnings ?? []),
    })),
  });
}

export async function listFixtureIntakeFiles(where: {
  runId?: string;
  documentId?: string;
}): Promise<FixtureIntakeFileRow[]> {
  return db.fixtureIntakeFile.findMany({
    where,
    orderBy: { createdAt: "asc" },
  }) as Promise<FixtureIntakeFileRow[]>;
}
