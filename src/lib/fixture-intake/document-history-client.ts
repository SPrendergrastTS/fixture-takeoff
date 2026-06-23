import type {
  ExtractionResult,
  IntakeDocument,
  IntakeDocumentSummary,
} from "@/lib/fixture-intake/types";

const PENDING_HISTORY_STALE_MS = 30_000;

let cachedHistory: ExtractionResult[] | null = null;
let pendingHistory: Promise<ExtractionResult[]> | null = null;
let pendingHistoryStartedAt = 0;
let historyRequestSeq = 0;
let cachedSummaries: IntakeDocumentSummary[] | null = null;
let pendingSummaries: Promise<IntakeDocumentSummary[]> | null = null;
let pendingSummariesStartedAt = 0;
let summaryRequestSeq = 0;

export async function loadIntakeDocumentHistory(
  options: { force?: boolean } = {}
): Promise<ExtractionResult[]> {
  if (!options.force && cachedHistory) return cachedHistory;
  if (!options.force && pendingHistory) {
    if (Date.now() - pendingHistoryStartedAt < PENDING_HISTORY_STALE_MS) {
      return pendingHistory;
    }
    pendingHistory = null;
    pendingHistoryStartedAt = 0;
  }

  if (options.force) {
    cachedHistory = null;
  }
  const requestSeq = ++historyRequestSeq;
  pendingHistoryStartedAt = Date.now();
  pendingHistory = fetch("/api/fixture-intake/documents", { cache: "no-store" })
    .then(async (response) => {
      const body = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        const message =
          body && typeof body === "object" && "error" in body
            ? String((body as { error: unknown }).error)
            : "Could not load intake history.";
        throw new Error(message);
      }
      const history = body as ExtractionResult[];
      if (requestSeq === historyRequestSeq) {
        cachedHistory = history;
      }
      return history;
    })
    .finally(() => {
      if (requestSeq === historyRequestSeq) {
        pendingHistory = null;
        pendingHistoryStartedAt = 0;
      }
    });

  return pendingHistory;
}

export async function loadIntakeDocumentSummaries(
  options: { force?: boolean } = {}
): Promise<IntakeDocumentSummary[]> {
  if (!options.force && cachedSummaries) return cachedSummaries;
  if (!options.force && pendingSummaries) {
    if (Date.now() - pendingSummariesStartedAt < PENDING_HISTORY_STALE_MS) {
      return pendingSummaries;
    }
    pendingSummaries = null;
    pendingSummariesStartedAt = 0;
  }

  if (options.force) {
    cachedSummaries = null;
  }
  const requestSeq = ++summaryRequestSeq;
  pendingSummariesStartedAt = Date.now();
  pendingSummaries = fetch("/api/fixture-intake/documents?summary=1", { cache: "no-store" })
    .then(async (response) => {
      const body = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        const message =
          body && typeof body === "object" && "error" in body
            ? String((body as { error: unknown }).error)
            : "Could not load intake projects.";
        throw new Error(message);
      }
      const summaries = body as IntakeDocumentSummary[];
      if (requestSeq === summaryRequestSeq) {
        cachedSummaries = summaries;
      }
      return summaries;
    })
    .finally(() => {
      if (requestSeq === summaryRequestSeq) {
        pendingSummaries = null;
        pendingSummariesStartedAt = 0;
      }
    });

  return pendingSummaries;
}

export function patchCachedIntakeDocument(document: IntakeDocument): void {
  if (cachedSummaries) {
    cachedSummaries = cachedSummaries.map((summary) =>
      summary.document.id === document.id
        ? { ...summary, document: { ...summary.document, ...document } }
        : summary
    );
  }

  if (cachedHistory) {
    cachedHistory = cachedHistory.map((result) =>
      result.document.id === document.id
        ? { ...result, document: { ...result.document, ...document } }
        : result
    );
  }
}

export async function loadIntakeDocumentDetail(documentId: string): Promise<ExtractionResult> {
  const response = await fetch(
    `/api/fixture-intake/documents/${encodeURIComponent(documentId)}`,
    { cache: "no-store" }
  );
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: unknown }).error)
        : "Could not load intake project.";
    throw new Error(message);
  }
  return body as ExtractionResult;
}
