import {
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

import {
  storageReadCandidatePaths,
  takeoffStoragePath,
} from "@/lib/services/local-storage-root.service";

type StoredFileRow = {
  id: string;
  originalName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  organizationId: string | null;
  uploadedById: string | null;
};

type DrawingUploadRow = {
  id: string;
  storedFileId: string;
  originalFileName: string;
  pageCount: number | null;
  label: string | null;
  organizationId: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type FixtureScheduleExtractionRunRow = {
  id: string;
  drawingUploadId: string;
  status: string;
  step: string | null;
  attempt: number;
  lockedAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  traceJson: string | null;
  previewJson: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type FixtureScheduleRow = {
  id: string;
  drawingUploadId: string;
  extractionRunId: string | null;
  committedAt: Date;
  organizationId: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type FixtureScheduleLineRow = {
  id: string;
  fixtureScheduleId: string;
  tag: string;
  sortIndex: number;
  quantity: number;
  description: string | null;
  manufacturer: string | null;
  catalogNumber: string | null;
  model: string | null;
  lampType: string | null;
  wattage: string | null;
  load: string | null;
  wattsPerFoot: string | null;
  driver: string | null;
  voltage: string | null;
  mounting: string | null;
  dimming: string | null;
  colorTemp: string | null;
  lumens: string | null;
  roomOrArea: string | null;
  sheetReference: string | null;
  remarks: string | null;
  extraFieldsJson: string | null;
  sourcePageNumbersJson: string | null;
  confidence: number | null;
  manufacturerEnrichmentJson: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type FixtureAgentMemoryRow = {
  id: string;
  payloadJson: string;
  updatedAt: Date;
};

type FixtureIntakeDocumentRow = {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  storedPath: string;
  documentType: string;
  status: string;
  classificationReason: string | null;
  extractionWarningsJson: string;
  updatedAt: Date;
  createdAt: Date;
};

type FixtureIntakeSeedRow = {
  fixtureId: string;
  documentId: string;
  seedJson: string;
  updatedAt: Date;
  createdAt: Date;
};

type FixtureIntakeResultRow = {
  fixtureId: string;
  resultJson: string;
  updatedAt: Date;
  createdAt: Date;
};

type FixtureIntakeBidLinkRow = {
  specDocumentId: string;
  bidDocumentId: string;
  linkJson: string;
  uploadedAt: string;
  updatedAt: Date;
  createdAt: Date;
};

type FixtureIntakeRunRow = {
  id: string;
  targetKind: string;
  mode: string;
  status: string;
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

type FixtureIntakeFileRow = {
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

type ProcurementQuestionRow = {
  id: string;
  projectDocumentId: string;
  dedupeKey: string;
  status: string;
  questionJson: string;
  updatedAt: Date;
  createdAt: Date;
};

type LocalDbState = {
  storedFiles: StoredFileRow[];
  drawingUploads: DrawingUploadRow[];
  fixtureScheduleExtractionRuns: FixtureScheduleExtractionRunRow[];
  fixtureSchedules: FixtureScheduleRow[];
  fixtureScheduleLines: FixtureScheduleLineRow[];
  fixtureAgentMemories: FixtureAgentMemoryRow[];
  fixtureIntakeDocuments: FixtureIntakeDocumentRow[];
  fixtureIntakeSeeds: FixtureIntakeSeedRow[];
  fixtureIntakeSpecFindResults: FixtureIntakeResultRow[];
  fixtureIntakeModelConfigureResults: FixtureIntakeResultRow[];
  fixtureIntakeBidLinks: FixtureIntakeBidLinkRow[];
  fixtureIntakeRuns: FixtureIntakeRunRow[];
  fixtureIntakeFiles: FixtureIntakeFileRow[];
  procurementQuestions: ProcurementQuestionRow[];
};

type SortOrder = "asc" | "desc";

type WhereValue = string | number | null | { notIn?: string[] };
type WhereClause = Record<string, WhereValue>;

const DB_PATH = takeoffStoragePath("local-db.json");
const DB_LOCK_PATH = `${DB_PATH}.lock`;
const WRITE_LOCK_TIMEOUT_MS = 15_000;
const WRITE_LOCK_STALE_MS = 60_000;
const READ_CACHE_TTL_MS = 5_000;

const EMPTY_STATE: LocalDbState = {
  storedFiles: [],
  drawingUploads: [],
  fixtureScheduleExtractionRuns: [],
  fixtureSchedules: [],
  fixtureScheduleLines: [],
  fixtureAgentMemories: [],
  fixtureIntakeDocuments: [],
  fixtureIntakeSeeds: [],
  fixtureIntakeSpecFindResults: [],
  fixtureIntakeModelConfigureResults: [],
  fixtureIntakeBidLinks: [],
  fixtureIntakeRuns: [],
  fixtureIntakeFiles: [],
  procurementQuestions: [],
};

let writeChain: Promise<void> = Promise.resolve();
let readCache: { state: LocalDbState; loadedAt: number } | null = null;
let pendingRead: Promise<LocalDbState> | null = null;

function clone<T>(value: T): T {
  return structuredClone(value);
}

function dateOrNow(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function nullableDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return dateOrNow(value);
}

function reviveDates(
  rows: Record<string, unknown>[],
  dateFields: string[],
  nullableDateFields: string[] = []
): Record<string, unknown>[] {
  return rows.map((row) => {
    const revived: Record<string, unknown> = { ...row };
    for (const field of dateFields) {
      revived[field] = dateOrNow(revived[field]);
    }
    for (const field of nullableDateFields) {
      revived[field] = nullableDate(revived[field]);
    }
    return revived;
  });
}

function rowsFromParsed<T>(parsed: Partial<Record<keyof LocalDbState, unknown>>, key: keyof LocalDbState): T[] {
  const rows = parsed[key];
  return Array.isArray(rows) ? (rows as T[]) : [];
}

async function readStateFromDisk(): Promise<LocalDbState> {
  for (const candidate of storageReadCandidatePaths("local-db.json")) {
    try {
      const raw = await readFile(candidate, "utf8");
      const parsed = JSON.parse(raw) as Partial<Record<keyof LocalDbState, unknown>>;
      const state = {
        storedFiles: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "storedFiles"),
          ["createdAt"]
        ) as StoredFileRow[],
        drawingUploads: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "drawingUploads"),
          ["createdAt", "updatedAt"]
        ) as DrawingUploadRow[],
        fixtureScheduleExtractionRuns: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureScheduleExtractionRuns"),
          ["createdAt", "updatedAt"],
          ["lockedAt", "startedAt", "finishedAt"]
        ) as FixtureScheduleExtractionRunRow[],
        fixtureSchedules: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureSchedules"),
          ["committedAt", "createdAt", "updatedAt"]
        ) as FixtureScheduleRow[],
        fixtureScheduleLines: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureScheduleLines"),
          ["createdAt", "updatedAt"]
        ) as FixtureScheduleLineRow[],
        fixtureAgentMemories: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureAgentMemories"),
          ["updatedAt"]
        ) as FixtureAgentMemoryRow[],
        fixtureIntakeDocuments: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeDocuments"),
          ["updatedAt", "createdAt"]
        ) as FixtureIntakeDocumentRow[],
        fixtureIntakeSeeds: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeSeeds"),
          ["updatedAt", "createdAt"]
        ) as FixtureIntakeSeedRow[],
        fixtureIntakeSpecFindResults: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeSpecFindResults"),
          ["updatedAt", "createdAt"]
        ) as FixtureIntakeResultRow[],
        fixtureIntakeModelConfigureResults: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeModelConfigureResults"),
          ["updatedAt", "createdAt"]
        ) as FixtureIntakeResultRow[],
        fixtureIntakeBidLinks: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeBidLinks"),
          ["updatedAt", "createdAt"]
        ) as FixtureIntakeBidLinkRow[],
        fixtureIntakeRuns: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeRuns"),
          ["updatedAt", "createdAt"],
          ["startedAt", "finishedAt"]
        ) as FixtureIntakeRunRow[],
        fixtureIntakeFiles: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "fixtureIntakeFiles"),
          ["updatedAt", "createdAt"]
        ) as FixtureIntakeFileRow[],
        procurementQuestions: reviveDates(
          rowsFromParsed<Record<string, unknown>>(parsed, "procurementQuestions"),
          ["updatedAt", "createdAt"]
        ) as ProcurementQuestionRow[],
      };
      if (!samePath(candidate, DB_PATH)) {
        await writeStateToDisk(state);
      }
      return state;
    } catch (error) {
      // Only a missing file should fall through to the next candidate. Other
      // read/parse failures should surface instead of silently using stale data.
      if (!isMissingFileError(error)) {
        throw error;
      }
    }
  }
  return clone(EMPTY_STATE);
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function samePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

async function writeStateToDisk(state: LocalDbState): Promise<void> {
  const dir = path.dirname(DB_PATH);
  const tempPath = path.join(dir, `.local-db.${process.pid}.${randomUUID()}.tmp`);
  await mkdir(dir, { recursive: true });
  await writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`);
  try {
    await replaceFileWithRetry(tempPath, DB_PATH);
  } catch (error) {
    try {
      await unlink(tempPath);
    } catch {
      // Best-effort cleanup; the original DB file is still intact.
    }
    throw error;
  }
}

async function replaceFileWithRetry(sourcePath: string, targetPath: string): Promise<void> {
  const delaysMs = [20, 50, 100, 200, 400, 800];
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(sourcePath, targetPath);
      return;
    } catch (error) {
      if (!isTransientReplaceError(error) || attempt >= delaysMs.length) {
        throw error;
      }
      await sleep(delaysMs[attempt] ?? 0);
    }
  }
}

function isTransientReplaceError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === "EPERM" || code === "EBUSY" || code === "EACCES";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readState(): Promise<LocalDbState> {
  await writeChain;
  const cached = readCache;
  if (cached && Date.now() - cached.loadedAt < READ_CACHE_TTL_MS) {
    return cached.state;
  }

  pendingRead ??= readStateFromDisk()
    .then((state) => {
      readCache = { state, loadedAt: Date.now() };
      return state;
    })
    .finally(() => {
      pendingRead = null;
    });

  return pendingRead;
}

async function mutateState<T>(mutator: (state: LocalDbState) => T): Promise<T> {
  const run = writeChain.then(async () => {
    return withStateWriteLock(async () => {
      const state = await readStateFromDisk();
      const result = mutator(state);
      await writeStateToDisk(state);
      readCache = { state, loadedAt: Date.now() };
      return clone(result);
    });
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function withStateWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  let attempt = 0;

  for (;;) {
    try {
      await mkdir(path.dirname(DB_LOCK_PATH), { recursive: true });
      const handle = await open(DB_LOCK_PATH, "wx");
      try {
        return await operation();
      } finally {
        await handle.close();
        try {
          await unlink(DB_LOCK_PATH);
        } catch {
          // A missing lock on cleanup is harmless; another writer cannot have
          // acquired it until this handle closes.
        }
      }
    } catch (error) {
      if (!isExistingLockError(error)) throw error;
      await removeStaleWriteLock();
      if (Date.now() - startedAt > WRITE_LOCK_TIMEOUT_MS) {
        throw new Error("Timed out waiting for local DB write lock.");
      }
      await sleep(Math.min(25 * 2 ** attempt, 250));
      attempt += 1;
    }
  }
}

function isExistingLockError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "EEXIST"
  );
}

async function removeStaleWriteLock(): Promise<void> {
  try {
    const info = await stat(DB_LOCK_PATH);
    if (Date.now() - info.mtimeMs <= WRITE_LOCK_STALE_MS) return;
    await unlink(DB_LOCK_PATH);
  } catch (error) {
    if (!isMissingFileError(error)) throw error;
  }
}

function matchesWhere<T extends Record<string, unknown>>(row: T, where?: WhereClause): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (typeof value === "object" && value !== null && "notIn" in value) {
      return !value.notIn?.includes(String(row[key] ?? ""));
    }
    return row[key] === value;
  });
}

function sortRows<T extends Record<string, unknown>>(
  rows: T[],
  orderBy?: Record<string, SortOrder>
): T[] {
  const [field, direction] = Object.entries(orderBy ?? {})[0] ?? [];
  if (!field || !direction) return rows;
  return [...rows].sort((a, b) => {
    const av = a[field];
    const bv = b[field];
    const left = av instanceof Date ? av.getTime() : String(av ?? "");
    const right = bv instanceof Date ? bv.getTime() : String(bv ?? "");
    if (left < right) return direction === "asc" ? -1 : 1;
    if (left > right) return direction === "asc" ? 1 : -1;
    return 0;
  });
}

function maybeTake<T>(rows: T[], take?: number): T[] {
  return typeof take === "number" ? rows.slice(0, take) : rows;
}

function maybeSelect<T extends Record<string, unknown>>(
  row: T,
  select?: Record<string, boolean>
): Partial<T> | T {
  if (!select) return row;
  const out: Partial<T> = {};
  for (const key of Object.keys(select)) {
    if (select[key]) {
      out[key as keyof T] = row[key as keyof T];
    }
  }
  return out;
}

function findFixtureScheduleForUpload(state: LocalDbState, drawingUploadId: string) {
  return state.fixtureSchedules.find((schedule) => schedule.drawingUploadId === drawingUploadId) ?? null;
}

function fixtureScheduleSelect(schedule: FixtureScheduleRow | null) {
  if (!schedule) return null;
  return { id: schedule.id, committedAt: schedule.committedAt };
}

function includeDrawingUploadRelations(state: LocalDbState, upload: DrawingUploadRow) {
  const storedFile = state.storedFiles.find((file) => file.id === upload.storedFileId) ?? null;
  const fixtureSchedule = findFixtureScheduleForUpload(state, upload.id);
  return {
    ...upload,
    storedFile: storedFile
      ? {
          id: storedFile.id,
          originalName: storedFile.originalName,
          mimeType: storedFile.mimeType,
          sizeBytes: storedFile.sizeBytes,
        }
      : null,
    fixtureSchedule: fixtureScheduleSelect(fixtureSchedule),
  };
}

function includeRunRelations(state: LocalDbState, run: FixtureScheduleExtractionRunRow) {
  const upload = state.drawingUploads.find((entry) => entry.id === run.drawingUploadId) ?? null;
  return {
    ...run,
    drawingUpload: upload
      ? {
          id: upload.id,
          organizationId: upload.organizationId,
          originalFileName: upload.originalFileName,
          pageCount: upload.pageCount,
          fixtureSchedule: fixtureScheduleSelect(findFixtureScheduleForUpload(state, upload.id)),
        }
      : null,
  };
}

function includeScheduleRelations(state: LocalDbState, schedule: FixtureScheduleRow) {
  const lines = state.fixtureScheduleLines
    .filter((line) => line.fixtureScheduleId === schedule.id)
    .sort((a, b) => a.sortIndex - b.sortIndex);
  const drawingUpload = state.drawingUploads.find((upload) => upload.id === schedule.drawingUploadId) ?? null;
  return {
    ...schedule,
    lines,
    drawingUpload: drawingUpload
      ? {
          id: drawingUpload.id,
          originalFileName: drawingUpload.originalFileName,
          label: drawingUpload.label,
        }
      : null,
    _count: { lines: lines.length },
  };
}

function includeFixtureIntakeDocumentRelations(state: LocalDbState, doc: FixtureIntakeDocumentRow) {
  const fixtures = state.fixtureIntakeSeeds
    .filter((seed) => seed.documentId === doc.id)
    .map((seed) => ({
      ...seed,
      specFindResult:
        state.fixtureIntakeSpecFindResults.find((result) => result.fixtureId === seed.fixtureId) ?? null,
      modelConfigureResult:
        state.fixtureIntakeModelConfigureResults.find((result) => result.fixtureId === seed.fixtureId) ??
        null,
    }));
  return { ...doc, fixtures };
}

function cascadeDeleteFixtureIntakeSeeds(state: LocalDbState, fixtureIds: string[]) {
  if (fixtureIds.length === 0) return;
  const doomed = new Set(fixtureIds);
  state.fixtureIntakeSeeds = state.fixtureIntakeSeeds.filter((seed) => !doomed.has(seed.fixtureId));
  state.fixtureIntakeSpecFindResults = state.fixtureIntakeSpecFindResults.filter(
    (result) => !doomed.has(result.fixtureId)
  );
  state.fixtureIntakeModelConfigureResults = state.fixtureIntakeModelConfigureResults.filter(
    (result) => !doomed.has(result.fixtureId)
  );
}

const delegates = {
  storedFile: {
    async findMany(args: { orderBy?: Record<string, SortOrder> } = {}) {
      const state = await readState();
      return clone(sortRows(state.storedFiles, args.orderBy));
    },
    async findUnique(args: { where: { id: string } }) {
      const state = await readState();
      return clone(state.storedFiles.find((file) => file.id === args.where.id) ?? null);
    },
    async create(args: {
      data: {
        originalName: string;
        storedPath: string;
        mimeType: string;
        sizeBytes: number;
      };
    }) {
      return mutateState((state) => {
        const row: StoredFileRow = {
          id: randomUUID(),
          originalName: args.data.originalName,
          storedPath: args.data.storedPath,
          mimeType: args.data.mimeType,
          sizeBytes: args.data.sizeBytes,
          organizationId: null,
          uploadedById: null,
          createdAt: new Date(),
        };
        state.storedFiles.push(row);
        return row;
      });
    },
    async delete(args: { where: { id: string } }) {
      return mutateState((state) => {
        const index = state.storedFiles.findIndex((file) => file.id === args.where.id);
        if (index < 0) throw new Error("Stored file not found");
        const [row] = state.storedFiles.splice(index, 1);
        return row;
      });
    },
  },

  drawingUpload: {
    async create(args: {
      data: {
        storedFileId: string;
        originalFileName: string;
        pageCount?: number | null;
        label?: string | null;
        organizationId?: string | null;
        createdById?: string | null;
      };
    }) {
      return mutateState((state) => {
        const now = new Date();
        const row: DrawingUploadRow = {
          id: randomUUID(),
          storedFileId: args.data.storedFileId,
          originalFileName: args.data.originalFileName,
          pageCount: args.data.pageCount ?? null,
          label: args.data.label ?? null,
          organizationId: args.data.organizationId ?? null,
          createdById: args.data.createdById ?? null,
          updatedById: null,
          createdAt: now,
          updatedAt: now,
        };
        state.drawingUploads.push(row);
        return row;
      });
    },
    async findUnique(args: { where: { id: string }; include?: unknown }) {
      const state = await readState();
      const row = state.drawingUploads.find((upload) => upload.id === args.where.id);
      if (!row) return null;
      return clone(args.include ? includeDrawingUploadRelations(state, row) : row);
    },
    async update(args: { where: { id: string }; data: Partial<DrawingUploadRow> }) {
      return mutateState((state) => {
        const row = state.drawingUploads.find((upload) => upload.id === args.where.id);
        if (!row) throw new Error("Drawing upload not found");
        Object.assign(row, args.data, { updatedAt: new Date() });
        return row;
      });
    },
    async findMany(args: {
      where?: WhereClause;
      orderBy?: Record<string, SortOrder>;
      take?: number;
      include?: unknown;
    }) {
      const state = await readState();
      const rows = maybeTake(
        sortRows(state.drawingUploads.filter((row) => matchesWhere(row, args.where)), args.orderBy),
        args.take
      );
      return clone(args.include ? rows.map((row) => includeDrawingUploadRelations(state, row)) : rows);
    },
  },

  fixtureScheduleExtractionRun: {
    async create(args: { data: { drawingUploadId: string; status?: string } }) {
      return mutateState((state) => {
        const now = new Date();
        const row: FixtureScheduleExtractionRunRow = {
          id: randomUUID(),
          drawingUploadId: args.data.drawingUploadId,
          status: args.data.status ?? "queued",
          step: null,
          attempt: 0,
          lockedAt: null,
          startedAt: null,
          finishedAt: null,
          traceJson: null,
          previewJson: null,
          errorCode: null,
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        };
        state.fixtureScheduleExtractionRuns.push(row);
        return row;
      });
    },
    async findUnique(args: { where: { id: string }; include?: unknown }) {
      const state = await readState();
      const row = state.fixtureScheduleExtractionRuns.find((run) => run.id === args.where.id);
      if (!row) return null;
      return clone(args.include ? includeRunRelations(state, row) : row);
    },
    async findFirst(args: { where?: WhereClause; orderBy?: Record<string, SortOrder> }) {
      const state = await readState();
      const row =
        sortRows(
          state.fixtureScheduleExtractionRuns.filter((entry) => matchesWhere(entry, args.where)),
          args.orderBy
        )[0] ?? null;
      return clone(row);
    },
    async update(args: {
      where: { id: string };
      data: Partial<FixtureScheduleExtractionRunRow>;
    }) {
      return mutateState((state) => {
        const row = state.fixtureScheduleExtractionRuns.find((run) => run.id === args.where.id);
        if (!row) throw new Error("Extraction run not found");
        Object.assign(row, args.data, { updatedAt: new Date() });
        return row;
      });
    },
    async updateMany(args: {
      where: WhereClause;
      data: Partial<Omit<FixtureScheduleExtractionRunRow, "attempt">> & {
        attempt?: { increment: number } | number;
      };
    }) {
      return mutateState((state) => {
        let count = 0;
        for (const row of state.fixtureScheduleExtractionRuns) {
          if (!matchesWhere(row, args.where)) continue;
          count += 1;
          const attemptUpdate = args.data.attempt;
          const { attempt: _attempt, ...rest } = args.data;
          Object.assign(row, rest);
          void _attempt;
          if (typeof attemptUpdate === "number") row.attempt = attemptUpdate;
          else if (attemptUpdate) row.attempt += attemptUpdate.increment;
          row.updatedAt = new Date();
        }
        return { count };
      });
    },
  },

  fixtureSchedule: {
    async create(args: {
      data: {
        drawingUploadId: string;
        extractionRunId: string | null;
        organizationId?: string | null;
        createdById?: string | null;
      };
    }) {
      return mutateState((state) => {
        const now = new Date();
        const row: FixtureScheduleRow = {
          id: randomUUID(),
          drawingUploadId: args.data.drawingUploadId,
          extractionRunId: args.data.extractionRunId,
          committedAt: now,
          organizationId: args.data.organizationId ?? null,
          createdById: args.data.createdById ?? null,
          updatedById: null,
          createdAt: now,
          updatedAt: now,
        };
        state.fixtureSchedules.push(row);
        return row;
      });
    },
    async findUnique(args: {
      where: { id?: string; drawingUploadId?: string };
      include?: unknown;
    }) {
      const state = await readState();
      const row =
        state.fixtureSchedules.find((schedule) =>
          args.where.id
            ? schedule.id === args.where.id
            : schedule.drawingUploadId === args.where.drawingUploadId
        ) ?? null;
      if (!row) return null;
      return clone(args.include ? includeScheduleRelations(state, row) : row);
    },
    async findMany(args: {
      where?: WhereClause;
      orderBy?: Record<string, SortOrder>;
      take?: number;
      include?: unknown;
    }) {
      const state = await readState();
      const rows = maybeTake(
        sortRows(state.fixtureSchedules.filter((row) => matchesWhere(row, args.where)), args.orderBy),
        args.take
      );
      return clone(args.include ? rows.map((row) => includeScheduleRelations(state, row)) : rows);
    },
  },

  fixtureScheduleLine: {
    async createMany(args: { data: Array<Omit<FixtureScheduleLineRow, "id" | "createdAt" | "updatedAt">> }) {
      return mutateState((state) => {
        const now = new Date();
        const rows = args.data.map((line) => ({
          ...line,
          id: randomUUID(),
          createdAt: now,
          updatedAt: now,
        }));
        state.fixtureScheduleLines.push(...rows);
        return { count: rows.length };
      });
    },
  },

  fixtureAgentMemory: {
    async findUnique(args: { where: { id: string } }) {
      const state = await readState();
      return clone(state.fixtureAgentMemories.find((row) => row.id === args.where.id) ?? null);
    },
    async upsert(args: {
      where: { id: string };
      create: { id: string; payloadJson: string };
      update: { payloadJson: string };
    }) {
      return mutateState((state) => {
        const existing = state.fixtureAgentMemories.find((row) => row.id === args.where.id);
        if (existing) {
          existing.payloadJson = args.update.payloadJson;
          existing.updatedAt = new Date();
          return existing;
        }
        const row: FixtureAgentMemoryRow = {
          id: args.create.id,
          payloadJson: args.create.payloadJson,
          updatedAt: new Date(),
        };
        state.fixtureAgentMemories.push(row);
        return row;
      });
    },
  },

  fixtureIntakeDocument: {
    async findMany(args: { orderBy?: Record<string, SortOrder>; include?: unknown } = {}) {
      const state = await readState();
      const rows = sortRows(state.fixtureIntakeDocuments, args.orderBy);
      return clone(args.include ? rows.map((row) => includeFixtureIntakeDocumentRelations(state, row)) : rows);
    },
    async upsert(args: {
      where: { id: string };
      create: Omit<FixtureIntakeDocumentRow, "createdAt"> & { createdAt?: Date };
      update: Partial<FixtureIntakeDocumentRow>;
    }) {
      return mutateState((state) => {
        const existing = state.fixtureIntakeDocuments.find((row) => row.id === args.where.id);
        if (existing) {
          Object.assign(existing, args.update);
          return existing;
        }
        const row = {
          ...args.create,
          createdAt: args.create.createdAt ?? new Date(),
          updatedAt: args.create.updatedAt ?? new Date(),
        };
        state.fixtureIntakeDocuments.push(row);
        return row;
      });
    },
    async update(args: { where: { id: string }; data: Partial<FixtureIntakeDocumentRow> }) {
      return mutateState((state) => {
        const existing = state.fixtureIntakeDocuments.find((row) => row.id === args.where.id);
        if (!existing) throw new Error("Fixture intake document not found");
        Object.assign(existing, args.data);
        return existing;
      });
    },
    async delete(args: { where: { id: string } }) {
      return mutateState((state) => {
        const index = state.fixtureIntakeDocuments.findIndex((row) => row.id === args.where.id);
        if (index < 0) throw new Error("Fixture intake document not found");
        const [row] = state.fixtureIntakeDocuments.splice(index, 1);
        const fixtureIds = state.fixtureIntakeSeeds
          .filter((seed) => seed.documentId === args.where.id)
          .map((seed) => seed.fixtureId);
        cascadeDeleteFixtureIntakeSeeds(state, fixtureIds);
        state.fixtureIntakeBidLinks = state.fixtureIntakeBidLinks.filter(
          (link) =>
            link.specDocumentId !== args.where.id && link.bidDocumentId !== args.where.id
        );
        state.procurementQuestions = state.procurementQuestions.filter(
          (question) => question.projectDocumentId !== args.where.id
        );
        state.fixtureIntakeRuns = state.fixtureIntakeRuns.filter(
          (run) =>
            run.documentId !== args.where.id &&
            run.projectDocumentId !== args.where.id &&
            run.bidDocumentId !== args.where.id
        );
        state.fixtureIntakeFiles = state.fixtureIntakeFiles.filter(
          (file) => file.documentId !== args.where.id
        );
        return row;
      });
    },
  },

  fixtureIntakeSeed: {
    async findMany(args: {
      where?: WhereClause;
      orderBy?: Record<string, SortOrder>;
      select?: Record<string, boolean>;
    } = {}) {
      const state = await readState();
      const rows = sortRows(
        state.fixtureIntakeSeeds.filter((row) => matchesWhere(row, args.where)),
        args.orderBy
      );
      return clone(rows.map((row) => maybeSelect(row, args.select)));
    },
    async deleteMany(args: { where: { documentId: string; fixtureId?: { notIn?: string[] } } }) {
      return mutateState((state) => {
        const before = state.fixtureIntakeSeeds.length;
        const removed = state.fixtureIntakeSeeds.filter(
          (seed) =>
            seed.documentId === args.where.documentId &&
            !args.where.fixtureId?.notIn?.includes(seed.fixtureId)
        );
        cascadeDeleteFixtureIntakeSeeds(
          state,
          removed.map((seed) => seed.fixtureId)
        );
        return { count: before - state.fixtureIntakeSeeds.length };
      });
    },
    async upsert(args: {
      where: { fixtureId: string };
      create: { fixtureId: string; documentId: string; seedJson: string; updatedAt: Date };
      update: { documentId: string; seedJson: string; updatedAt: Date };
    }) {
      return mutateState((state) => {
        const existing = state.fixtureIntakeSeeds.find((row) => row.fixtureId === args.where.fixtureId);
        if (existing) {
          Object.assign(existing, args.update);
          return existing;
        }
        const row: FixtureIntakeSeedRow = {
          ...args.create,
          createdAt: new Date(),
        };
        state.fixtureIntakeSeeds.push(row);
        return row;
      });
    },
    async upsertManyForDocument(args: {
      documentId: string;
      seeds: Array<{ fixtureId: string; seedJson: string; updatedAt: Date }>;
    }) {
      return mutateState((state) => {
        const fixtureIds = new Set(args.seeds.map((seed) => seed.fixtureId));
        const removed = state.fixtureIntakeSeeds.filter(
          (seed) => seed.documentId === args.documentId && !fixtureIds.has(seed.fixtureId)
        );
        cascadeDeleteFixtureIntakeSeeds(
          state,
          removed.map((seed) => seed.fixtureId)
        );

        for (const seed of args.seeds) {
          const existing = state.fixtureIntakeSeeds.find(
            (row) => row.fixtureId === seed.fixtureId
          );
          if (existing) {
            existing.documentId = args.documentId;
            existing.seedJson = seed.seedJson;
            existing.updatedAt = seed.updatedAt;
            continue;
          }

          state.fixtureIntakeSeeds.push({
            fixtureId: seed.fixtureId,
            documentId: args.documentId,
            seedJson: seed.seedJson,
            updatedAt: seed.updatedAt,
            createdAt: new Date(),
          });
        }

        const orderedIds = new Set(args.seeds.map((seed) => seed.fixtureId));
        const orderedRows = args.seeds
          .map((seed) =>
            state.fixtureIntakeSeeds.find(
              (row) => row.documentId === args.documentId && row.fixtureId === seed.fixtureId
            )
          )
          .filter((row): row is FixtureIntakeSeedRow => row != null);
        state.fixtureIntakeSeeds = [
          ...state.fixtureIntakeSeeds.filter(
            (seed) => seed.documentId !== args.documentId || !orderedIds.has(seed.fixtureId)
          ),
          ...orderedRows,
        ];

        return { count: args.seeds.length };
      });
    },
  },

  fixtureIntakeSpecFindResult: {
    async upsert(args: {
      where: { fixtureId: string };
      create: { fixtureId: string; resultJson: string; updatedAt: Date };
      update: { resultJson: string; updatedAt: Date };
    }) {
      return upsertIntakeResult("fixtureIntakeSpecFindResults", args);
    },
    async upsertMany(args: {
      data: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>;
    }) {
      return upsertIntakeResults("fixtureIntakeSpecFindResults", args.data);
    },
  },

  fixtureIntakeModelConfigureResult: {
    async upsert(args: {
      where: { fixtureId: string };
      create: { fixtureId: string; resultJson: string; updatedAt: Date };
      update: { resultJson: string; updatedAt: Date };
    }) {
      return upsertIntakeResult("fixtureIntakeModelConfigureResults", args);
    },
    async upsertMany(args: {
      data: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>;
    }) {
      return upsertIntakeResults("fixtureIntakeModelConfigureResults", args.data);
    },
  },

  fixtureIntakeBidLink: {
    async findMany(args: {
      where?: { specDocumentId?: string; bidDocumentId?: string };
      orderBy?: Record<string, SortOrder>;
    } = {}) {
      const state = await readState();
      const rows = state.fixtureIntakeBidLinks.filter((row) => {
        if (args.where?.specDocumentId && row.specDocumentId !== args.where.specDocumentId) {
          return false;
        }
        if (args.where?.bidDocumentId && row.bidDocumentId !== args.where.bidDocumentId) {
          return false;
        }
        return true;
      });
      return clone(sortRows(rows, args.orderBy));
    },
    async upsert(args: {
      where: {
        specDocumentId_bidDocumentId: {
          specDocumentId: string;
          bidDocumentId: string;
        };
      };
      create: Omit<FixtureIntakeBidLinkRow, "createdAt"> & { createdAt?: Date };
      update: Partial<FixtureIntakeBidLinkRow>;
    }) {
      return mutateState((state) => {
        const key = args.where.specDocumentId_bidDocumentId;
        const existing = state.fixtureIntakeBidLinks.find(
          (row) =>
            row.specDocumentId === key.specDocumentId &&
            row.bidDocumentId === key.bidDocumentId
        );
        if (existing) {
          Object.assign(existing, args.update, { updatedAt: new Date() });
          return existing;
        }
        const row: FixtureIntakeBidLinkRow = {
          ...args.create,
          createdAt: args.create.createdAt ?? new Date(),
          updatedAt: args.create.updatedAt ?? new Date(),
        };
        state.fixtureIntakeBidLinks.push(row);
        return row;
      });
    },
    async deleteMany(args: {
      where: { specDocumentId?: string; bidDocumentId?: string };
    }) {
      return mutateState((state) => {
        const before = state.fixtureIntakeBidLinks.length;
        state.fixtureIntakeBidLinks = state.fixtureIntakeBidLinks.filter((row) => {
          if (args.where.specDocumentId && row.specDocumentId === args.where.specDocumentId) {
            return false;
          }
          if (args.where.bidDocumentId && row.bidDocumentId === args.where.bidDocumentId) {
            return false;
          }
          return true;
        });
        return { count: before - state.fixtureIntakeBidLinks.length };
      });
    },
  },

  fixtureIntakeRun: {
    async findMany(args: {
      where?: {
        documentId?: string;
        projectDocumentId?: string;
        bidDocumentId?: string;
        status?: string;
      };
      orderBy?: Record<string, SortOrder>;
    } = {}) {
      const state = await readState();
      const rows = state.fixtureIntakeRuns.filter((row) => {
        if (args.where?.documentId && row.documentId !== args.where.documentId) return false;
        if (
          args.where?.projectDocumentId &&
          row.projectDocumentId !== args.where.projectDocumentId
        ) {
          return false;
        }
        if (args.where?.bidDocumentId && row.bidDocumentId !== args.where.bidDocumentId) {
          return false;
        }
        if (args.where?.status && row.status !== args.where.status) return false;
        return true;
      });
      return clone(sortRows(rows, args.orderBy));
    },
    async findUnique(args: { where: { id: string } }) {
      const state = await readState();
      return clone(state.fixtureIntakeRuns.find((row) => row.id === args.where.id) ?? null);
    },
    async create(args: {
      data: Omit<FixtureIntakeRunRow, "createdAt" | "updatedAt"> & {
        createdAt?: Date;
        updatedAt?: Date;
      };
    }) {
      return mutateState((state) => {
        const now = new Date();
        const row: FixtureIntakeRunRow = {
          ...args.data,
          createdAt: args.data.createdAt ?? now,
          updatedAt: args.data.updatedAt ?? now,
        };
        state.fixtureIntakeRuns.push(row);
        return row;
      });
    },
    async update(args: { where: { id: string }; data: Partial<FixtureIntakeRunRow> }) {
      return mutateState((state) => {
        const row = state.fixtureIntakeRuns.find((entry) => entry.id === args.where.id);
        if (!row) throw new Error("Fixture intake run not found");
        Object.assign(row, args.data, { updatedAt: args.data.updatedAt ?? new Date() });
        return row;
      });
    },
  },

  fixtureIntakeFile: {
    async findMany(args: {
      where?: { runId?: string; documentId?: string };
      orderBy?: Record<string, SortOrder>;
    } = {}) {
      const state = await readState();
      const rows = state.fixtureIntakeFiles.filter((row) => {
        if (args.where?.runId && row.runId !== args.where.runId) return false;
        if (args.where?.documentId && row.documentId !== args.where.documentId) return false;
        return true;
      });
      return clone(sortRows(rows, args.orderBy));
    },
    async createMany(args: {
      data: Array<
        Omit<FixtureIntakeFileRow, "createdAt" | "updatedAt"> & {
          createdAt?: Date;
          updatedAt?: Date;
        }
      >;
    }) {
      return mutateState((state) => {
        const now = new Date();
        for (const item of args.data) {
          const row: FixtureIntakeFileRow = {
            ...item,
            createdAt: item.createdAt ?? now,
            updatedAt: item.updatedAt ?? now,
          };
          state.fixtureIntakeFiles.push(row);
        }
        return { count: args.data.length };
      });
    },
    async deleteMany(args: { where: { runId?: string; documentId?: string } }) {
      return mutateState((state) => {
        const before = state.fixtureIntakeFiles.length;
        state.fixtureIntakeFiles = state.fixtureIntakeFiles.filter((row) => {
          if (args.where.runId && row.runId === args.where.runId) return false;
          if (args.where.documentId && row.documentId === args.where.documentId) return false;
          return true;
        });
        return { count: before - state.fixtureIntakeFiles.length };
      });
    },
  },

  procurementQuestion: {
    async findMany(args: {
      where?: { projectDocumentId?: string; status?: string };
      orderBy?: Record<string, SortOrder>;
    } = {}) {
      const state = await readState();
      const rows = state.procurementQuestions.filter((row) => {
        if (
          args.where?.projectDocumentId &&
          row.projectDocumentId !== args.where.projectDocumentId
        ) {
          return false;
        }
        if (args.where?.status && row.status !== args.where.status) return false;
        return true;
      });
      return clone(sortRows(rows, args.orderBy));
    },
    async upsert(args: {
      where: {
        projectDocumentId_dedupeKey: {
          projectDocumentId: string;
          dedupeKey: string;
        };
      };
      create: Omit<ProcurementQuestionRow, "createdAt"> & { createdAt?: Date };
      update: Partial<ProcurementQuestionRow>;
    }) {
      return mutateState((state) => {
        const key = args.where.projectDocumentId_dedupeKey;
        const existing = state.procurementQuestions.find(
          (row) =>
            row.projectDocumentId === key.projectDocumentId &&
            row.dedupeKey === key.dedupeKey
        );
        if (existing) {
          Object.assign(existing, args.update, { updatedAt: new Date() });
          return existing;
        }
        const row: ProcurementQuestionRow = {
          ...args.create,
          createdAt: args.create.createdAt ?? new Date(),
          updatedAt: args.create.updatedAt ?? new Date(),
        };
        state.procurementQuestions.push(row);
        return row;
      });
    },
    async update(args: {
      where: { id: string };
      data: Partial<ProcurementQuestionRow>;
    }) {
      return mutateState((state) => {
        const row = state.procurementQuestions.find((entry) => entry.id === args.where.id);
        if (!row) throw new Error("Procurement question not found");
        Object.assign(row, args.data, { updatedAt: new Date() });
        return row;
      });
    },
    async deleteMany(args: { where: { projectDocumentId: string } }) {
      return mutateState((state) => {
        const before = state.procurementQuestions.length;
        state.procurementQuestions = state.procurementQuestions.filter(
          (row) => row.projectDocumentId !== args.where.projectDocumentId
        );
        return { count: before - state.procurementQuestions.length };
      });
    },
  },
};

function transaction<T>(input: (tx: typeof delegates) => Promise<T>): Promise<T>;
function transaction(input: Promise<unknown>[]): Promise<unknown[]>;
async function transaction<T>(
  input: Promise<unknown>[] | ((tx: typeof delegates) => Promise<T>)
): Promise<T | unknown[]> {
  if (Array.isArray(input)) return Promise.all(input);
  return input(delegates);
}

export const db = {
  $transaction: transaction,
  ...delegates,
};

async function upsertIntakeResult(
  key: "fixtureIntakeSpecFindResults" | "fixtureIntakeModelConfigureResults",
  args: {
    where: { fixtureId: string };
    create: { fixtureId: string; resultJson: string; updatedAt: Date };
    update: { resultJson: string; updatedAt: Date };
  }
) {
  return mutateState((state) => {
    const existing = state[key].find((row) => row.fixtureId === args.where.fixtureId);
    if (existing) {
      Object.assign(existing, args.update);
      return existing;
    }
    const row: FixtureIntakeResultRow = {
      ...args.create,
      createdAt: new Date(),
    };
    state[key].push(row);
    return row;
  });
}

async function upsertIntakeResults(
  key: "fixtureIntakeSpecFindResults" | "fixtureIntakeModelConfigureResults",
  rows: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>
) {
  return mutateState((state) => {
    let count = 0;
    for (const input of rows) {
      const existing = state[key].find((row) => row.fixtureId === input.fixtureId);
      if (existing) {
        existing.resultJson = input.resultJson;
        existing.updatedAt = input.updatedAt;
      } else {
        state[key].push({
          ...input,
          createdAt: new Date(),
        });
      }
      count += 1;
    }
    return { count };
  });
}
