"use client";

import * as React from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CheckCircle2Icon,
  CircleStopIcon,
  ListChevronsUpDownIcon,
  ListCollapseIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";
import {
  flexRender,
  getCoreRowModel,
  getExpandedRowModel,
  useReactTable,
  type ColumnDef,
  type ExpandedState,
  type VisibilityState,
} from "@tanstack/react-table";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FixtureIntakeEmptyState } from "@/components/fixture-intake/fixture-intake-empty-state";
import type {
  SaveFixtureTableField,
  FixtureSeedExpandedRow,
  FixtureSeedRowFilter,
  FixtureSeedRowExpansionState,
} from "@/components/fixture-intake/fixture-seeds-table";
import type { FixtureSeedSortMode } from "@/components/fixture-intake/fixture-seed-sort";
import { IntakeDocumentActionsMenu } from "@/components/fixture-intake/intake-document-actions-menu";
import { cn } from "@/lib/utils";
import {
  firstBidMoneyCurrency,
  formatBidMoneyAmount,
  formatBidMoneyValue,
  parseBidMoney,
  type BidMoneyCurrency,
} from "@/lib/fixture-intake/bid-money";
import { summarizeBidUploadBatchFailures } from "@/lib/fixture-intake/bid-upload";
import { isFixtureAiEnrichable, isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import {
  fixtureOemSearchIdentityChanged,
  isReusableOemResolution,
} from "@/lib/fixture-intake/oem-result-cache";
import {
  consumePendingIntakeUpload,
  notifyIntakeDocumentsChanged,
  notifyIntakeAgentStarted,
  notifyIntakeAgentStopped,
  subscribeIntakeDocumentRenamed,
  subscribeIntakeDocumentsChanged,
  subscribeIntakeUploadSubmit,
  type IntakeUploadPayload,
} from "@/lib/fixture-intake/events";
import {
  loadIntakeDocumentDetail,
  loadIntakeDocumentSummaries,
} from "@/lib/fixture-intake/document-history-client";
import {
  navigateWorkbench,
  useWorkbenchSearchParams,
} from "@/lib/fixture-intake/workbench-navigation";
import type {
  ConfiguratorMirror,
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";
import type {
  BidComparisonResponse,
  BidDocumentComparison,
  BidFilesResponse,
  BidFixtureComparison,
  BidUploadResponse,
} from "@/lib/fixture-intake/bids";
import type {
  ProjectContextFile,
  ProjectContextLiteOcrResponse,
  ProjectContextResponse,
} from "@/lib/fixture-intake/project-context";
import type { FixtureScheduleLeanSpecSearchProgress } from "@/schemas/fixtureSchedule";
import type { CanonicalScheduleField } from "@/schemas/fixtureScheduleColumns";
import type {
  ExtractionResult,
  FixtureSeed,
  IntakeDocument,
  IntakeDocumentSummary,
} from "@/lib/fixture-intake/types";
import type { FixtureIntakeWorkbenchInitialData } from "@/lib/fixture-intake/intake-server-data";

type UploadRun = {
  id: string;
  fileName: string;
  document: IntakeDocument | null;
  fixtures: FixtureSeed[];
  warnings: string[];
  state: "queued" | "uploading" | "extracting" | "complete" | "failed";
  error: string | null;
  fileThinking?: IntakeFileThinking[];
};

function initialRunsFromServer(
  initialData: FixtureIntakeWorkbenchInitialData | undefined
): UploadRun[] {
  if (!initialData) return [];
  const selectedDocument = initialData.selectedDocument;
  const selectedDocumentId = selectedDocument?.document.id ?? null;
  const runs = initialData.summaries.map((item) => ({
    id: item.document.id,
    fileName: item.document.filename,
    document: item.document,
    fixtures:
      item.document.id === selectedDocumentId ? selectedDocument?.fixtures ?? [] : [],
    warnings:
      item.document.id === selectedDocumentId
        ? selectedDocument?.warnings ?? item.warnings ?? []
        : item.warnings ?? [],
    state: item.document.status === "extracted" ? "complete" : "queued",
    error: null,
  })) satisfies UploadRun[];

  if (selectedDocument && !runs.some((run) => run.id === selectedDocument.document.id)) {
    runs.unshift({
      id: selectedDocument.document.id,
      fileName: selectedDocument.document.filename,
      document: selectedDocument.document,
      fixtures: selectedDocument.fixtures,
      warnings: selectedDocument.warnings ?? [],
      state: selectedDocument.document.status === "extracted" ? "complete" : "queued",
      error: null,
    });
  }

  return runs;
}

type IntakeFileThinkingStatus =
  | "queued"
  | "uploading"
  | "extracting"
  | "validating"
  | "used"
  | "included"
  | "error";

type IntakeFileThinking = {
  id: string;
  name: string;
  size: number;
  status: IntakeFileThinkingStatus;
  detail?: string;
};

type AgentRunContext = {
  step: string;
  status: "queued" | "running" | "succeeded" | "failed";
  completedPhases: string[];
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress | null;
  runComplete: boolean;
  mode: "extract" | "oem-resolve";
};

type AgentResultsResponse = {
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
};

type IntakeDocumentUploadResponse = IntakeDocument & {
  runId?: string;
  processingState?: string;
};

type IntakeRunStatusResponse = {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  step: string;
  errorMessage: string | null;
};

type BidUploadRunResponse = BidUploadResponse & {
  run?: IntakeRunStatusResponse;
  runId?: string;
};

type ProjectRefreshRunResponse = {
  run: IntakeRunStatusResponse;
  document?: IntakeDocument;
};

type BidRefreshRunsResponse = {
  runs: IntakeRunStatusResponse[];
};

type WorkbenchTab = "schedule" | "bids" | "files";

function workbenchTabFromInitialSearch(search: string): WorkbenchTab {
  const params = new URLSearchParams(search);
  return params.get("view") === "files" ? "files" : "schedule";
}

function workbenchTabFromLocationHash(): WorkbenchTab | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash.replace(/^#/, "").trim().toLowerCase();
  if (hash === "files") return "files";
  if (hash === "specs" || hash === "schedule") return "schedule";
  return null;
}

type AiCredentialState =
  | { status: "unknown"; error: null }
  | { status: "checking"; error: null }
  | { status: "ready"; error: null }
  | { status: "unavailable"; error: string };

const AI_CREDENTIAL_READY_CACHE_TTL_MS = 5 * 60 * 1000;
const AI_CREDENTIAL_ERROR_CACHE_TTL_MS = 30 * 1000;

let aiCredentialSessionCache: { state: AiCredentialState; expiresAt: number } | null = null;
let pendingAiCredentialSessionRefresh: Promise<AiCredentialState> | null = null;

function cacheAiCredentialState(state: AiCredentialState): AiCredentialState {
  aiCredentialSessionCache = {
    state,
    expiresAt:
      Date.now() +
      (state.status === "ready"
        ? AI_CREDENTIAL_READY_CACHE_TTL_MS
        : AI_CREDENTIAL_ERROR_CACHE_TTL_MS),
  };
  return state;
}

function initialAiCredentialState(): AiCredentialState {
  const cached = aiCredentialSessionCache;
  if (cached && cached.expiresAt > Date.now()) return cached.state;
  return { status: "unknown", error: null };
}

const FIXTURE_SORT_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
const EMPTY_FIXTURES: FixtureSeed[] = [];
const EMPTY_FIXTURE_IDS: string[] = [];
const EMPTY_FIXTURE_ID_SET = new Set<string>();
const EMPTY_FIXTURE_SEED_ROW_FILTERS: FixtureSeedRowFilter[] = [];
const BID_FIXTURE_TABLE_ROW_KIND_KEY = "__fixtureTableRowKind";
const BID_FIXTURE_TABLE_ROW_KIND_BID = "bid";
const FIXTURE_TABLE_VIEW_STORAGE_PREFIX = "fixture-intake:fixture-table-view:";
const BID_FIXTURE_DRAG_MIME = "application/x-takeoff-bid-fixture";
const PROJECT_CONTEXT_CACHE_TTL_MS = 30_000;
const BID_FILES_CACHE_TTL_MS = 30_000;
const FixtureSeedsTable = React.lazy(async () => {
  const tableModule = await import("@/components/fixture-intake/fixture-seeds-table");
  return { default: tableModule.FixtureSeedsTable };
});
const FixtureSeedsColumnVisibilityMenu = React.lazy(async () => {
  const tableModule = await import("@/components/fixture-intake/fixture-seeds-table");
  return { default: tableModule.FixtureSeedsColumnVisibilityMenu };
});

const projectContextCache = new Map<
  string,
  { context: ProjectContextResponse; cachedAt: number }
>();
const bidFilesCache = new Map<string, { files: BidFilesResponse; cachedAt: number }>();
const pendingProjectContextRequests = new Map<string, Promise<ProjectContextResponse>>();
const pendingBidFilesRequests = new Map<string, Promise<BidFilesResponse>>();

type FixtureTableViewPreference = {
  columnVisibility?: VisibilityState;
  sortMode?: FixtureSeedSortMode;
  rowFilters?: FixtureSeedRowFilter[];
  expandedBidFixtureIds?: string[];
};

type BidFixtureDragPayload = {
  type: "bid-fixture";
  documentId: string;
  bidDocumentId: string;
  bidFixtureId: string;
  sourceSpecFixtureId: string | null;
};

function fixtureTableViewStorageKey(documentKey: string): string {
  return `${FIXTURE_TABLE_VIEW_STORAGE_PREFIX}${documentKey}`;
}

function isFixtureSeedSortMode(value: unknown): value is FixtureSeedSortMode {
  return (
    value === "schedule" ||
    value === "tag-asc" ||
    value === "tag-desc" ||
    value === "manufacturer-asc" ||
    value === "manufacturer-desc" ||
    value === "model-asc" ||
    value === "model-desc"
  );
}

function readFixtureTableViewPreference(documentKey: string): FixtureTableViewPreference {
  if (typeof window === "undefined") return {};

  try {
    const raw = window.localStorage.getItem(fixtureTableViewStorageKey(documentKey));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as {
      columnVisibility?: unknown;
      sortMode?: unknown;
      rowFilters?: unknown;
      expandedBidFixtureIds?: unknown;
    };
    const rawVisibility =
      parsed.columnVisibility &&
      typeof parsed.columnVisibility === "object" &&
      !Array.isArray(parsed.columnVisibility)
        ? parsed.columnVisibility
        : null;
    const columnVisibility = rawVisibility
      ? Object.fromEntries(
          Object.entries(rawVisibility).filter(
            (entry): entry is [string, boolean] =>
              typeof entry[0] === "string" && typeof entry[1] === "boolean"
          )
        )
      : undefined;
    return {
      ...(columnVisibility ? { columnVisibility } : {}),
      ...(isFixtureSeedSortMode(parsed.sortMode) ? { sortMode: parsed.sortMode } : {}),
      ...(() => {
        const rowFilters = normalizeFixtureSeedRowFilters(parsed.rowFilters);
        return rowFilters.length > 0 ? { rowFilters } : {};
      })(),
      ...(() => {
        const expandedBidFixtureIds = normalizeStringArray(parsed.expandedBidFixtureIds);
        return expandedBidFixtureIds.length > 0 ? { expandedBidFixtureIds } : {};
      })(),
    };
  } catch {
    return {};
  }
}

function writeFixtureTableViewPreference(
  documentKey: string,
  preference: FixtureTableViewPreference
): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      fixtureTableViewStorageKey(documentKey),
      JSON.stringify(preference)
    );
  } catch {
    // Local browser storage is best-effort UI preference persistence.
  }
}

function readCachedProjectContext(documentId: string): ProjectContextResponse | null {
  const cached = projectContextCache.get(documentId);
  if (!cached) return null;
  if (Date.now() - cached.cachedAt > PROJECT_CONTEXT_CACHE_TTL_MS) {
    projectContextCache.delete(documentId);
    return null;
  }
  return cached.context;
}

function writeCachedProjectContext(context: ProjectContextResponse): ProjectContextResponse {
  projectContextCache.set(context.documentId, { context, cachedAt: Date.now() });
  return context;
}

function readCachedBidFiles(documentId: string): BidFilesResponse | null {
  const cached = bidFilesCache.get(documentId);
  if (!cached) return null;
  if (Date.now() - cached.cachedAt > BID_FILES_CACHE_TTL_MS) {
    removeCachedBidFiles(documentId);
    return null;
  }
  return cached.files;
}

function writeCachedBidFiles(files: BidFilesResponse): BidFilesResponse {
  bidFilesCache.set(files.specDocumentId, { files, cachedAt: Date.now() });
  return files;
}

function removeCachedBidFiles(documentId: string): void {
  bidFilesCache.delete(documentId);
  pendingBidFilesRequests.delete(documentId);
}

function bidFilesFromBidComparison(
  comparison: BidComparisonResponse | null | undefined
): BidFilesResponse | null {
  if (!comparison) return null;

  const groups = comparison.bids.map((bid) => {
    const contextFiles = bid.contextFiles ?? [];
    const bidDocumentIds = uniqueBidDocumentIds([
      bid.document.id,
      ...(bid.sourceDocumentIds ?? []),
    ]);
    const files =
      contextFiles.length > 0
        ? contextFiles.map((file) => ({
            id: file.id,
            documentId: file.documentId,
            filename: file.filename,
            contentType: file.contentType,
            size: file.size,
            uploadedAt: file.uploadedAt,
            contextLineCount: file.contextLineCount,
            warnings: file.warnings,
            source: "context" as const,
            viewUrl: projectContextFileUrl(file, true),
            downloadUrl: projectContextFileUrl(file, false),
          }))
        : [
            {
              id: bid.document.id,
              documentId: bid.document.id,
              filename: bid.document.filename,
              contentType: bid.document.contentType,
              size: null,
              uploadedAt: bid.uploadedAt,
              contextLineCount: null,
              warnings: [] as string[],
              source: "document" as const,
              viewUrl: intakeDocumentDownloadUrl(bid.document.id, true),
              downloadUrl: intakeDocumentDownloadUrl(bid.document.id, false),
            },
          ];

    return {
      bidderName: bidDocumentDisplayName(bid),
      bidDocumentIds,
      files: files.sort(compareBidFileItemsForWorkbench),
    };
  });

  return {
    specDocumentId: comparison.specDocument.id,
    groups,
    totalFiles: groups.reduce((count, group) => count + group.files.length, 0),
  };
}

function compareBidFileItemsForWorkbench(
  left: BidFilesResponse["groups"][number]["files"][number],
  right: BidFilesResponse["groups"][number]["files"][number]
): number {
  const uploadedCompare = (left.uploadedAt ?? "").localeCompare(right.uploadedAt ?? "");
  if (uploadedCompare) return uploadedCompare;
  return left.filename.localeCompare(right.filename, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function mergeFixtureColumnVisibilityPreference(
  defaults: VisibilityState,
  saved?: VisibilityState
): VisibilityState {
  if (!saved) return defaults;

  return {
    ...saved,
    ...Object.fromEntries(
      Object.entries(defaults).map(([id, defaultVisible]) => {
        const savedVisible = saved[id];
        return [id, typeof savedVisible === "boolean" ? savedVisible : defaultVisible];
      })
    ),
  };
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return [
    ...new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ];
}

function normalizeFixtureSeedRowFilters(value: unknown): FixtureSeedRowFilter[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((filter): FixtureSeedRowFilter[] => {
    if (!filter || typeof filter !== "object") return [];
    const candidate = filter as {
      id?: unknown;
      fieldId?: unknown;
      operator?: unknown;
      values?: unknown;
    };
    if (
      typeof candidate.id !== "string" ||
      typeof candidate.fieldId !== "string" ||
      candidate.operator !== "oneOf" ||
      !Array.isArray(candidate.values)
    ) {
      return [];
    }

    const values = normalizeStringArray(candidate.values);
    if (values.length === 0) return [];

    return [
      {
        id: candidate.id,
        fieldId: candidate.fieldId,
        operator: "oneOf",
        values: [...new Set(values)],
      },
    ];
  });
}

function pruneFixtureSeedRowFilters(
  filters: FixtureSeedRowFilter[] | undefined,
  fixtures: FixtureSeed[]
): FixtureSeedRowFilter[] {
  if (!filters || filters.length === 0) return [];

  const availableTags = new Set(
    fixtures
      .map((fixture) => fixture.tag?.trim())
      .filter((tag): tag is string => Boolean(tag))
  );
  if (availableTags.size === 0) return [];

  return filters.flatMap((filter): FixtureSeedRowFilter[] => {
    if (filter.fieldId !== "tag" || filter.operator !== "oneOf") return [];
    const values = filter.values.filter((value) => availableTags.has(value.trim()));
    if (values.length === 0) return [];
    return [{ ...filter, values }];
  });
}

function FixtureTableLoadingState({ message }: { message: string }) {
  return (
    <div className="flex min-h-24 items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
      <Loader2Icon className="size-3.5 animate-spin" />
      <span>{message}</span>
    </div>
  );
}

export function FixtureIntakeWorkbench({
  initialData,
  initialSearchParams = "",
}: {
  initialData?: FixtureIntakeWorkbenchInitialData;
  initialSearchParams?: string;
}) {
  const searchParams = useWorkbenchSearchParams(initialSearchParams);
  const [clientWorkbenchTab, setClientWorkbenchTab] = React.useState<WorkbenchTab>(() =>
    workbenchTabFromInitialSearch(initialSearchParams)
  );
  const [runs, setRuns] = React.useState<UploadRun[]>(() =>
    initialRunsFromServer(initialData)
  );
  const [isLoadingHistory, setIsLoadingHistory] = React.useState(!initialData);
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(
    () => initialData?.selectedDocument?.document.id ?? null
  );
  const [selectedFixtureId, setSelectedFixtureId] = React.useState<string | null>(
    () => initialData?.selectedDocument?.fixtures[0]?.fixtureId ?? null
  );
  const [selectedFixtureIds, setSelectedFixtureIds] = React.useState<Set<string>>(() => new Set());
  const [fixtureSeedColumnVisibility, setFixtureSeedColumnVisibility] =
    React.useState<VisibilityState>({});
  const fixtureSeedColumnVisibilityDocumentRef = React.useRef<string | null>(null);
  const [fixtureSeedViewPreferenceLoadedKey, setFixtureSeedViewPreferenceLoadedKey] =
    React.useState<string | null>(null);
  const [fixtureSeedSortMode, setFixtureSeedSortMode] =
    React.useState<FixtureSeedSortMode>("schedule");
  const [fixtureSeedRowFilterState, setFixtureSeedRowFilterState] = React.useState<{
    key: string | null;
    filters: FixtureSeedRowFilter[];
  }>(() => ({ key: null, filters: [] }));
  const [isRunningSpecFind, setIsRunningSpecFind] = React.useState(false);
  const activeSpecFindAbortRef = React.useRef<AbortController | null>(null);
  const activeSpecFindRunIdRef = React.useRef(0);
  const stoppedSpecFindRunIdsRef = React.useRef<Set<number>>(new Set());
  const [taskMessage, setTaskMessage] = React.useState<string | null>(null);
  const [aiCredentialState, setAiCredentialState] =
    React.useState<AiCredentialState>(() => initialAiCredentialState());
  const [specFindResults, setSpecFindResults] = React.useState<SpecFindResult[]>(
    () => initialData?.agentResults?.specFindResults ?? []
  );
  const [searchResults, setSearchResults] = React.useState<ResolvedFixture[]>(
    () => initialData?.agentResults?.modelConfigureResults ?? []
  );
  const [bidComparison, setBidComparison] = React.useState<BidComparisonResponse | null>(
    () => initialData?.bidComparison ?? null
  );
  const [isUploadingBid, setIsUploadingBid] = React.useState(false);
  const [isResolvingBid, setIsResolvingBid] = React.useState(false);
  const [bidTaskMessage, setBidTaskMessage] = React.useState<string | null>(null);
  const [expandedBidFixtureIds, setExpandedBidFixtureIds] = React.useState<Set<string>>(
    () => new Set()
  );
  const [selectedBidFixtureKeys, setSelectedBidFixtureKeys] = React.useState<Set<string>>(
    () => new Set()
  );
  const [draggingBidFixtureKey, setDraggingBidFixtureKey] = React.useState<string | null>(null);
  const [bidUploadDialogOpen, setBidUploadDialogOpen] = React.useState(false);
  const [retryingBidDocumentIds, setRetryingBidDocumentIds] = React.useState<Set<string>>(
    () => new Set()
  );
  const [projectContext, setProjectContext] = React.useState<ProjectContextResponse | null>(
    () => initialData?.projectContext ?? null
  );
  const [bidFiles, setBidFiles] = React.useState<BidFilesResponse | null>(() =>
    bidFilesFromBidComparison(initialData?.bidComparison)
  );
  const [isLoadingProjectContext, setIsLoadingProjectContext] = React.useState(false);
  const [isLoadingBidFiles, setIsLoadingBidFiles] = React.useState(false);
  const [isUploadingProjectContext, setIsUploadingProjectContext] = React.useState(false);
  const [retryingProjectContextFileIds, setRetryingProjectContextFileIds] = React.useState<
    Set<string>
  >(() => new Set());
  const [projectContextMessage, setProjectContextMessage] = React.useState<string | null>(null);
  const [bidFilesMessage, setBidFilesMessage] = React.useState<string | null>(null);
  const [agentRun, setAgentRun] = React.useState<AgentRunContext | null>(null);
  const [loadingDetailDocumentId, setLoadingDetailDocumentId] = React.useState<string | null>(null);
  const loadedDetailDocumentIdsRef = React.useRef<Set<string>>(new Set());

  const refreshAiCredentialState = React.useCallback(async (): Promise<boolean> => {
    const cached = aiCredentialSessionCache;
    if (cached && cached.expiresAt > Date.now()) {
      setAiCredentialState(cached.state);
      if (cached.state.status === "unavailable") setTaskMessage(cached.state.error);
      return cached.state.status === "ready";
    }

    setAiCredentialState((current) =>
      current.status === "ready" ? current : { status: "checking", error: null }
    );

    pendingAiCredentialSessionRefresh ??= (async () => {
      const response = await fetch("/api/ai/openai-key", { cache: "no-store" });
      if (!response.ok) {
        const message = await readErrorMessage(response);
        return cacheAiCredentialState({ status: "unavailable", error: message });
      }
      return cacheAiCredentialState({ status: "ready", error: null });
    })().catch((error): AiCredentialState => {
      const message =
        error instanceof Error ? error.message : "Azure Key Vault OpenAI key is unavailable.";
      return cacheAiCredentialState({ status: "unavailable", error: message });
    }).finally(() => {
      pendingAiCredentialSessionRefresh = null;
    });

    const state = await pendingAiCredentialSessionRefresh;
    setAiCredentialState(state);
    if (state.status === "unavailable") {
      setTaskMessage(state.error);
      return false;
    }
    if (state.status === "ready") return true;
    return false;
  }, []);

  const ensureAiFeaturesReady = React.useCallback(async (): Promise<boolean> => {
    if (aiCredentialState.status === "ready") return true;
    return refreshAiCredentialState();
  }, [aiCredentialState.status, refreshAiCredentialState]);

  const aiFeaturesReady = aiCredentialState.status !== "unavailable";
  const aiDisabledMessage =
    aiCredentialState.status === "checking"
      ? "Checking Azure Key Vault OpenAI key..."
      : aiCredentialState.status === "unavailable"
        ? aiCredentialState.error
        : null;

  React.useEffect(() => {
    const initialProjectContext = initialData?.projectContext;
    if (!initialProjectContext) return;
    writeCachedProjectContext(initialProjectContext);
  }, [initialData?.projectContext]);

  const targetDocumentId = searchParams.get("documentId");
  const selectedWorkbenchView = searchParams.get("view") === "files" ? "files" : null;
  const isFilesDeepLink = Boolean(targetDocumentId && selectedWorkbenchView === "files");
  const showIntakeHome = !targetDocumentId;
  const selectedRunKey = targetDocumentId ?? selectedRunId;
  const targetRun = targetDocumentId
    ? runs.find((run) => run.id === targetDocumentId || run.document?.id === targetDocumentId) ??
      null
    : null;
  const selectedRun =
    targetDocumentId
      ? targetRun
      : runs.find(
          (run) => run.id === selectedRunKey || run.document?.id === selectedRunKey
        ) ?? runs[0] ?? null;
  const isLoadingTargetDocumentDetail = Boolean(
    targetDocumentId &&
      loadingDetailDocumentId === targetDocumentId &&
      targetRun &&
      targetRun.fixtures.length === 0
  );
  const isMissingTargetDocument = Boolean(
    targetDocumentId && !targetRun && !isLoadingTargetDocumentDetail && !isFilesDeepLink
  );
  const rawFixtures = selectedRun?.fixtures ?? EMPTY_FIXTURES;
  const fixtures = React.useMemo(
    () => sortFixtureSeeds(rawFixtures, fixtureSeedSortMode),
    [rawFixtures, fixtureSeedSortMode]
  );
  const extractionWarnings = selectedRun?.warnings ?? [];
  const hasUploads = runs.length > 0;
  const completedWithoutFixtures =
    !isLoadingTargetDocumentDetail && selectedRun?.state === "complete" && fixtures.length === 0;
  const taskMessageIsSpecFindReview = taskMessage?.startsWith("Spec find finished") ?? false;
  const taskMessageTone: "warning" | "destructive" =
    completedWithoutFixtures && !selectedRun?.error
      ? "warning"
      : taskMessageIsSpecFindReview
        ? "warning"
        : "destructive";
  const taskMessageTitle =
    completedWithoutFixtures && !selectedRun?.error
      ? "No fixture rows found"
      : taskMessageIsSpecFindReview
        ? "Spec find needs review"
        : "Something went wrong";
  const selectedFixture =
    fixtures.find((fixture) => fixture.fixtureId === selectedFixtureId) ?? fixtures[0] ?? null;
  const searchableFixtures = React.useMemo(
    () => fixtures.filter((fixture) => isFixtureSearchable(fixture)),
    [fixtures]
  );
  const hasLineItemSelection = selectedFixtureIds.size > 0;
  const selectedAiEnrichmentFixtures = React.useMemo(
    () =>
      fixtures.filter(
        (fixture) => selectedFixtureIds.has(fixture.fixtureId) && isFixtureAiEnrichable(fixture)
      ),
    [fixtures, selectedFixtureIds]
  );
  const specFindTargetFixtures = React.useMemo(
    () => (hasLineItemSelection ? selectedAiEnrichmentFixtures : EMPTY_FIXTURES),
    [hasLineItemSelection, selectedAiEnrichmentFixtures]
  );
  const tableTitle =
    selectedRun?.document?.projectName?.trim() ||
    selectedRun?.document?.filename ||
    selectedRun?.fileName ||
    (isFilesDeepLink ? "Project files" : null) ||
    "Fixture seeds";
  const selectedDocumentId = selectedRun?.document?.id ?? (isFilesDeepLink ? targetDocumentId : null);
  const bidComparisonForSelectedDocument =
    bidComparison?.specDocument.id === selectedDocumentId ? bidComparison : null;
  const bidFilesFromSelectedComparison = React.useMemo(
    () => bidFilesFromBidComparison(bidComparisonForSelectedDocument),
    [bidComparisonForSelectedDocument]
  );
  const filesPanelBidFiles =
    bidFiles?.specDocumentId === selectedDocumentId
      ? bidFiles
      : bidFilesFromSelectedComparison;
  const requestedWorkbenchTab: WorkbenchTab =
    selectedDocumentId && selectedWorkbenchView === "files" ? "files" : "schedule";
  const activeWorkbenchTab: WorkbenchTab = selectedDocumentId
    ? clientWorkbenchTab
    : "schedule";
  const isScheduleView = activeWorkbenchTab === "schedule";
  const isFilesView = activeWorkbenchTab === "files";

  React.useEffect(() => {
    setClientWorkbenchTab(
      selectedDocumentId
        ? workbenchTabFromLocationHash() ?? requestedWorkbenchTab
        : "schedule"
    );
  }, [requestedWorkbenchTab, selectedDocumentId]);

  React.useEffect(() => {
    if (!selectedDocumentId) return;

    function syncWorkbenchTabFromHistory() {
      setClientWorkbenchTab(workbenchTabFromLocationHash() ?? requestedWorkbenchTab);
    }

    window.addEventListener("hashchange", syncWorkbenchTabFromHistory);
    window.addEventListener("popstate", syncWorkbenchTabFromHistory);
    return () => {
      window.removeEventListener("hashchange", syncWorkbenchTabFromHistory);
      window.removeEventListener("popstate", syncWorkbenchTabFromHistory);
    };
  }, [requestedWorkbenchTab, selectedDocumentId]);
  const fixturesForColumnVisibility = React.useMemo(() => {
    const bidFixtures =
      bidComparisonForSelectedDocument?.bids.flatMap((bid) =>
        bid.fixtures.map((fixtureComparison) =>
          bidFixtureWithTableMetadata(bid, fixtureComparison)
        )
      ) ?? EMPTY_FIXTURES;
    return bidFixtures.length > 0 ? [...fixtures, ...bidFixtures] : fixtures;
  }, [bidComparisonForSelectedDocument, fixtures]);
  const fixtureSeedColumnVisibilityKey = selectedDocumentId ?? selectedRunKey ?? null;
  const fixtureSeedRowFilters =
    fixtureSeedRowFilterState.key === fixtureSeedColumnVisibilityKey
      ? fixtureSeedRowFilterState.filters
      : EMPTY_FIXTURE_SEED_ROW_FILTERS;
  const setFixtureSeedRowFilters = React.useCallback(
    (action: React.SetStateAction<FixtureSeedRowFilter[]>) => {
      setFixtureSeedRowFilterState((current) => {
        const currentFilters =
          current.key === fixtureSeedColumnVisibilityKey
            ? current.filters
            : EMPTY_FIXTURE_SEED_ROW_FILTERS;
        const nextFilters =
          typeof action === "function" ? action(currentFilters) : action;
        return {
          key: fixtureSeedColumnVisibilityKey,
          filters: nextFilters,
        };
      });
    },
    [fixtureSeedColumnVisibilityKey]
  );
  const expandedBidFixtureIdList = React.useMemo(
    () => [...expandedBidFixtureIds].sort(FIXTURE_SORT_COLLATOR.compare),
    [expandedBidFixtureIds]
  );

  React.useEffect(() => {
    if (!fixtureSeedColumnVisibilityKey || fixtures.length === 0) {
      React.startTransition(() => setFixtureSeedViewPreferenceLoadedKey(null));
      return;
    }

    let cancelled = false;
    void import("@/components/fixture-intake/fixture-seeds-table").then((tableModule) => {
      if (cancelled) return;
      const defaults = tableModule.buildFixtureSeedEssentialColumnVisibility(
        fixturesForColumnVisibility,
        {
          specFindResults,
          modelConfigureResults: searchResults,
        }
      );
      const isNewDocumentPreference =
        fixtureSeedColumnVisibilityDocumentRef.current !== fixtureSeedColumnVisibilityKey;
      const saved = isNewDocumentPreference
        ? readFixtureTableViewPreference(fixtureSeedColumnVisibilityKey)
        : {};
      React.startTransition(() => {
        if (cancelled) return;
        if (isNewDocumentPreference) {
          setFixtureSeedSortMode(saved.sortMode ?? "schedule");
          setFixtureSeedRowFilterState({
            key: fixtureSeedColumnVisibilityKey,
            filters: pruneFixtureSeedRowFilters(saved.rowFilters, fixturesForColumnVisibility),
          });
        }
        setFixtureSeedColumnVisibility((current) => {
          if (isNewDocumentPreference) {
            fixtureSeedColumnVisibilityDocumentRef.current = fixtureSeedColumnVisibilityKey;
            return mergeFixtureColumnVisibilityPreference(defaults, saved.columnVisibility);
          }

          let changed = false;
          const next: VisibilityState = { ...current };
          for (const [id, visible] of Object.entries(defaults)) {
            if (next[id] === undefined && visible === false) {
              next[id] = false;
              changed = true;
            }
          }
          return changed ? next : current;
        });
        setFixtureSeedViewPreferenceLoadedKey(fixtureSeedColumnVisibilityKey);
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    fixtureSeedColumnVisibilityKey,
    fixtures,
    fixturesForColumnVisibility,
    searchResults,
    specFindResults,
  ]);

  React.useEffect(() => {
    if (
      !isScheduleView ||
      !fixtureSeedColumnVisibilityKey ||
      fixtureSeedViewPreferenceLoadedKey !== fixtureSeedColumnVisibilityKey ||
      fixtures.length === 0 ||
      fixtureSeedColumnVisibilityDocumentRef.current !== fixtureSeedColumnVisibilityKey
    ) {
      return;
    }

    const saved = readFixtureTableViewPreference(fixtureSeedColumnVisibilityKey);
    writeFixtureTableViewPreference(fixtureSeedColumnVisibilityKey, {
      columnVisibility: {
        ...(saved.columnVisibility ?? {}),
        ...fixtureSeedColumnVisibility,
      },
      sortMode: fixtureSeedSortMode,
      rowFilters: fixtureSeedRowFilters,
      expandedBidFixtureIds: expandedBidFixtureIdList,
    });
  }, [
    expandedBidFixtureIdList,
    fixtureSeedColumnVisibility,
    fixtureSeedColumnVisibilityKey,
    fixtureSeedRowFilters,
    fixtureSeedViewPreferenceLoadedKey,
    fixtureSeedSortMode,
    fixtures.length,
    isScheduleView,
  ]);

  React.useEffect(() => {
    if (!targetDocumentId || isLoadingHistory || targetRun) return;
    if (isFilesDeepLink) return;
    navigateWorkbench({ documentId: null, view: null, mode: "replace" });
  }, [targetDocumentId, isLoadingHistory, targetRun, isFilesDeepLink]);

  React.useEffect(() => {
    if (!targetDocumentId || isLoadingHistory || !targetRun?.document) return;
    if (isFilesDeepLink) return;
    if (targetRun.document.status !== "extracted") return;
    if (targetRun.fixtures.length > 0) return;
    if (loadedDetailDocumentIdsRef.current.has(targetDocumentId)) return;

    let cancelled = false;
    setLoadingDetailDocumentId(targetDocumentId);

    void loadIntakeDocumentDetail(targetDocumentId)
      .then((result) => {
        if (cancelled) return;
        loadedDetailDocumentIdsRef.current.add(targetDocumentId);
        setRuns((current) =>
          current.map((run) =>
            run.id === targetDocumentId || run.document?.id === targetDocumentId
              ? {
                  ...run,
                  id: result.document.id,
                  fileName: result.document.filename,
                  document: result.document,
                  fixtures: result.fixtures,
                  warnings: result.warnings ?? [],
                  state: result.document.status === "extracted" ? "complete" : "queued",
                  error: null,
                }
              : run
          )
        );
        setSelectedFixtureId((current) => current ?? result.fixtures[0]?.fixtureId ?? null);
      })
      .catch((error) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "Could not load project.";
        setTaskMessage(message);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetailDocumentId((current) =>
            current === targetDocumentId ? null : current
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    targetDocumentId,
    isLoadingHistory,
    isFilesDeepLink,
    targetRun?.document,
    targetRun?.document?.status,
    targetRun?.fixtures.length,
  ]);

  const bidRowsByFixtureId = React.useMemo(() => {
    const rows = new Map<string, BidLevelingRow>();
    if (!bidComparisonForSelectedDocument) return rows;
    for (const row of buildBidLevelingRows(bidComparisonForSelectedDocument)) {
      rows.set(row.fixture.fixtureId, row);
    }
    return rows;
  }, [bidComparisonForSelectedDocument]);
  const expandableBidFixtureIds = React.useMemo(
    () =>
      fixtures.flatMap((fixture) => {
        const row = bidRowsByFixtureId.get(fixture.fixtureId);
        if (!row) return [];
        const bidFixtureCount = [...row.entriesByBidDocumentId.values()].reduce(
          (total, entries) => total + entries.length,
          0
        );
        return bidFixtureCount > 0 ? [fixture.fixtureId] : [];
      }),
    [bidRowsByFixtureId, fixtures]
  );
  const allBidFixtureRowsExpanded =
    expandableBidFixtureIds.length > 0 &&
    expandableBidFixtureIds.every((fixtureId) => expandedBidFixtureIds.has(fixtureId));
  const toggleAllBidFixtureRows = React.useCallback(() => {
    setExpandedBidFixtureIds(
      allBidFixtureRowsExpanded ? new Set() : new Set(expandableBidFixtureIds)
    );
  }, [allBidFixtureRowsExpanded, expandableBidFixtureIds]);
  const bidDocumentCount = bidComparisonForSelectedDocument?.bids.length ?? 0;
  const getBidFixtureRowExpansionState = React.useCallback(
    (fixture: FixtureSeed): FixtureSeedRowExpansionState | null => {
      if (!bidComparisonForSelectedDocument || bidDocumentCount === 0) return null;

      const row = bidRowsByFixtureId.get(fixture.fixtureId);
      const bidFixtureCount = row
        ? [...row.entriesByBidDocumentId.values()].reduce(
            (total, entries) => total + entries.length,
            0
          )
        : 0;
      const label =
        bidFixtureCount === 1 ? "1 linked bid fixture" : `${bidFixtureCount} linked bid fixtures`;
      const expanded = expandedBidFixtureIds.has(fixture.fixtureId);

      return {
        expandable: bidFixtureCount > 0,
        expanded,
        label,
        title:
          bidFixtureCount > 0
            ? `${expanded ? "Hide" : "Show"} ${label}`
            : "No linked bid fixtures",
      };
    },
    [bidComparisonForSelectedDocument, bidDocumentCount, bidRowsByFixtureId, expandedBidFixtureIds]
  );
  const toggleBidFixtureRowExpansion = React.useCallback((fixture: FixtureSeed) => {
    setExpandedBidFixtureIds((current) => {
      const next = new Set(current);
      if (next.has(fixture.fixtureId)) next.delete(fixture.fixtureId);
      else next.add(fixture.fixtureId);
      return next;
    });
  }, []);
  const toggleBidFixtureSelection = React.useCallback(
    (selectionKey: string, checked: boolean) => {
      React.startTransition(() => {
        setSelectedBidFixtureKeys((current) => {
          const next = new Set(current);
          if (checked) next.add(selectionKey);
          else next.delete(selectionKey);
          return next;
        });
      });
    },
    []
  );
  const allowBidFixtureDrop = React.useCallback((event: React.DragEvent) => {
    if (!eventHasBidFixtureDragPayload(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);
  const moveBidFixture = React.useCallback(
    async (
      payload: BidFixtureDragPayload,
      targetSpecFixtureId: string,
      targetIndex: number | null
    ) => {
      if (
        !selectedDocumentId ||
        payload.documentId !== selectedDocumentId ||
        !bidComparisonForSelectedDocument
      ) {
        return;
      }

      const rows = buildBidLevelingRows(bidComparisonForSelectedDocument);
      const targetRow = rows.find((row) => row.fixture.fixtureId === targetSpecFixtureId);
      if (!targetRow) return;

      let movingEntry: BidLevelingEntry | null = null;
      let sourceRow: BidLevelingRow | null = null;
      for (const row of rows) {
        const entry = sortedBidLevelingEntries(row).find((candidate) =>
          bidLevelingEntryMatchesPayload(candidate, payload)
        );
        if (entry) {
          movingEntry = entry;
          sourceRow = row;
          break;
        }
      }
      if (!movingEntry) return;

      const targetEntries = sortedBidLevelingEntries(targetRow);
      const sourceFixtureId = sourceRow?.fixture.fixtureId ?? movingEntry.comparison.linkedSpecFixtureId;
      const sourceIndexInTarget = targetEntries.findIndex((entry) =>
        bidLevelingEntryMatchesPayload(entry, payload)
      );
      let insertionIndex = targetIndex ?? targetEntries.length;
      if (
        sourceFixtureId === targetSpecFixtureId &&
        sourceIndexInTarget >= 0 &&
        sourceIndexInTarget < insertionIndex
      ) {
        insertionIndex -= 1;
      }

      const nextTargetEntriesWithoutMoving = targetEntries.filter(
        (entry) => !bidLevelingEntryMatchesPayload(entry, payload)
      );
      insertionIndex = Math.max(
        0,
        Math.min(insertionIndex, nextTargetEntriesWithoutMoving.length)
      );
      const nextTargetEntries = [
        ...nextTargetEntriesWithoutMoving.slice(0, insertionIndex),
        movingEntry,
        ...nextTargetEntriesWithoutMoving.slice(insertionIndex),
      ];
      const placements = nextTargetEntries.map((entry, index) => ({
        entry,
        linkedSpecFixtureId: targetSpecFixtureId,
        rank: bidRankForIndex(index),
      }));

      if (sourceRow && sourceFixtureId && sourceFixtureId !== targetSpecFixtureId) {
        placements.push(
          ...sortedBidLevelingEntries(sourceRow)
            .filter((entry) => !bidLevelingEntryMatchesPayload(entry, payload))
            .map((entry, index) => ({
              entry,
              linkedSpecFixtureId: sourceFixtureId,
              rank: bidRankForIndex(index),
            }))
        );
      }

      try {
        let nextComparison: BidComparisonResponse | null = null;
        for (const placement of placements) {
          const response = await fetch(
            `/api/fixture-intake/documents/${encodeURIComponent(
              selectedDocumentId
            )}/bids/${encodeURIComponent(
              placement.entry.comparison.bidDocumentId
            )}/fixtures/${encodeURIComponent(placement.entry.comparison.bidFixtureId)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                linkedSpecFixtureId: placement.linkedSpecFixtureId,
                rank: placement.rank,
              }),
            }
          );
          nextComparison = await readJson<BidComparisonResponse>(response);
        }

        if (nextComparison) setBidComparison(nextComparison);
        setExpandedBidFixtureIds((current) => {
          const next = new Set(current);
          next.add(targetSpecFixtureId);
          return next;
        });
        setBidTaskMessage(null);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Could not move bid fixture.";
        setBidTaskMessage(message);
      }
    },
    [bidComparisonForSelectedDocument, selectedDocumentId]
  );
  const dropBidFixture = React.useCallback(
    (
      event: React.DragEvent<HTMLTableRowElement>,
      targetSpecFixtureId: string,
      targetIndex: number | null
    ) => {
      const payload = bidFixtureDragPayloadFromEvent(event);
      if (!payload) return;
      event.preventDefault();
      event.stopPropagation();
      void moveBidFixture(payload, targetSpecFixtureId, targetIndex);
    },
    [moveBidFixture]
  );
  const getBidFixtureRowDropTarget = React.useCallback(
    (fixture: FixtureSeed) => {
      if (!bidComparisonForSelectedDocument) return null;
      return {
        onDragOver: allowBidFixtureDrop,
        onDrop: (event: React.DragEvent<HTMLTableRowElement>) =>
          dropBidFixture(event, fixture.fixtureId, null),
      };
    },
    [allowBidFixtureDrop, bidComparisonForSelectedDocument, dropBidFixture]
  );
  const handleBidFixtureUpdated = React.useCallback(
    (comparison: BidFixtureComparison, updatedFixture: FixtureSeed) => {
      setBidComparison((current) =>
        replaceBidFixtureInComparison(current, comparison, updatedFixture)
      );
    },
    []
  );
  const saveBidFixtureField = React.useCallback(
    async (
      comparison: BidFixtureComparison,
      _fixture: FixtureSeed,
      field: Parameters<SaveFixtureTableField>[1],
      value: string
    ) => {
      if (!selectedDocumentId) {
        throw new Error("No fixture schedule is selected.");
      }
      const payload: CanonicalScheduleField = {
        key: field.saveKey ?? field.key,
        label: field.label,
        value,
        source: field.saveSource ?? field.source,
      };

      try {
        const response = await fetch(
          `/api/fixture-intake/documents/${encodeURIComponent(
            selectedDocumentId
          )}/bids/${encodeURIComponent(comparison.bidDocumentId)}/fixtures/${encodeURIComponent(
            comparison.bidFixtureId
          )}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: [payload] }),
          }
        );
        setBidComparison(await readJson<BidComparisonResponse>(response));
        setBidTaskMessage(null);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Could not update bid fixture.";
        setBidTaskMessage(message);
        throw error;
      }
    },
    [selectedDocumentId]
  );
  const getBidFixtureExpandedRows = React.useCallback(
    (fixture: FixtureSeed): FixtureSeedExpandedRow[] => {
      const row = bidRowsByFixtureId.get(fixture.fixtureId);
      if (!row) return [];

      return sortedBidLevelingEntries(row)
        .map((entry, index) => {
          const selectionKey = bidLevelingEntrySelectionKey(entry, index);
          const dragKey = bidFixtureActionKey(entry.comparison);
          return {
            id: selectionKey,
            fixture: bidFixtureWithTableMetadata(entry.bid, entry.comparison),
            label: bidDocumentDisplayName(entry.bid),
            documentId: entry.bid.document.id,
            className: draggingBidFixtureKey === dragKey ? "opacity-60" : undefined,
            specFindResult: entry.comparison.bidSpecFindResult,
            modelConfigureResult: entry.comparison.bidOemResult,
            dragAction: selectedDocumentId
              ? {
                  label: `Drag bid fixture ${
                    entry.comparison.bidFixture.tag?.trim() || entry.comparison.bidFixtureId
                  }`,
                  onDragStart: (event) => {
                    event.stopPropagation();
                    const payload: BidFixtureDragPayload = {
                      type: "bid-fixture",
                      documentId: selectedDocumentId,
                      bidDocumentId: entry.comparison.bidDocumentId,
                      bidFixtureId: entry.comparison.bidFixtureId,
                      sourceSpecFixtureId: fixture.fixtureId,
                    };
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData(BID_FIXTURE_DRAG_MIME, JSON.stringify(payload));
                    event.dataTransfer.setData(
                      "text/plain",
                      entry.comparison.bidFixture.tag?.trim() ||
                        entry.comparison.bidFixtureId
                    );
                    setDraggingBidFixtureKey(dragKey);
                  },
                  onDragEnd: () => setDraggingBidFixtureKey(null),
                }
              : undefined,
            dropTarget: {
              onDragOver: allowBidFixtureDrop,
              onDrop: (event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const insertAfter = event.clientY > rect.top + rect.height / 2;
                dropBidFixture(event, fixture.fixtureId, index + (insertAfter ? 1 : 0));
              },
            },
            selectionAction: {
              label: `Select bid fixture ${
                entry.comparison.bidFixture.tag?.trim() || entry.comparison.bidFixtureId
              } from ${bidDocumentDisplayName(entry.bid)}`,
              checked: selectedBidFixtureKeys.has(selectionKey),
              onCheckedChange: (checked) => toggleBidFixtureSelection(selectionKey, checked),
            },
            onFixtureUpdated: (updatedFixture) =>
              handleBidFixtureUpdated(entry.comparison, updatedFixture),
            onSaveField: (fixtureToSave, field, value) =>
              saveBidFixtureField(entry.comparison, fixtureToSave, field, value),
          };
        });
    },
    [
      bidRowsByFixtureId,
      allowBidFixtureDrop,
      draggingBidFixtureKey,
      dropBidFixture,
      handleBidFixtureUpdated,
      saveBidFixtureField,
      selectedBidFixtureKeys,
      selectedDocumentId,
      toggleBidFixtureSelection,
    ]
  );

  React.useEffect(() => {
    const saved = selectedDocumentId
      ? readFixtureTableViewPreference(selectedDocumentId)
      : {};
    React.startTransition(() => {
      setExpandedBidFixtureIds(new Set(saved.expandedBidFixtureIds ?? []));
      setSelectedBidFixtureKeys(new Set());
    });
  }, [selectedDocumentId]);

  function stopRunningAgent() {
    const controller = activeSpecFindAbortRef.current;
    const runId = activeSpecFindRunIdRef.current;
    if (runId) {
      stoppedSpecFindRunIdsRef.current.add(runId);
      activeSpecFindRunIdRef.current += 1;
    }
    activeSpecFindAbortRef.current = null;
    controller?.abort();
    setIsRunningSpecFind(false);
    setAgentRun(null);
    setTaskMessage(null);
    if (selectedDocumentId) {
      notifyIntakeAgentStopped(selectedDocumentId);
      void refreshAgentResults(selectedDocumentId);
    }
  }

  function handleFixtureUpdated(updated: FixtureSeed) {
    const previous = runs
      .flatMap((run) => run.fixtures)
      .find((fixture) => fixture.fixtureId === updated.fixtureId);
    const identityChanged = fixtureOemSearchIdentityChanged(previous, updated);
    setRuns((current) =>
      current.map((run) => ({
        ...run,
        fixtures: run.fixtures.map((fixture) =>
          fixture.fixtureId === updated.fixtureId ? updated : fixture
        ),
      }))
    );
    if (identityChanged) {
      setSpecFindResults((current) =>
        current.filter((result) => result.fixtureId !== updated.fixtureId)
      );
      setSearchResults((current) =>
        current.filter((result) => result.fixtureId !== updated.fixtureId)
      );
    }
  }

  async function refreshBidComparison(documentId = selectedDocumentId) {
    if (!documentId) {
      setBidComparison(null);
      return;
    }

    try {
      const response = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/bids`,
        { cache: "no-store" }
      );
      const payload = await readJson<BidComparisonResponse>(response);
      setBidComparison(payload);
      setBidTaskMessage(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load bid comparisons.";
      setBidTaskMessage(message);
    }
  }

  async function refreshProjectContext(documentId = selectedDocumentId) {
    if (!documentId) {
      setProjectContext(null);
      return;
    }

    const cached = readCachedProjectContext(documentId);
    if (cached) {
      setProjectContext(cached);
      setProjectContextMessage(null);
      return;
    }

    const pending = pendingProjectContextRequests.get(documentId);
    if (pending) {
      setIsLoadingProjectContext(true);
      try {
        setProjectContext(await pending);
        setProjectContextMessage(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not load project files.";
        setProjectContextMessage(message);
      } finally {
        setIsLoadingProjectContext(false);
      }
      return;
    }

    setIsLoadingProjectContext(true);
    const request = fetch(
      `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/context`,
      { cache: "no-store" }
    )
      .then((response) => readJson<ProjectContextResponse>(response))
      .then(writeCachedProjectContext)
      .finally(() => {
        pendingProjectContextRequests.delete(documentId);
      });
    pendingProjectContextRequests.set(documentId, request);
    try {
      setProjectContext(await request);
      setProjectContextMessage(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load project files.";
      setProjectContextMessage(message);
    } finally {
      setIsLoadingProjectContext(false);
    }
  }

  async function refreshBidFiles(documentId = selectedDocumentId) {
    if (!documentId) {
      setBidFiles(null);
      return;
    }

    const cached = readCachedBidFiles(documentId);
    if (cached) {
      setBidFiles(cached);
      setBidFilesMessage(null);
      return;
    }

    const pending = pendingBidFilesRequests.get(documentId);
    if (pending) {
      setIsLoadingBidFiles(true);
      try {
        setBidFiles(await pending);
        setBidFilesMessage(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not load bid files.";
        setBidFilesMessage(message);
      } finally {
        setIsLoadingBidFiles(false);
      }
      return;
    }

    setIsLoadingBidFiles(true);
    const request = fetch(
      `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/bids/files`,
      { cache: "no-store" }
    )
      .then((response) => readJson<BidFilesResponse>(response))
      .then(writeCachedBidFiles)
      .finally(() => {
        pendingBidFilesRequests.delete(documentId);
      });
    pendingBidFilesRequests.set(documentId, request);
    try {
      setBidFiles(await request);
      setBidFilesMessage(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load bid files.";
      setBidFilesMessage(message);
    } finally {
      setIsLoadingBidFiles(false);
    }
  }

  const refreshAgentResults = React.useCallback(async (documentId = selectedDocumentId) => {
    if (!documentId) return;
    const response = await fetch(
      `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/agent-results`,
      { cache: "no-store" }
    );
    const payload = await readJson<AgentResultsResponse>(response);
    setSpecFindResults(payload.specFindResults ?? []);
    setSearchResults(payload.modelConfigureResults ?? []);
  }, [selectedDocumentId]);

  async function startProjectRefreshRun(documentId: string): Promise<ExtractionResult> {
    const response = await fetch(
      `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolveOem: true }),
      }
    );
    const payload = await readJson<ProjectRefreshRunResponse>(response);
    await waitForIntakeRun(payload.run.id);
    return loadIntakeDocumentDetail(documentId);
  }

  async function applyRefreshedProjectToWorkbench(
    extracted: ExtractionResult,
    options: { keepSelection?: boolean } = {}
  ): Promise<void> {
    loadSeqRef.current += 1;
    setRuns((current) =>
      current.map((run) =>
        run.id === extracted.document.id || run.document?.id === extracted.document.id
          ? {
              ...run,
              id: extracted.document.id,
              document: extracted.document,
              fixtures: extracted.fixtures,
              warnings: extracted.warnings ?? [],
              state: "complete",
              error: null,
              fileThinking: finalizeIntakeFileThinking(run.fileThinking, extracted),
            }
          : run
      )
    );
    setSelectedRunId(extracted.document.id);
    setSelectedFixtureId((current) =>
      options.keepSelection && current ? current : extracted.fixtures[0]?.fixtureId ?? null
    );
    pruneOemResultsForExtractedFixtures(extracted.fixtures);
    await refreshAgentResults(extracted.document.id);
  }

  function pruneOemResultsForExtractedFixtures(nextFixtures: FixtureSeed[]) {
    const specByFixtureId = new Map(specFindResults.map((result) => [result.fixtureId, result]));
    const modelByFixtureId = new Map(searchResults.map((result) => [result.fixtureId, result]));
    const reusableFixtureIds = new Set(
      nextFixtures
        .filter((fixture) =>
          isReusableOemResolution({
            fixture,
            specFind: specByFixtureId.get(fixture.fixtureId),
            modelConfigure: modelByFixtureId.get(fixture.fixtureId),
          })
        )
        .map((fixture) => fixture.fixtureId)
    );

    setSpecFindResults((current) =>
      current.filter((result) => reusableFixtureIds.has(result.fixtureId))
    );
    setSearchResults((current) =>
      current.filter((result) => reusableFixtureIds.has(result.fixtureId))
    );
  }

  async function uploadProjectContextFiles(files: File[]) {
    if (!selectedDocumentId || files.length === 0) return;
    const documentId = selectedDocumentId;
    const filesToUpload = normalizeProjectContextUploadFiles(files);
    if (filesToUpload.length === 0) return;

    setProjectContextMessage(null);
    setIsUploadingProjectContext(true);
    try {
      const formData = new FormData();
      for (const file of filesToUpload) {
        formData.append("files", file, file.name);
        formData.append("paths", file.name);
      }
      const response = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/context`,
        {
          method: "POST",
          body: formData,
        }
      );
      const payload = await readJson<ProjectContextResponse>(response);
      setProjectContext(writeCachedProjectContext(payload));
      setProjectContextMessage(
        `${filesToUpload.length} project file${filesToUpload.length === 1 ? "" : "s"} saved. Refreshing specs...`
      );
      await extractExistingDocument(documentId, payload);
      setProjectContextMessage(
        `${filesToUpload.length} project file${filesToUpload.length === 1 ? "" : "s"} saved and specs refreshed.`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not upload project files.";
      setProjectContextMessage(message);
    } finally {
      setIsUploadingProjectContext(false);
    }
  }

  async function deleteProjectContextFile(fileId: string) {
    if (!selectedDocumentId) return;
    const documentId = selectedDocumentId;

    setProjectContextMessage(null);
    setIsUploadingProjectContext(true);
    try {
      const response = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(
          documentId
        )}/context/${encodeURIComponent(fileId)}`,
        { method: "DELETE" }
      );
      const payload = await readJson<ProjectContextResponse>(response);
      setProjectContext(writeCachedProjectContext(payload));
      setProjectContextMessage("Project file removed.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not delete project file.";
      setProjectContextMessage(message);
    } finally {
      setIsUploadingProjectContext(false);
    }
  }

  async function retryProjectContextOcr(fileIds?: string[]) {
    if (!selectedDocumentId) return;
    const documentId = selectedDocumentId;
    const ids = [...new Set(fileIds?.map((id) => id.trim()).filter(Boolean) ?? [])];
    const retryIds =
      ids.length > 0
        ? ids
        : projectContext?.files.map((file) => file.id) ?? [];

    setProjectContextMessage(null);
    setRetryingProjectContextFileIds((current) => {
      const next = new Set(current);
      retryIds.forEach((id) => next.add(id));
      return next;
    });

    try {
      if (!(await ensureAiFeaturesReady())) {
        const unavailable = aiCredentialSessionCache?.state;
        throw new Error(
          unavailable?.status === "unavailable"
            ? unavailable.error
            : "OpenAI key unavailable."
        );
      }

      const endpoint =
        ids.length === 1
          ? `/api/fixture-intake/documents/${encodeURIComponent(
              documentId
            )}/context/${encodeURIComponent(ids[0]!)}/ocr-lite`
          : `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/context/ocr-lite`;
      const response = await fetch(endpoint, { method: "POST" });
      const payload = await readJson<ProjectContextLiteOcrResponse>(response);
      setProjectContext(writeCachedProjectContext(payload.context));
      const retryMessage = projectContextOcrRetryMessage(payload);
      setProjectContextMessage(`${retryMessage} Refreshing specs...`);
      await extractExistingDocument(documentId, payload.context);
      setProjectContextMessage(`${retryMessage} Specs refreshed.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not retry project OCR.";
      setProjectContextMessage(message);
    } finally {
      setRetryingProjectContextFileIds((current) => {
        const next = new Set(current);
        retryIds.forEach((id) => next.delete(id));
        return next;
      });
    }
  }

  async function uploadBidFiles(files: File[]) {
    if (!selectedDocumentId || files.length === 0) return;
    const documentId = selectedDocumentId;

    const filesToUpload = normalizeBidUploadFiles(files);
    if (filesToUpload.length === 0) return;

    const shouldResolveOem = true;
    setBidTaskMessage(null);
    setIsUploadingBid(true);
    setIsResolvingBid(shouldResolveOem);
    try {
      if (shouldResolveOem && !(await ensureAiFeaturesReady())) {
        const unavailable = aiCredentialSessionCache?.state;
        throw new Error(
          unavailable?.status === "unavailable"
            ? unavailable.error
            : "OpenAI key unavailable."
        );
      }

      const formData = new FormData();
      for (const file of filesToUpload) {
        formData.append("files", file, file.name);
        formData.append("paths", file.name);
      }
      formData.append("resolveOem", "true");
      const response = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/bids`,
        {
          method: "POST",
          body: formData,
        }
      );
      const payload = await readJson<BidUploadRunResponse>(response);
      if (payload.comparison) setBidComparison(payload.comparison);
      const runId = payload.run?.id ?? payload.runId ?? null;
      if (runId) {
        setBidTaskMessage("Processing bid package...");
        await waitForIntakeRun(runId);
        const comparisonResponse = await fetch(
          `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/bids`,
          { cache: "no-store" }
        );
        setBidComparison(await readJson<BidComparisonResponse>(comparisonResponse));
      }
      removeCachedBidFiles(documentId);
      setBidFiles(null);
      setBidTaskMessage(
        summarizeBidUploadBatchFailures(payload.uploads) ??
          (runId ? "Bid package imported." : null)
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not upload bid.";
      setBidTaskMessage(message);
    } finally {
      setIsUploadingBid(false);
      setIsResolvingBid(false);
    }
  }

  async function retryBidExtraction(bidDocumentIds: string[]) {
    if (!selectedDocumentId) return;
    const documentId = selectedDocumentId;
    const ids = [...new Set(bidDocumentIds.map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0) return;

    setBidTaskMessage(null);
    setBidFilesMessage(null);
    setRetryingBidDocumentIds((current) => {
      const next = new Set(current);
      ids.forEach((id) => next.add(id));
      return next;
    });

    try {
      const response = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/bids/refresh`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bidDocumentIds: ids, resolveOem: true }),
        }
      );
      const payload = await readJson<BidRefreshRunsResponse>(response);
      for (const run of payload.runs) {
        await waitForIntakeRun(run.id);
      }
      const comparisonResponse = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/bids`,
        { cache: "no-store" }
      );
      setBidComparison(await readJson<BidComparisonResponse>(comparisonResponse));
      removeCachedBidFiles(documentId);
      setBidFiles(null);
      const message = bidRefreshMessage(payload.runs.length);
      setBidFilesMessage(message);
      setBidTaskMessage(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not refresh bid files.";
      setBidFilesMessage(message);
      setBidTaskMessage(message);
    } finally {
      setRetryingBidDocumentIds((current) => {
        const next = new Set(current);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  }

  React.useEffect(() => {
    if (!selectedDocumentId || isLoadingHistory) {
      return;
    }
    if (!isScheduleView) return;
    if (bidComparison?.specDocument.id === selectedDocumentId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshBidComparison(selectedDocumentId);
    // Refresh is intentionally keyed to the selected document; helper captures live UI setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedDocumentId,
    isLoadingHistory,
    isScheduleView,
    bidComparison?.specDocument.id,
  ]);

  React.useEffect(() => {
    if (!selectedDocumentId || (isLoadingHistory && !isFilesDeepLink)) {
      return;
    }
    if (projectContext?.documentId === selectedDocumentId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshProjectContext(selectedDocumentId);
    // Refresh is intentionally keyed to the selected document; helper captures live UI setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDocumentId, isLoadingHistory, isFilesDeepLink, projectContext?.documentId]);

  React.useEffect(() => {
    if (!selectedDocumentId || (isLoadingHistory && !isFilesDeepLink)) {
      return;
    }
    if (filesPanelBidFiles?.specDocumentId === selectedDocumentId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshBidFiles(selectedDocumentId);
    // Refresh is intentionally keyed to the selected document; helper captures live UI setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDocumentId, isLoadingHistory, isFilesDeepLink, filesPanelBidFiles?.specDocumentId]);

  const activePipelineRun =
    runs.find((run) => run.state === "uploading" || run.state === "extracting") ?? null;

  const isPipelineRunning =
    agentRun?.status === "running" ||
    isRunningSpecFind ||
    Boolean(activePipelineRun);
  const isProjectExtractionRunning =
    Boolean(activePipelineRun) ||
    (agentRun?.status === "running" && agentRun.mode === "extract");
  const isRetryingProjectContextOcr = retryingProjectContextFileIds.size > 0;
  const isRetryingBidRefresh = retryingBidDocumentIds.size > 0;

  const showThinkingInsteadOfGrid =
    !selectedDocumentId &&
    (activePipelineRun?.state === "uploading" ||
      activePipelineRun?.state === "extracting");

  const showIntakeEmptyState =
    showIntakeHome && !isLoadingHistory && !showThinkingInsteadOfGrid && !isPipelineRunning;

  const loadSeqRef = React.useRef(0);
  const uploadInFlightRef = React.useRef(false);
  const historyLoadedRef = React.useRef(Boolean(initialData));

  const mergeRunsFromServer = React.useCallback(
    (current: UploadRun[], history: IntakeDocumentSummary[]): UploadRun[] => {
      const hydratedRuns = history.map((item) => ({
        id: item.document.id,
        fileName: item.document.filename,
        document: item.document,
        fixtures: current.find(
          (run) => run.id === item.document.id || run.document?.id === item.document.id
        )?.fixtures ?? [],
        warnings: item.warnings ?? [],
        state: item.document.status === "extracted" ? "complete" : "queued",
        error: null,
      })) satisfies UploadRun[];

      const serverDocumentIds = new Set(
        hydratedRuns.flatMap((run) => [run.id, run.document?.id].filter(Boolean) as string[])
      );
      const inFlightRuns = current.filter(
        (run) =>
          (run.state === "uploading" || run.state === "extracting") &&
          !serverDocumentIds.has(run.id) &&
          !(run.document?.id && serverDocumentIds.has(run.document.id))
      );

      const merged = [...inFlightRuns];
      for (const serverRun of hydratedRuns) {
        const localMatch = current.find(
          (run) =>
            run.id === serverRun.id ||
            run.document?.id === serverRun.id ||
            run.id === serverRun.document?.id
        );
        if (localMatch?.state === "extracting" && serverRun.state !== "complete") {
          merged.push({
            ...serverRun,
            state: "extracting",
            fileThinking: localMatch.fileThinking,
          });
          continue;
        }
        if (localMatch?.fixtures.length) {
          merged.push({
            ...serverRun,
            fixtures: localMatch.fixtures,
            warnings: localMatch.warnings.length > 0 ? localMatch.warnings : serverRun.warnings,
            state: localMatch.state,
            fileThinking: localMatch.fileThinking,
          });
          continue;
        }
        merged.push(serverRun);
      }

      return merged;
    },
    []
  );

  const refreshRunsFromServer = React.useCallback(async (force = false) => {
    if (uploadInFlightRef.current) return;
    const seq = ++loadSeqRef.current;
    if (!historyLoadedRef.current) {
      setIsLoadingHistory(true);
    }
    try {
      const history = await loadIntakeDocumentSummaries({ force });
      if (seq !== loadSeqRef.current) return;
      setRuns((current) => mergeRunsFromServer(current, history));
      const urlDocumentId = new URLSearchParams(window.location.search).get("documentId");
      setSelectedRunId((current) => {
        if (current) return current;
        const hydratedRuns = mergeRunsFromServer([], history);
        const initialRun =
          urlDocumentId
            ? hydratedRuns.find(
                (run) => run.id === urlDocumentId || run.document?.id === urlDocumentId
              ) ?? null
            : hydratedRuns[0] ?? null;
        return initialRun?.id ?? null;
      });
      setSelectedFixtureId((current) => {
        if (current) return current;
        const hydratedRuns = mergeRunsFromServer([], history);
        const urlDocumentId = new URLSearchParams(window.location.search).get("documentId");
        const initialRun =
          urlDocumentId
            ? hydratedRuns.find(
                (run) => run.id === urlDocumentId || run.document?.id === urlDocumentId
              ) ?? null
            : hydratedRuns[0] ?? null;
        return initialRun?.fixtures[0]?.fixtureId ?? null;
      });
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      const message = error instanceof Error ? error.message : "Could not load intake history.";
      setTaskMessage(message);
    } finally {
      if (seq === loadSeqRef.current) {
        historyLoadedRef.current = true;
        setIsLoadingHistory(false);
      }
    }
  }, [mergeRunsFromServer]);

  React.useEffect(() => {
    if (!historyLoadedRef.current) void refreshRunsFromServer();
    return subscribeIntakeDocumentsChanged(() => {
      void refreshRunsFromServer(true);
    });
  }, [refreshRunsFromServer]);

  React.useEffect(() => (
    subscribeIntakeDocumentRenamed((document) => {
      setRuns((current) =>
        current.map((run) => {
          const matchesRun = run.id === document.id || run.document?.id === document.id;
          if (!matchesRun) return run;
          return {
            ...run,
            document: {
              ...(run.document ?? document),
              ...document,
            },
          };
        })
      );
    })
  ), []);

  async function processUpload({ files, projectName }: IntakeUploadPayload) {
    if (files.length === 0) return;

    uploadInFlightRef.current = true;
    const localId = crypto.randomUUID();
    const uploadLabel =
      projectName?.trim() ||
      (files.length === 1 ? files[0]!.name : `${files.length} project files`);
    const initialFileThinking = buildIntakeFileThinking(files, "uploading");
    let activeDocumentId: string | null = null;

    try {
      setSearchResults([]);
      setTaskMessage(null);
      setRuns((current) => [
        ...current,
        {
          id: localId,
          fileName: uploadLabel,
          document: null,
          fixtures: [],
          warnings: [],
          state: "uploading",
          error: null,
          fileThinking: initialFileThinking,
        },
      ]);
      setSelectedRunId(localId);
      setAgentRun({
        mode: "extract",
        step: "intake:classify",
        status: "running",
        completedPhases: [],
        leanSpecSearch: null,
        runComplete: false,
      });

      try {
        const formData = new FormData();
        for (const file of files) {
          formData.append("files", file, file.name);
        }
        formData.append("resolveOem", "true");
        if (projectName) formData.append("projectName", projectName);
        const uploadResponse = await fetch("/api/fixture-intake/documents/upload", {
          method: "POST",
          body: formData,
        });
        const document = await readJson<IntakeDocumentUploadResponse>(uploadResponse);
        activeDocumentId = document.id;
        notifyIntakeAgentStarted(document.id);
        setSelectedRunId(localId);
        setRuns((current) =>
          current.map((run) =>
            run.id === localId
              ? {
                  ...run,
                  document,
                  state: "extracting",
                  fileThinking: updateIntakeFileThinkingStatus(
                    run.fileThinking,
                    "extracting"
                  ),
                }
              : run
          )
        );
        setAgentRun({
          mode: "extract",
          step: "intake:extract",
          status: "running",
          completedPhases: [],
          leanSpecSearch: null,
          runComplete: false,
        });

        setRuns((current) =>
          current.map((run) =>
            run.id === localId || run.document?.id === document.id
              ? {
                  ...run,
                  fileThinking: updateIntakeFileThinkingStatus(
                    run.fileThinking,
                    "validating"
                  ),
                }
              : run
          )
        );
        setAgentRun({
          mode: "extract",
          step: "intake:validate",
          status: "running",
          completedPhases: [],
          leanSpecSearch: null,
          runComplete: false,
        });
        const extracted = document.runId
          ? await loadExtractedDocumentAfterRun(document.id, document.runId)
          : await extractDocumentNow(document.id);
        loadSeqRef.current += 1;
        setRuns((current) =>
          current.map((run) =>
            run.id === localId || run.document?.id === document.id
              ? {
                  ...run,
                  id: extracted.document.id,
                  document: extracted.document,
                  fixtures: extracted.fixtures,
                  warnings: extracted.warnings ?? [],
                  state: "complete",
                  fileThinking: finalizeIntakeFileThinking(run.fileThinking, extracted),
                }
              : run
          )
        );
        setSelectedRunId(extracted.document.id);
        setSelectedFixtureId((current) => current ?? extracted.fixtures[0]?.fixtureId ?? null);
        navigateWorkbench({
          documentId: extracted.document.id,
          view: null,
          mode: "replace",
        });
        setAgentRun({
          mode: "extract",
          step: "done:ready",
          status: extracted.fixtures.length > 0 ? "succeeded" : "failed",
          completedPhases: ["intake"],
          leanSpecSearch: null,
          runComplete: true,
        });
        if (extracted.fixtures.length === 0) {
          const warningText =
            extracted.warnings?.[0] ??
            extracted.document.classificationReason ??
            "No fixture schedule rows were found in this document.";
          setTaskMessage(warningText);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        setRuns((current) =>
          current.map((run) =>
            run.id === localId
              ? {
                  ...run,
                  state: "failed",
                  error: message,
                  fileThinking: updateIntakeFileThinkingStatus(
                    run.fileThinking,
                    "error",
                    message
                  ),
                }
              : run
          )
        );
        setAgentRun({
          mode: "extract",
          step: "intake:extract",
          status: "failed",
          completedPhases: [],
          leanSpecSearch: null,
          runComplete: true,
        });
        setTaskMessage(message);
      } finally {
        if (activeDocumentId) notifyIntakeAgentStopped(activeDocumentId);
      }
    } finally {
      uploadInFlightRef.current = false;
      notifyIntakeDocumentsChanged();
    }
  }

  const processUploadEvent = React.useEffectEvent(processUpload);

  React.useEffect(() => {
    function processPendingUpload() {
      const pending = consumePendingIntakeUpload();
      if (pending) void processUploadEvent(pending);
    }

    processPendingUpload();
    return subscribeIntakeUploadSubmit(processPendingUpload);
  }, []);

  async function extractExistingDocument(
    documentId: string,
    contextOverride?: ProjectContextResponse | null
  ): Promise<boolean> {
    setTaskMessage(null);
    notifyIntakeAgentStarted(documentId);
    const fileContext = contextOverride ?? projectContext;
    const existingFileThinking = buildExistingProjectFileThinking(
      fileContext,
      selectedRun?.document ?? null,
      documentId
    );
    setAgentRun({
      mode: "extract",
      step: "intake:extract",
      status: "running",
      completedPhases: [],
      leanSpecSearch: null,
      runComplete: false,
    });
    setRuns((current) =>
      current.map((run) =>
        run.id === documentId || run.document?.id === documentId
          ? { ...run, state: "extracting", error: null, fileThinking: existingFileThinking }
          : run
      )
    );

    try {
      if (!(await ensureAiFeaturesReady())) {
        const unavailable = aiCredentialSessionCache?.state;
        throw new Error(
          unavailable?.status === "unavailable"
            ? unavailable.error
            : "OpenAI key unavailable."
        );
      }

      const extracted = await startProjectRefreshRun(documentId);
      await applyRefreshedProjectToWorkbench(extracted);
      setAgentRun({
        mode: "extract",
        step: "done:ready",
        status: extracted.fixtures.length > 0 ? "succeeded" : "failed",
        completedPhases: ["intake", "spec-find", "model-configure"],
        leanSpecSearch: null,
        runComplete: true,
      });
      if (extracted.fixtures.length === 0) {
        const warningText =
          extracted.warnings?.[0] ??
          extracted.document.classificationReason ??
          "No fixture schedule rows were found in this document.";
        setTaskMessage(warningText);
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Extraction failed.";
      setRuns((current) =>
        current.map((run) =>
          run.id === documentId || run.document?.id === documentId
            ? {
                ...run,
                state: "failed",
                error: message,
                fileThinking: updateIntakeFileThinkingStatus(run.fileThinking, "error", message),
              }
            : run
        )
      );
      setAgentRun({
        mode: "extract",
        step: "intake:extract",
        status: "failed",
        completedPhases: [],
        leanSpecSearch: null,
        runComplete: true,
      });
      setTaskMessage(message);
      return false;
    } finally {
      notifyIntakeAgentStopped(documentId);
      notifyIntakeDocumentsChanged();
    }
  }

  async function runOemResolveForFixtures(
    targetFixtures: FixtureSeed[],
    options: {
      force?: boolean;
      trackAgentRun?: boolean;
      signal?: AbortSignal;
      runId?: number;
    } = {}
  ) {
    if (!(await ensureAiFeaturesReady())) {
      throw new Error("Azure Key Vault OpenAI key is unavailable.");
    }

    const trackAgentRun = options.trackAgentRun ?? false;
    const fixtureIds = targetFixtures.map((fixture) => fixture.fixtureId);
    const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;

    if (trackAgentRun) {
      if (searchDocumentId) notifyIntakeAgentStarted(searchDocumentId);
      setAgentRun({
        mode: "oem-resolve",
        step: "spec-find:plan",
        status: "running",
        completedPhases: ["intake"],
        leanSpecSearch: {
          tags: targetFixtures.map((fixture) => fixture.tag?.trim() || fixture.fixtureId),
          total: targetFixtures.length,
          fixturePhases: Object.fromEntries(
            targetFixtures.map((fixture) => [
              fixture.tag?.trim() || fixture.fixtureId,
              "pending" as const,
            ])
          ),
          fixtureDetails: {},
        },
        runComplete: false,
      });
    }

    const response = await fetch("/api/fixture-intake/oem-resolve/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: options.signal,
      body: JSON.stringify({
        fixtureIds,
        fixtureSeeds: targetFixtures,
        force: options.force ?? false,
      }),
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }
    if (!response.body) {
      throw new Error("OEM resolution stream did not start.");
    }

    const isCurrentRun = () =>
      options.runId == null ||
      (activeSpecFindRunIdRef.current === options.runId &&
        !stoppedSpecFindRunIdsRef.current.has(options.runId));

    const payload = await consumeAgentStream(response.body, (progress) => {
      if (!isCurrentRun()) return;
      if (progress.result) {
        setSpecFindResults((current) => mergeSpecFindResults(current, [progress.result!]));
      }
      if (progress.resolved) {
        setSearchResults((current) => mergeSearchResults(current, [progress.resolved!]));
      }
      if (!trackAgentRun) return;
      setAgentRun({
        mode: "oem-resolve",
        step: progress.step,
        status: "running",
        completedPhases: progress.completedPhases,
        leanSpecSearch: progress.leanSpecSearch,
        runComplete: false,
      });
    });

    const specResults = payload.specFindResults as SpecFindResult[];
    const modelResults = payload.modelConfigureResults as ResolvedFixture[];
    if (!isCurrentRun()) return payload;

    setSpecFindResults((current) => mergeSpecFindResults(current, specResults));
    setSearchResults((current) => mergeSearchResults(current, modelResults));

    if (trackAgentRun) {
      setTaskMessage(specFindFailureSummary(specResults));
      setAgentRun({
        mode: "oem-resolve",
        step: "done:ready",
        status: "succeeded",
        completedPhases: ["intake", "spec-find", "model-configure"],
        leanSpecSearch: payload.finalProgress,
        runComplete: true,
      });
    }

    return payload;
  }

  async function runAiRefreshForSelected() {
    if (!hasLineItemSelection || selectedAiEnrichmentFixtures.length === 0) return;
    const targetFixtures = selectedAiEnrichmentFixtures;
    const targetFixtureIds = new Set(targetFixtures.map((fixture) => fixture.fixtureId));
    let completedSuccessfully = false;

    setTaskMessage(null);
    setIsRunningSpecFind(true);

    const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;
    const runId = activeSpecFindRunIdRef.current + 1;
    activeSpecFindRunIdRef.current = runId;
    stoppedSpecFindRunIdsRef.current.delete(runId);

    try {
      const controller = new AbortController();
      activeSpecFindAbortRef.current = controller;
      await runOemResolveForFixtures(targetFixtures, {
        force: true,
        trackAgentRun: true,
        signal: controller.signal,
        runId,
      });
      completedSuccessfully =
        activeSpecFindRunIdRef.current === runId &&
        !stoppedSpecFindRunIdsRef.current.has(runId);
      if (
        activeSpecFindRunIdRef.current === runId &&
        activeSpecFindAbortRef.current === controller
      ) {
        activeSpecFindAbortRef.current = null;
      }
    } catch (error) {
      const stopped = stoppedSpecFindRunIdsRef.current.has(runId);
      if (isAbortError(error) || stopped) {
        if (activeSpecFindRunIdRef.current === runId) {
          setTaskMessage(null);
          setAgentRun(null);
        }
        return;
      }
      if (activeSpecFindRunIdRef.current !== runId) return;
      const message =
        error instanceof Error ? error.message : "Could not resolve selected fixtures.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      const stopped = stoppedSpecFindRunIdsRef.current.delete(runId);
      if (activeSpecFindRunIdRef.current === runId && !stopped) {
        activeSpecFindAbortRef.current = null;
        setIsRunningSpecFind(false);
        if (searchDocumentId) notifyIntakeAgentStopped(searchDocumentId);
      }
      if (searchDocumentId && (activeSpecFindRunIdRef.current === runId || stopped)) {
        try {
          await refreshAgentResults(searchDocumentId);
        } catch {
          // The stream already surfaced the useful error; stale agent-result refresh should not
          // put the user back into a failed busy state.
        }
      }
      if (completedSuccessfully) {
        React.startTransition(() => {
          setSelectedFixtureIds((current) => {
            const next = new Set(current);
            for (const fixtureId of targetFixtureIds) next.delete(fixtureId);
            return next;
          });
        });
      }
    }
  }

  const toggleFixtureSelection = React.useCallback((fixtureId: string, checked: boolean) => {
    React.startTransition(() => {
      setSelectedFixtureIds((current) => {
        const next = new Set(current);
        if (checked) next.add(fixtureId);
        else next.delete(fixtureId);
        return next;
      });
    });
  }, []);

  const toggleSelectAllLineItems = React.useCallback((checked: boolean) => {
    React.startTransition(() => {
      setSelectedFixtureIds(
        checked ? new Set(fixtures.map((fixture) => fixture.fixtureId)) : new Set()
      );
    });
  }, [fixtures]);

  function setWorkbenchTab(value: WorkbenchTab) {
    if (!selectedDocumentId && value === "files") return;
    setClientWorkbenchTab(value);
  }

  function retryFromTaskMessage() {
    if (agentRun?.mode === "extract" && selectedRun?.document?.id) {
      void extractExistingDocument(selectedRun.document.id);
      return;
    }
    if (specFindTargetFixtures.length > 0) {
      void runAiRefreshForSelected();
    }
  }

  const taskMessageRetryLabel =
    isPipelineRunning || isRunningSpecFind
      ? null
      : agentRun?.mode === "extract" && selectedRun?.document?.id
        ? "Retry extraction"
        : aiFeaturesReady &&
            (agentRun?.mode === "oem-resolve" || specFindTargetFixtures.length > 0) &&
            specFindTargetFixtures.length > 0
          ? "Retry OEM resolution"
          : null;

  const isAgentBusy = isRunningSpecFind;
  const canRenderFilesBeforeProjectDetail = isFilesDeepLink && Boolean(selectedDocumentId);
  const runningSpecFindFixtureIds = React.useMemo(() => {
    if (!isRunningSpecFind) return EMPTY_FIXTURE_ID_SET;

    const ids = new Set<string>();
    for (const fixture of specFindTargetFixtures) {
      const key = fixture.tag?.trim() || fixture.fixtureId;
      const phase = agentRun?.leanSpecSearch?.fixturePhases[key];
      const hasResult = specFindResults.some((result) => result.fixtureId === fixture.fixtureId);
      if (!phase || phase === "pending" || phase === "searching") {
        ids.add(fixture.fixtureId);
      } else if (phase === "validating" && !hasResult) {
        ids.add(fixture.fixtureId);
      }
    }
    return ids;
  }, [isRunningSpecFind, specFindTargetFixtures, agentRun?.leanSpecSearch, specFindResults]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
      {showThinkingInsteadOfGrid ? (
        <IntakePipelineLoadingState run={activePipelineRun} />
      ) : (isLoadingHistory || isMissingTargetDocument || isLoadingTargetDocumentDetail) &&
        !canRenderFilesBeforeProjectDetail ? (
        <FixtureIntakeLoadingState
          label={
            isMissingTargetDocument || isLoadingTargetDocumentDetail
              ? "Opening project..."
              : "Loading projects..."
          }
        />
      ) : showIntakeEmptyState ? (
        <FixtureIntakeEmptyState
          busy={Boolean(activePipelineRun)}
          disabled={!aiFeaturesReady}
          disabledMessage={aiDisabledMessage}
        />
      ) : (
        <>
          {taskMessage ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <ErrorState
                variant="banner"
                tone={taskMessageTone}
                title={taskMessageTitle}
                description={taskMessage}
                actions={[]}
                className="flex-1"
              />
              {taskMessageRetryLabel ? (
                <Button
                  type="button"
                  className="shrink-0"
                  onClick={retryFromTaskMessage}
                >
                  {taskMessageRetryLabel}
                </Button>
              ) : null}
            </div>
          ) : null}

          <div
            className={cn(
              "grid min-h-0 flex-1 gap-4 overflow-hidden max-xl:overflow-y-auto xl:grid-cols-[minmax(0,1fr)]"
            )}
          >
            <Card
              className={cn(
                "flex h-full min-h-0 min-w-0 flex-col gap-0 self-stretch overflow-hidden rounded-none bg-transparent py-0 shadow-none ring-0"
              )}
            >
              <CardHeader className="shrink-0 space-y-0 px-0 pt-3 pb-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <CardTitle className="min-w-0 w-fit max-w-full truncate py-1 text-xl font-semibold leading-none">
                      {tableTitle}
                    </CardTitle>
                    {selectedDocumentId && selectedRun?.document ? (
                      <IntakeDocumentActionsMenu
                        documentId={selectedDocumentId}
                        filename={selectedRun.document.filename}
                        projectName={selectedRun.document.projectName}
                        variant="inline"
                      />
                    ) : null}
                  </div>
                  {!taskMessage && fixtures.length > 0 && searchableFixtures.length === 0 ? (
                    <CardDescription>
                      No searchable fixtures — need a tag plus manufacturer, model, or description.
                    </CardDescription>
                  ) : null}
                </div>
              </CardHeader>
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="Workbench views"
                    className="grid h-8 w-full max-w-sm grid-cols-2 items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground sm:w-[18rem]"
                  >
                    <button
                      type="button"
                      role="tab"
                      id="fixture-workbench-tab-schedule"
                      aria-controls="fixture-workbench-panel-schedule"
                      aria-selected={isScheduleView}
                      tabIndex={isScheduleView ? 0 : -1}
                      data-active={isScheduleView ? "" : undefined}
                      className={cn(
                        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all outline-none hover:text-foreground",
                        isScheduleView &&
                          "bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30 dark:text-foreground"
                      )}
                      onClick={() => setWorkbenchTab("schedule")}
                    >
                      Specs
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="fixture-workbench-tab-files"
                      aria-controls="fixture-workbench-panel-files"
                      aria-selected={isFilesView}
                      aria-disabled={!selectedDocumentId}
                      tabIndex={isFilesView ? 0 : -1}
                      data-active={isFilesView ? "" : undefined}
                      disabled={!selectedDocumentId}
                      className={cn(
                        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all outline-none hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
                        isFilesView &&
                          "bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30 dark:text-foreground"
                      )}
                      onClick={() => setWorkbenchTab("files")}
                    >
                      Files
                    </button>
                  </div>
                  <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
                    {isScheduleView ? (
                      <>
                        {isAgentBusy ? (
                          <Button
                            variant="destructive"
                            size="sm"
                            aria-label="Stop current AI run"
                            onClick={stopRunningAgent}
                          >
                            <CircleStopIcon />
                            Stop
                          </Button>
                        ) : null}
                        {expandableBidFixtureIds.length > 0 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1.5 px-2"
                            aria-label={
                              allBidFixtureRowsExpanded
                                ? "Collapse all bid fixture rows"
                                : "Expand all bid fixture rows"
                            }
                            title={
                              allBidFixtureRowsExpanded
                                ? "Collapse all bid fixture rows"
                                : "Expand all bid fixture rows"
                            }
                            onClick={toggleAllBidFixtureRows}
                          >
                            {allBidFixtureRowsExpanded ? (
                              <ListCollapseIcon className="size-3.5" />
                            ) : (
                              <ListChevronsUpDownIcon className="size-3.5" />
                            )}
                            <span className="text-xs font-medium">
                              {allBidFixtureRowsExpanded ? "Collapse all" : "Expand all"}
                            </span>
                          </Button>
                        ) : null}
                        {fixtures.length > 0 ? (
                          <React.Suspense
                            fallback={
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 gap-1.5 px-2"
                                disabled
                              >
                                <Loader2Icon className="size-3.5 animate-spin" />
                                <span className="text-xs font-medium">Filter &amp; Sort</span>
                              </Button>
                            }
                          >
                            <FixtureSeedsColumnVisibilityMenu
                              columnVisibility={fixtureSeedColumnVisibility}
                              onColumnVisibilityChange={setFixtureSeedColumnVisibility}
                              fixtures={fixturesForColumnVisibility}
                              sortMode={fixtureSeedSortMode}
                              onSortModeChange={setFixtureSeedSortMode}
                              rowFilters={fixtureSeedRowFilters}
                              onRowFiltersChange={setFixtureSeedRowFilters}
                            />
                          </React.Suspense>
                        ) : null}
                        {selectedDocumentId ? (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1.5 px-2"
                              disabled={
                                isAgentBusy ||
                                isUploadingBid ||
                                isResolvingBid ||
                                isRetryingBidRefresh
                              }
                              title={
                                isUploadingBid
                                  ? "Uploading bid package..."
                                  : isRetryingBidRefresh
                                    ? "Retry extraction is running"
                                    : isResolvingBid
                                    ? "Bid enrichment is running"
                                    : "Add bid package"
                              }
                              onClick={() => setBidUploadDialogOpen(true)}
                            >
                              {isUploadingBid ? (
                                <Loader2Icon className="size-3.5 animate-spin" />
                              ) : (
                                <UploadIcon className="size-3.5" />
                              )}
                              {isUploadingBid ? "Adding bid" : "Add bid"}
                              {bidDocumentCount > 0 ? (
                                <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
                                  {bidDocumentCount}
                                </Badge>
                              ) : null}
                            </Button>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="relative min-h-0 flex-1 overflow-hidden">
                  <div
                    id="fixture-workbench-panel-schedule"
                    role="tabpanel"
                    aria-labelledby="fixture-workbench-tab-schedule"
                    aria-hidden={!isScheduleView}
                    inert={isScheduleView ? undefined : true}
                    className={cn(
                      "absolute inset-0 mt-0 flex min-h-0 flex-1 flex-col overflow-hidden transition-opacity",
                      isScheduleView
                        ? "z-10 opacity-100"
                        : "z-0 pointer-events-none opacity-0"
                    )}
                  >
                    {bidTaskMessage ? (
                      <p className="mb-2 shrink-0 rounded-md border border-amber-500/30 bg-amber-50/40 px-2 py-1.5 text-xs text-amber-800 dark:bg-amber-950/20 dark:text-amber-200">
                        {bidTaskMessage}
                      </p>
                    ) : null}
                    <div className="min-h-0 max-h-full overflow-hidden">
                      <React.Suspense
                        fallback={<FixtureTableLoadingState message="Loading table tools..." />}
                      >
                        <FixtureSeedsTable
                          key={selectedDocumentId ?? "fixture-table"}
                          fixtures={fixtures}
                          tableFieldFixtures={fixturesForColumnVisibility}
                          hasUploads={hasUploads}
                          completedWithoutFixtures={completedWithoutFixtures}
                          extractionWarnings={extractionWarnings}
                          isLoadingHistory={isLoadingHistory}
                          isExtracting={isPipelineRunning}
                          extractionError={selectedRun?.error ?? null}
                          needsExtraction={selectedRun?.document?.status === "uploaded"}
                          onExtract={
                            selectedRun?.document?.id
                              ? () => void extractExistingDocument(selectedRun.document!.id)
                              : undefined
                          }
                          selectedFixtureId={selectedFixture?.fixtureId ?? null}
                          selectedFixtureIds={selectedFixtureIds}
                          onToggleFixtureSelection={toggleFixtureSelection}
                          onToggleSelectAllLineItems={toggleSelectAllLineItems}
                          documentId={selectedDocumentId}
                          specFindResults={specFindResults}
                          modelConfigureResults={searchResults}
                          runningSpecFindFixtureIds={runningSpecFindFixtureIds}
                          queuedSpecFindFixtureIds={EMPTY_FIXTURE_IDS}
                          onFixtureUpdated={handleFixtureUpdated}
                          onModelConfigureUpdated={(result) => {
                            setSearchResults((current) =>
                              mergeSearchResults(current, [result])
                            );
                          }}
                          columnVisibility={fixtureSeedColumnVisibility}
                          onColumnVisibilityChange={setFixtureSeedColumnVisibility}
                          rowFilters={fixtureSeedRowFilters}
                          getRowExpansionState={getBidFixtureRowExpansionState}
                          onToggleRowExpansion={toggleBidFixtureRowExpansion}
                          getExpandedRows={getBidFixtureExpandedRows}
                          getRowDropTarget={getBidFixtureRowDropTarget}
                        />
                      </React.Suspense>
                    </div>
                  </div>
                  <div
                    id="fixture-workbench-panel-files"
                    role="tabpanel"
                    aria-labelledby="fixture-workbench-tab-files"
                    aria-hidden={!isFilesView}
                    inert={isFilesView ? undefined : true}
                    className={cn(
                      "absolute inset-0 mt-0 flex min-h-0 flex-1 overflow-hidden transition-opacity",
                      isFilesView
                        ? "z-10 opacity-100"
                        : "z-0 pointer-events-none opacity-0"
                    )}
                  >
                    <WorkbenchFilesPanel
                      projectContext={
                        projectContext?.documentId === selectedDocumentId ? projectContext : null
                      }
                      bidFiles={filesPanelBidFiles}
                      isLoadingProjectContext={isLoadingProjectContext}
                      isLoadingBidFiles={Boolean(isLoadingBidFiles && !filesPanelBidFiles)}
                      isUploadingProjectContext={isUploadingProjectContext}
                      isProjectContextDisabled={
                        isAgentBusy || isProjectExtractionRunning || isRetryingProjectContextOcr
                      }
                      isProcessingProjectContext={
                        isProjectExtractionRunning || isRetryingProjectContextOcr
                      }
                      isProcessingBidFiles={
                        isAgentBusy ||
                        isPipelineRunning ||
                        isUploadingBid ||
                        isResolvingBid ||
                        isRetryingBidRefresh
                      }
                      retryingProjectContextFileIds={retryingProjectContextFileIds}
                      retryingBidDocumentIds={retryingBidDocumentIds}
                      projectContextMessage={projectContextMessage}
                      bidFilesMessage={bidFilesMessage}
                      onProjectContextFilesSelected={(files) =>
                        void uploadProjectContextFiles(files)
                      }
                      onProjectContextFileDelete={(fileId) => void deleteProjectContextFile(fileId)}
                      onProjectContextRetry={(fileIds) => void retryProjectContextOcr(fileIds)}
                      onBidExtractRetry={(bidDocumentIds) =>
                        void retryBidExtraction(bidDocumentIds)
                      }
                    />
                  </div>
                </div>
              </div>
              <BidUploadDialog
                open={Boolean(selectedDocumentId) && bidUploadDialogOpen}
                onOpenChange={setBidUploadDialogOpen}
                busy={isUploadingBid || isResolvingBid || isRetryingBidRefresh}
                disabled={isAgentBusy || isUploadingBid || isResolvingBid || isRetryingBidRefresh}
                disabledMessage={
                  isAgentBusy ? "Wait for the current AI run to finish before adding bid packages." : null
                }
                onFilesSelected={uploadBidFiles}
              />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function FixtureIntakeLoadingState({ label }: { label: string }) {
  return (
    <div className="flex min-h-[min(720px,calc(100dvh-12rem))] flex-1 items-center justify-center px-4 py-10">
      <div className="flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}

function IntakePipelineLoadingState({ run }: { run: UploadRun | null }) {
  const files = run?.fileThinking ?? [];
  const isUploading = run?.state === "uploading";
  const isValidating = files.some((file) => file.status === "validating");
  const title = isUploading
    ? "Uploading project files..."
    : isValidating
      ? "Finalizing extracted rows..."
      : "Extracting fixture rows...";
  const detail =
    files.length === 0
      ? run?.fileName ?? "Preparing intake"
      : files.length === 1
        ? files[0]!.name
        : `${files.length} files`;

  return (
    <div className="flex min-h-[min(560px,calc(100dvh-14rem))] flex-1 items-start justify-center px-4 py-12">
      <section
        className="flex w-full max-w-2xl items-center gap-3 rounded-md border bg-background px-4 py-3 shadow-sm"
        aria-live="polite"
      >
        <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground" title={detail}>
            {detail}
          </p>
        </div>
      </section>
    </div>
  );
}

function buildIntakeFileThinking(
  files: File[],
  status: IntakeFileThinkingStatus
): IntakeFileThinking[] {
  return files.map((file, index) => ({
    id: `${index}-${file.name}-${file.size}-${file.lastModified}`,
    name: file.name,
    size: file.size,
    status,
  }));
}

function buildExistingProjectFileThinking(
  context: ProjectContextResponse | null,
  document: IntakeDocument | null,
  documentId: string
): IntakeFileThinking[] {
  if (context?.documentId === documentId && context.files.length > 0) {
    return context.files.map((file) => ({
      id: file.id,
      name: file.filename,
      size: file.size,
      status: "extracting",
    }));
  }
  if (!document) return [];
  return [
    {
      id: document.id,
      name: document.filename,
      size: 0,
      status: "extracting",
    },
  ];
}

function updateIntakeFileThinkingStatus(
  files: IntakeFileThinking[] | undefined,
  status: IntakeFileThinkingStatus,
  detail?: string
): IntakeFileThinking[] | undefined {
  return files?.map((file) => ({ ...file, status, detail }));
}

function finalizeIntakeFileThinking(
  files: IntakeFileThinking[] | undefined,
  result: ExtractionResult
): IntakeFileThinking[] | undefined {
  if (!files?.length) return files;
  const evidenceFilenames = new Set(
    result.fixtures.flatMap((fixture) =>
      fixture.sourceEvidence.map((evidence) => normalizedFileThinkingName(evidence.sourceFile))
    )
  );
  const selectedSource = normalizedFileThinkingName(result.document.filename);

  return files.map((file) => {
    const key = normalizedFileThinkingName(file.name);
    const used = evidenceFilenames.has(key) || key === selectedSource;
    return {
      ...file,
      status: used ? "used" : "included",
      detail: used
        ? "This file contributed evidence to extracted fixtures."
        : "Readable project context was available to the extractor.",
    };
  });
}

function normalizedFileThinkingName(filename: string): string {
  return filename.replace(/\\/g, "/").split("/").pop()?.trim().toLowerCase() ?? "";
}

function mergeSearchResults(
  existing: ResolvedFixture[],
  incoming: ResolvedFixture[]
): ResolvedFixture[] {
  const byId = new Map(existing.map((result) => [result.fixtureId, result]));
  for (const result of incoming) {
    byId.set(result.fixtureId, result);
  }
  return [...byId.values()];
}

function WorkbenchFilesPanel({
  projectContext,
  bidFiles,
  isLoadingProjectContext,
  isLoadingBidFiles,
  isUploadingProjectContext,
  isProjectContextDisabled,
  isProcessingProjectContext,
  isProcessingBidFiles,
  retryingProjectContextFileIds,
  retryingBidDocumentIds,
  projectContextMessage,
  bidFilesMessage,
  onProjectContextFilesSelected,
  onProjectContextFileDelete,
  onProjectContextRetry,
  onBidExtractRetry,
}: {
  projectContext: ProjectContextResponse | null;
  bidFiles: BidFilesResponse | null;
  isLoadingProjectContext: boolean;
  isLoadingBidFiles: boolean;
  isUploadingProjectContext: boolean;
  isProjectContextDisabled: boolean;
  isProcessingProjectContext: boolean;
  isProcessingBidFiles: boolean;
  retryingProjectContextFileIds: Set<string>;
  retryingBidDocumentIds: Set<string>;
  projectContextMessage: string | null;
  bidFilesMessage: string | null;
  onProjectContextFilesSelected: (files: File[]) => void;
  onProjectContextFileDelete: (fileId: string) => void;
  onProjectContextRetry: (fileIds?: string[]) => void;
  onBidExtractRetry: (bidDocumentIds: string[]) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto pb-2">
        <ProjectContextPanel
          context={projectContext}
          loading={isLoadingProjectContext}
          uploading={isUploadingProjectContext}
          disabled={isProjectContextDisabled}
          processing={isProcessingProjectContext}
          message={projectContextMessage}
          retryingFileIds={retryingProjectContextFileIds}
          onFilesSelected={onProjectContextFilesSelected}
          onDeleteFile={onProjectContextFileDelete}
          onRetry={onProjectContextRetry}
        />
        <BidFilesPanel
          files={bidFiles}
          loading={isLoadingBidFiles}
          disabled={isProcessingBidFiles}
          retryingBidDocumentIds={retryingBidDocumentIds}
          message={bidFilesMessage}
          onRetryExtract={onBidExtractRetry}
        />
      </div>
    </div>
  );
}

function sortFixtureSeeds(
  fixtures: FixtureSeed[],
  sortMode: FixtureSeedSortMode
): FixtureSeed[] {
  if (sortMode === "schedule") return fixtures;

  return fixtures
    .map((fixture, index) => ({ fixture, index }))
    .sort((left, right) => {
      const leftFixture = left.fixture;
      const rightFixture = right.fixture;
      const tagCompare = compareOptionalText(leftFixture.tag, rightFixture.tag);

      if (sortMode === "tag-asc") {
        return tagCompare || left.index - right.index;
      }
      if (sortMode === "tag-desc") {
        return tagCompare * -1 || left.index - right.index;
      }
      if (sortMode === "manufacturer-asc") {
        return (
          compareOptionalText(
            leftFixture.manufacturerRaw ?? leftFixture.manufacturerNormalized,
            rightFixture.manufacturerRaw ?? rightFixture.manufacturerNormalized
          ) ||
          tagCompare ||
          left.index - right.index
        );
      }
      if (sortMode === "manufacturer-desc") {
        return (
          compareOptionalText(
            leftFixture.manufacturerRaw ?? leftFixture.manufacturerNormalized,
            rightFixture.manufacturerRaw ?? rightFixture.manufacturerNormalized
          ) * -1 ||
          tagCompare ||
          left.index - right.index
        );
      }
      if (sortMode === "model-asc") {
        return (
          compareOptionalText(leftFixture.modelNumberRaw, rightFixture.modelNumberRaw) ||
          tagCompare ||
          left.index - right.index
        );
      }
      if (sortMode === "model-desc") {
        return (
          compareOptionalText(leftFixture.modelNumberRaw, rightFixture.modelNumberRaw) * -1 ||
          tagCompare ||
          left.index - right.index
        );
      }

      return left.index - right.index;
    })
    .map(({ fixture }) => fixture);
}

function compareOptionalText(a: string | null | undefined, b: string | null | undefined): number {
  const left = a?.trim() ?? "";
  const right = b?.trim() ?? "";
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return FIXTURE_SORT_COLLATOR.compare(left, right);
}

function mergeSpecFindResults(
  existing: SpecFindResult[],
  incoming: SpecFindResult[]
): SpecFindResult[] {
  const byId = new Map(existing.map((result) => [result.fixtureId, result]));
  for (const result of incoming) {
    byId.set(result.fixtureId, result);
  }
  return [...byId.values()];
}

function isAbortError(error: unknown) {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

const BID_UPLOAD_ACCEPT =
  ".pdf,.csv,.tsv,.txt,.md,.xlsx,.xlsm,.eml,.msg,.zip,application/pdf,text/plain,text/markdown,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12,message/rfc822,application/vnd.ms-outlook,application/zip,application/x-zip-compressed";
const PROJECT_CONTEXT_ACCEPT =
  ".pdf,.csv,.tsv,.txt,.md,.json,.docx,.xlsx,.xlsm,.zip,application/pdf,text/plain,text/csv,text/tab-separated-values,application/json,application/zip,application/x-zip-compressed,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12";

function uploadFileDisplayName(file: File): string {
  const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath?.trim();
  return relativePath || file.name;
}

function uploadFileIdentity(file: File): string {
  return `${uploadFileDisplayName(file)}:${file.size}:${file.lastModified}`;
}

function ProjectContextPanel({
  context,
  loading,
  uploading,
  disabled,
  processing,
  message,
  retryingFileIds,
  onFilesSelected,
  onDeleteFile,
  onRetry,
}: {
  context: ProjectContextResponse | null;
  loading: boolean;
  uploading: boolean;
  disabled: boolean;
  processing: boolean;
  message: string | null;
  retryingFileIds: Set<string>;
  onFilesSelected: (files: File[]) => Promise<void> | void;
  onDeleteFile: (fileId: string) => void;
  onRetry: (fileIds?: string[]) => void;
}) {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const dragDepthRef = React.useRef(0);
  const [isDragActive, setIsDragActive] = React.useState(false);
  const files = context?.files ?? [];
  const isInitialContextLoad = !context;
  const busy = isInitialContextLoad || loading || uploading || disabled || processing;
  const displayFileCount = files.length;
  const retryingAll =
    displayFileCount > 0 && files.every((file) => retryingFileIds.has(file.id));
  const processingAllFiles =
    displayFileCount > 0 && processing && retryingFileIds.size === 0;
  const retryAllBusy = retryingAll || processingAllFiles;
  const disableRetry = isInitialContextLoad || loading || uploading || disabled || processing;

  const submitFiles = React.useCallback(
    (files: File[]) => {
      const normalized = normalizeProjectContextUploadFiles(files);
      if (normalized.length > 0) onFilesSelected(normalized);
    },
    [onFilesSelected]
  );

  return (
    <section
      className={cn(
        "flex shrink-0 flex-col py-2 transition-colors",
        isDragActive && !busy && "rounded-md bg-primary/5 outline outline-1 outline-primary/40"
      )}
      onDragEnter={(event) => {
        event.preventDefault();
        if (busy) return;
        dragDepthRef.current += 1;
        setIsDragActive(true);
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragActive(false);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (busy) return;
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepthRef.current = 0;
        setIsDragActive(false);
        if (busy) return;
        void uploadFilesFromDataTransfer(event.dataTransfer).then(submitFiles);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">Project files</h2>
          {!isInitialContextLoad ? (
            <Badge variant="secondary" className="text-[11px]">
              {displayFileCount} {displayFileCount === 1 ? "file" : "files"}
            </Badge>
          ) : null}
          {context?.contextLineCount ? (
            <Badge variant="outline" className="text-[11px]">
              {context.contextLineCount} AI lines
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {displayFileCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disableRetry || retryAllBusy}
              title="Retry processing for all project files"
              onClick={() => onRetry()}
            >
              {retryAllBusy ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <RefreshCwIcon className="size-3.5" />
              )}
              Retry all
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            title="Upload project files"
            aria-label="Upload project files"
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <UploadIcon />
            )}
            Upload
          </Button>
        </div>
      </div>

      {isInitialContextLoad ? (
        <ProjectContextLoadingState />
      ) : displayFileCount > 0 ? (
        <ProjectFilesTable
          files={files}
          disabled={busy}
          processingAll={processingAllFiles}
          retryingFileIds={retryingFileIds}
          onDeleteFile={onDeleteFile}
          onRetry={onRetry}
        />
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          Drop project PDFs, notes, specs, addenda, folders, or ZIPs here.
        </p>
      )}

      {message ? (
        <p className="mt-2 text-xs text-muted-foreground">{message}</p>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={PROJECT_CONTEXT_ACCEPT}
        className="sr-only"
        disabled={busy}
        onChange={(event) => {
          submitFiles(event.currentTarget.files ? Array.from(event.currentTarget.files) : []);
          event.currentTarget.value = "";
        }}
      />
    </section>
  );
}

function ProjectContextLoadingState() {
  return (
    <div className="mt-2 flex min-h-16 items-center gap-2 rounded-md border bg-muted/10 px-3 py-2 text-xs text-muted-foreground">
      <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
      <span>Loading files...</span>
    </div>
  );
}

function ProjectFilesTable({
  files,
  disabled,
  processingAll,
  retryingFileIds,
  onDeleteFile,
  onRetry,
}: {
  files: ProjectContextFile[];
  disabled: boolean;
  processingAll: boolean;
  retryingFileIds: Set<string>;
  onDeleteFile: (fileId: string) => void;
  onRetry: (fileIds?: string[]) => void;
}) {
  const columns = React.useMemo<ColumnDef<ProjectContextFile>[]>(
    () => [
      {
        id: "status",
        header: () => <span className="sr-only">Status</span>,
        cell: ({ row }) => {
          const file = row.original;
          return file.warnings.length > 0 ? (
            <TriangleAlertIcon
              className="size-3.5 text-amber-600"
              aria-label="Warnings"
            />
          ) : (
            <CheckCircle2Icon
              className="size-3.5 text-emerald-600"
              aria-label="Readable"
            />
          );
        },
        enableSorting: false,
      },
      {
        accessorKey: "filename",
        header: "File",
        cell: ({ row }) => {
          const file = row.original;
          return (
            <div className="min-w-0">
              <p className="truncate font-medium text-foreground">{file.filename}</p>
              {file.warnings.length > 0 ? (
                <p className="mt-1 break-words text-[11px] leading-4 text-amber-700 dark:text-amber-300">
                  {file.warnings.join(" ")}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "size",
        header: "Size",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {formatFileSize(row.original.size)}
          </span>
        ),
      },
      {
        id: "context",
        header: "Context",
        cell: ({ row }) => {
          const file = row.original;
          const statusLabel = projectContextStatusLabel(file.extractionStatus);
          return (
            <div className="space-y-0.5 text-xs text-muted-foreground">
              <p>{projectContextLineLabel(file.contextLineCount)}</p>
              {statusLabel ? <p>{statusLabel}</p> : null}
            </div>
          );
        },
      },
      {
        id: "pages",
        header: "Pages",
        cell: ({ row }) => {
          const file = row.original;
          const readablePages =
            typeof file.readablePageCount === "number" &&
            typeof file.pageCount === "number"
              ? `${file.readablePageCount}/${file.pageCount} readable`
              : null;
          return (
            <span className="text-xs text-muted-foreground">
              {readablePages ?? "-"}
            </span>
          );
        },
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const file = row.original;
          return (
            <ProjectContextFileActions
              file={file}
              disabled={disabled}
              retrying={processingAll || retryingFileIds.has(file.id)}
              onDelete={() => onDeleteFile(file.id)}
              onRetry={() => onRetry([file.id])}
            />
          );
        },
        enableSorting: false,
      },
    ],
    [disabled, onDeleteFile, onRetry, processingAll, retryingFileIds]
  );

  const table = useReactTable({
    data: files,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="mt-2 overflow-hidden rounded-md border bg-muted/10">
      <Table>
        <TableHeader className="bg-muted/40">
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead
                  key={header.id}
                  className={projectFilesTableCellClassName(header.column.id)}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={cn(
                "text-xs",
                row.original.warnings.length > 0 &&
                  "bg-amber-50/50 dark:bg-amber-950/20"
              )}
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={projectFilesTableCellClassName(cell.column.id)}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function projectFilesTableCellClassName(columnId: string): string {
  if (columnId === "status") return "w-8 px-2 text-center";
  if (columnId === "filename") return "min-w-[20rem] whitespace-normal";
  if (columnId === "size") return "w-24";
  if (columnId === "context") return "w-52 whitespace-normal";
  if (columnId === "pages") return "w-36";
  if (columnId === "actions") return "w-10 text-right";
  return "";
}

function projectContextLineLabel(lineCount: number): string {
  if (lineCount <= 0) return "No AI context";
  return `${lineCount} AI line${lineCount === 1 ? "" : "s"}`;
}

function ProjectContextFileActions({
  file,
  disabled,
  retrying,
  onDelete,
  onRetry,
}: {
  file: ProjectContextFile;
  disabled: boolean;
  retrying: boolean;
  onDelete: () => void;
  onRetry: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="text-muted-foreground"
            aria-label={`Actions for ${file.filename}`}
            title={`Actions for ${file.filename}`}
            disabled={retrying}
          />
        }
      >
        {retrying ? (
          <Loader2Icon className="size-3 animate-spin" />
        ) : (
          <MoreHorizontalIcon className="size-3" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem
          render={
            <a
              href={projectContextFileUrl(file, true)}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          <EyeIcon />
          View
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => downloadProjectContextFile(file)}>
          <DownloadIcon />
          Download
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled || retrying} onClick={onRetry}>
          {retrying ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
          Retry processing
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={disabled} variant="destructive" onClick={onDelete}>
          <Trash2Icon />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BidFilesPanel({
  files,
  loading,
  disabled,
  retryingBidDocumentIds,
  message,
  onRetryExtract,
}: {
  files: BidFilesResponse | null;
  loading: boolean;
  disabled: boolean;
  retryingBidDocumentIds: Set<string>;
  message: string | null;
  onRetryExtract: (bidDocumentIds: string[]) => void;
}) {
  const groups = files?.groups ?? [];
  const isInitialLoad = !files && loading;
  const totalFiles = files?.totalFiles ?? 0;

  return (
    <section className="flex flex-col py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">Bid files</h2>
          {files ? (
            <Badge variant="secondary" className="text-[11px]">
              {totalFiles} {totalFiles === 1 ? "file" : "files"}
            </Badge>
          ) : null}
        </div>
      </div>

      {isInitialLoad ? (
        <div className="mt-2 flex min-h-12 items-center gap-2 rounded-md border bg-muted/10 px-3 py-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
          <span>Loading bid files...</span>
        </div>
      ) : groups.length > 0 ? (
        <BidFilesTable
          groups={groups}
          disabled={disabled || loading}
          retryingBidDocumentIds={retryingBidDocumentIds}
          onRetryExtract={onRetryExtract}
        />
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          No bid files saved yet. Add bid packages from the Specs tab.
        </p>
      )}

      {message ? <p className="mt-2 text-xs text-muted-foreground">{message}</p> : null}
    </section>
  );
}

type BidFileGroup = BidFilesResponse["groups"][number];
type BidFileRow = BidFileGroup["files"][number];

function BidFilesTable({
  groups,
  disabled,
  retryingBidDocumentIds,
  onRetryExtract,
}: {
  groups: BidFileGroup[];
  disabled: boolean;
  retryingBidDocumentIds: Set<string>;
  onRetryExtract: (bidDocumentIds: string[]) => void;
}) {
  const [expanded, setExpanded] = React.useState<ExpandedState>({});
  const columns = React.useMemo<ColumnDef<BidFileGroup>[]>(
    () => [
      {
        id: "bidder",
        header: "Bidder",
        cell: ({ row }) => {
          const group = row.original;
          return (
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="-ml-1 shrink-0 text-muted-foreground"
                aria-label={
                  row.getIsExpanded()
                    ? `Collapse files for ${group.bidderName}`
                    : `Expand files for ${group.bidderName}`
                }
                disabled={!row.getCanExpand()}
                onClick={row.getToggleExpandedHandler()}
              >
                {row.getIsExpanded() ? (
                  <ChevronDownIcon className="size-3.5" />
                ) : (
                  <ChevronRightIcon className="size-3.5" />
                )}
              </Button>
              <span className="truncate font-medium text-foreground">
                {group.bidderName}
              </span>
            </div>
          );
        },
      },
      {
        id: "package",
        header: "Package",
        cell: ({ row }) => {
          const files = row.original.files;
          const label =
            files.length === 1 ? files[0]?.filename ?? "Bid document" : "Multiple source files";
          return <span className="truncate text-xs text-muted-foreground">{label}</span>;
        },
      },
      {
        id: "context",
        header: "Context",
        cell: ({ row }) => {
          const contextLineCount = row.original.files.reduce(
            (total, file) =>
              total + (typeof file.contextLineCount === "number" ? file.contextLineCount : 0),
            0
          );
          return (
            <span className="text-xs text-muted-foreground">
              {contextLineCount > 0
                ? `${contextLineCount} AI line${contextLineCount === 1 ? "" : "s"}`
                : "Bid document"}
            </span>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const warningCount = row.original.files.reduce(
            (total, file) => total + file.warnings.length,
            0
          );
          return warningCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
              <TriangleAlertIcon className="size-3.5" />
              Warnings
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <CheckCircle2Icon className="size-3.5 text-emerald-600" />
              Saved
            </span>
          );
        },
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const group = row.original;
          const groupBidDocumentIds = uniqueBidDocumentIds(group.bidDocumentIds);
          const retryingGroup = hasRetryingBidDocument(
            groupBidDocumentIds,
            retryingBidDocumentIds
          );
          return (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled || retryingGroup || groupBidDocumentIds.length === 0}
              title={`Retry extraction for ${group.bidderName}`}
              onClick={() => onRetryExtract(groupBidDocumentIds)}
            >
              {retryingGroup ? (
                <Loader2Icon className="size-3 animate-spin" />
              ) : (
                <RefreshCwIcon className="size-3" />
              )}
              Retry
            </Button>
          );
        },
        enableSorting: false,
      },
    ],
    [disabled, onRetryExtract, retryingBidDocumentIds]
  );

  const table = useReactTable({
    data: groups,
    columns,
    state: { expanded },
    onExpandedChange: setExpanded,
    getCoreRowModel: getCoreRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    getRowCanExpand: (row) => row.original.files.length > 0,
  });

  return (
    <div className="mt-2 overflow-hidden rounded-md border bg-muted/10">
      <Table>
        <TableHeader className="bg-muted/40">
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead
                  key={header.id}
                  className={bidGroupsTableCellClassName(header.column.id)}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <React.Fragment key={row.id}>
              <TableRow className="text-xs">
                {row.getVisibleCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={bidGroupsTableCellClassName(cell.column.id)}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
              {row.getIsExpanded() ? (
                <TableRow className="bg-muted/20">
                  <TableCell colSpan={columns.length} className="p-0">
                    <BidFilesExpandedRows
                      files={row.original.files}
                      disabled={disabled}
                      retryingBidDocumentIds={retryingBidDocumentIds}
                      onRetryExtract={onRetryExtract}
                    />
                  </TableCell>
                </TableRow>
              ) : null}
            </React.Fragment>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function bidGroupsTableCellClassName(columnId: string): string {
  if (columnId === "bidder") return "min-w-[18rem] whitespace-normal";
  if (columnId === "package") return "min-w-[14rem] whitespace-normal";
  if (columnId === "context") return "w-40";
  if (columnId === "status") return "w-32";
  if (columnId === "actions") return "w-24 text-right";
  return "";
}

function BidFilesExpandedRows({
  files,
  disabled,
  retryingBidDocumentIds,
  onRetryExtract,
}: {
  files: BidFileRow[];
  disabled: boolean;
  retryingBidDocumentIds: Set<string>;
  onRetryExtract: (bidDocumentIds: string[]) => void;
}) {
  return (
    <div className="px-8 py-1">
      <Table>
        <TableBody>
          {files.map((file) => (
            <TableRow
              key={`${file.documentId}:${file.id}`}
              className={cn(
                "text-xs",
                file.warnings.length > 0 && "bg-amber-50/50 dark:bg-amber-950/20"
              )}
            >
              <TableCell className="w-8 px-2 text-center">
                {file.warnings.length > 0 ? (
                  <TriangleAlertIcon
                    className="size-3.5 text-amber-600"
                    aria-label="Warnings"
                  />
                ) : (
                  <FileTextIcon
                    className="size-3.5 text-muted-foreground"
                    aria-label="Bid file"
                  />
                )}
              </TableCell>
              <TableCell className="min-w-[20rem] whitespace-normal">
                <p className="truncate font-medium text-foreground">{file.filename}</p>
                {file.warnings.length > 0 ? (
                  <p className="mt-1 break-words text-[11px] leading-4 text-amber-700 dark:text-amber-300">
                    {file.warnings.join(" ")}
                  </p>
                ) : null}
              </TableCell>
              <TableCell className="w-64 whitespace-normal">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                  {typeof file.size === "number" ? (
                    <span>{formatFileSize(file.size)}</span>
                  ) : null}
                  {typeof file.contextLineCount === "number" ? (
                    <span>
                      {file.contextLineCount} AI line
                      {file.contextLineCount === 1 ? "" : "s"}
                    </span>
                  ) : (
                    <span>Bid document</span>
                  )}
                </div>
              </TableCell>
              <TableCell className="w-10 text-right">
                <BidFileActions
                  file={file}
                  disabled={disabled}
                  retrying={retryingBidDocumentIds.has(file.documentId)}
                  onRetryExtract={() => onRetryExtract([file.documentId])}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function BidFileActions({
  file,
  disabled,
  retrying,
  onRetryExtract,
}: {
  file: BidFileRow;
  disabled: boolean;
  retrying: boolean;
  onRetryExtract: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="text-muted-foreground"
            aria-label={`Actions for ${file.filename}`}
            title={`Actions for ${file.filename}`}
          />
        }
      >
        {retrying ? (
          <Loader2Icon className="size-3 animate-spin" />
        ) : (
          <MoreHorizontalIcon className="size-3" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem
          render={<a href={file.viewUrl} target="_blank" rel="noopener noreferrer" />}
        >
          <EyeIcon />
          View
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => downloadBidFile(file)}>
          <DownloadIcon />
          Download
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={disabled || retrying} onClick={onRetryExtract}>
          {retrying ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
          Retry extract
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function uniqueBidDocumentIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

function hasRetryingBidDocument(
  ids: string[],
  retryingBidDocumentIds: Set<string>
): boolean {
  return ids.some((id) => retryingBidDocumentIds.has(id));
}

function downloadBidFile(file: BidFilesResponse["groups"][number]["files"][number]): void {
  const anchor = document.createElement("a");
  anchor.href = file.downloadUrl;
  anchor.download = file.filename.split(/[\\/]/).pop() || "bid-file";
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function projectContextFileUrl(file: ProjectContextFile, inline = false): string {
  if (inline && file.viewUrl) return file.viewUrl;
  if (!inline && file.downloadUrl) return file.downloadUrl;
  if (file.viewUrl) return file.viewUrl;
  const base = `/api/fixture-intake/documents/${encodeURIComponent(
    file.documentId
  )}/context/${encodeURIComponent(file.id)}`;
  return inline ? `${base}?inline=1` : base;
}

function intakeDocumentDownloadUrl(documentId: string, inline = false): string {
  const base = `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/download`;
  return inline ? `${base}?inline=1` : base;
}

function downloadProjectContextFile(file: ProjectContextFile): void {
  const anchor = document.createElement("a");
  anchor.href = projectContextFileUrl(file);
  anchor.download = file.filename.split(/[\\/]/).pop() || "project-file";
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function projectContextStatusLabel(status: ProjectContextFile["extractionStatus"]): string | null {
  if (status === "readable") return "Readable context";
  if (status === "partial") return "Partially readable context";
  if (status === "needs_ocr") return "Image-only PDF - OCR needed";
  if (status === "unsupported") return "Saved, but not readable as AI context";
  if (status === "failed") return "Context extraction failed";
  return null;
}

function BidUploadDialog({
  open,
  onOpenChange,
  busy,
  disabled,
  disabledMessage,
  onFilesSelected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  disabled: boolean;
  disabledMessage?: string | null;
  onFilesSelected: (files: File[]) => Promise<void> | void;
}) {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const dragDepthRef = React.useRef(0);
  const [isDragActive, setIsDragActive] = React.useState(false);
  const [isPreparingDrop, setIsPreparingDrop] = React.useState(false);
  const [stagedFiles, setStagedFiles] = React.useState<Array<{ id: string; file: File }>>([]);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const disabledOrBusy = disabled || busy || isPreparingDrop;

  const resetDialogState = React.useCallback(() => {
    dragDepthRef.current = 0;
    setIsDragActive(false);
    setIsPreparingDrop(false);
    setStagedFiles([]);
    setUploadError(null);
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) resetDialogState();
      onOpenChange(nextOpen);
    },
    [onOpenChange, resetDialogState]
  );

  const addStagedFiles = React.useCallback((files: File[]) => {
    const normalized = normalizeBidUploadFiles(files);
    if (normalized.length === 0) {
      if (files.length > 0) setUploadError("Add at least one bid file, folder, or ZIP.");
      return;
    }
    setUploadError(null);
    setStagedFiles((current) => {
      const seen = new Set(current.map((item) => uploadFileIdentity(item.file)));
      const next = [...current];
      for (const file of normalized) {
        const key = uploadFileIdentity(file);
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ id: crypto.randomUUID(), file });
      }
      return next;
    });
  }, []);

  const handleDroppedFiles = React.useCallback(
    async (dataTransfer: DataTransfer) => {
      if (disabledOrBusy) return;
      setIsPreparingDrop(true);
      try {
        addStagedFiles(await bidUploadFilesFromDataTransfer(dataTransfer));
      } finally {
        setIsPreparingDrop(false);
      }
    },
    [addStagedFiles, disabledOrBusy]
  );

  function handleSubmit() {
    if (stagedFiles.length === 0) {
      setUploadError("Add at least one bid file, folder, or ZIP.");
      return;
    }
    const files = stagedFiles.map((item) => item.file);
    resetDialogState();
    onOpenChange(false);
    void onFilesSelected(files);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && handleOpenChange(next)}>
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[calc(100dvh-2rem)] min-w-0 gap-4 overflow-hidden sm:max-w-lg [&>*]:min-w-0"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>Add bid package</DialogTitle>
          <DialogDescription>
            Stage bid PDFs, quote spreadsheets, emails, ZIPs, folders, or mixed bid sets before
            uploading them for leveling.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3 overflow-hidden">
          <div
            role="button"
            tabIndex={disabledOrBusy ? -1 : 0}
            className={cn(
              "flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed bg-muted/20 px-4 py-8 text-center transition-colors",
              !disabledOrBusy && "hover:border-primary/60 hover:bg-primary/5",
              disabledOrBusy && "pointer-events-none bg-muted/40 text-muted-foreground opacity-70",
              isDragActive && !disabledOrBusy && "border-primary bg-primary/10"
            )}
            aria-disabled={disabledOrBusy}
            title={disabled ? disabledMessage ?? undefined : undefined}
            onKeyDown={(event) => {
              if (disabledOrBusy) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onClick={() => {
              if (!disabledOrBusy) fileInputRef.current?.click();
            }}
            onDragEnter={(event) => {
              event.preventDefault();
              if (disabledOrBusy) return;
              dragDepthRef.current += 1;
              setIsDragActive(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setIsDragActive(false);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (disabledOrBusy) return;
              event.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(event) => {
              event.preventDefault();
              const dataTransfer = event.dataTransfer;
              dragDepthRef.current = 0;
              setIsDragActive(false);
              if (disabledOrBusy) return;
              void handleDroppedFiles(dataTransfer);
            }}
          >
            {busy || isPreparingDrop ? (
              <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
            ) : (
              <UploadIcon className="size-5 text-primary" />
            )}
            <p className="text-sm font-medium text-foreground">
              {isPreparingDrop ? "Preparing files..." : "Drop bid package here"}
            </p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Click to choose files, or drop files, folders, or ZIPs here.
            </p>
          </div>

          {stagedFiles.length > 0 ? (
            <div className="flex min-w-0 items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs font-medium text-muted-foreground">
                {stagedFiles.length} staged
              </p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabledOrBusy}
                onClick={() => {
                  setStagedFiles([]);
                  setUploadError(null);
                }}
              >
                Clear
              </Button>
            </div>
          ) : null}

          {stagedFiles.length > 0 ? (
            <ul className="max-h-52 w-full min-w-0 max-w-full space-y-2 overflow-x-hidden overflow-y-auto rounded-md border p-2">
              {stagedFiles.map((item) => (
                <li
                  key={item.id}
                  className="flex w-full min-w-0 max-w-full items-center gap-2 rounded-md bg-muted/30 px-2 py-1.5 text-sm"
                >
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <p
                      className="block max-w-full truncate font-medium"
                      title={uploadFileDisplayName(item.file)}
                    >
                      {uploadFileDisplayName(item.file)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatFileSize(item.file.size)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                    disabled={disabledOrBusy}
                    onClick={() =>
                      setStagedFiles((current) =>
                        current.filter((candidate) => candidate.id !== item.id)
                      )
                    }
                    aria-label={`Remove ${uploadFileDisplayName(item.file)}`}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-md border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              No bid files staged yet.
            </p>
          )}

          {uploadError ? (
            <ErrorState
              variant="inline"
              title="Nothing to upload"
              description={uploadError}
              actions={[]}
            />
          ) : null}
        </div>

        <input
          ref={fileInputRef}
          id="fixture-intake-specs-bid-upload"
          type="file"
          multiple
          accept={BID_UPLOAD_ACCEPT}
          className="sr-only"
          disabled={disabledOrBusy}
          onChange={(event) => {
            addStagedFiles(event.currentTarget.files ? Array.from(event.currentTarget.files) : []);
            event.currentTarget.value = "";
          }}
        />
        <DialogFooter className="mx-0 mb-0 min-w-0 rounded-none border-t bg-transparent p-0 pt-3">
          <Button variant="outline" disabled={busy} onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={disabledOrBusy || stagedFiles.length === 0} onClick={handleSubmit}>
            {busy ? "Uploading..." : `Upload${stagedFiles.length ? ` (${stagedFiles.length})` : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type WebkitFileSystemEntry = {
  isDirectory: boolean;
  isFile: boolean;
  name: string;
  createReader?: () => WebkitFileSystemDirectoryReader;
  file?: (
    successCallback: (file: File) => void,
    errorCallback?: (error: DOMException) => void
  ) => void;
};

type WebkitFileSystemDirectoryReader = {
  readEntries: (
    successCallback: (entries: WebkitFileSystemEntry[]) => void,
    errorCallback?: (error: DOMException) => void
  ) => void;
};

type WebkitDataTransferItem = DataTransferItem & {
  webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
};

async function bidUploadFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  return normalizeBidUploadFiles(await uploadFilesFromDataTransfer(dataTransfer));
}

async function uploadFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const entries = Array.from(dataTransfer.items)
    .map(
      (item) =>
        ((item as WebkitDataTransferItem).webkitGetAsEntry?.() ??
          null) as WebkitFileSystemEntry | null
    )
    .filter((entry): entry is WebkitFileSystemEntry => Boolean(entry));

  if (entries.length === 0) return Array.from(dataTransfer.files);

  const nested = await Promise.all(entries.map((entry) => filesFromWebkitEntry(entry)));
  return nested.flat();
}

async function filesFromWebkitEntry(
  entry: WebkitFileSystemEntry,
  pathPrefix = ""
): Promise<File[]> {
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!(
        (file) => resolve([fileWithUploadPath(file, `${pathPrefix}${file.name}`)]),
        () => resolve([])
      );
    });
  }

  if (!entry.isDirectory || !entry.createReader) return [];

  const directoryPrefix = `${pathPrefix}${entry.name}/`;
  const entries = await readAllWebkitDirectoryEntries(entry.createReader());
  const nested = await Promise.all(
    entries.map((child) => filesFromWebkitEntry(child, directoryPrefix))
  );
  return nested.flat();
}

async function readAllWebkitDirectoryEntries(
  reader: WebkitFileSystemDirectoryReader
): Promise<WebkitFileSystemEntry[]> {
  const entries: WebkitFileSystemEntry[] = [];

  for (;;) {
    const batch = await new Promise<WebkitFileSystemEntry[]>((resolve) => {
      reader.readEntries(resolve, () => resolve([]));
    });
    if (batch.length === 0) return entries;
    entries.push(...batch);
  }
}

function normalizeBidUploadFiles(files: File[]): File[] {
  const seen = new Set<string>();
  const normalized: File[] = [];

  for (const file of files) {
    if (file.size === 0) continue;
    const uploadFile = fileWithUploadPath(file, uploadPathForFile(file));
    const key = `${uploadFile.name}\0${uploadFile.size}\0${uploadFile.type}\0${uploadFile.lastModified}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(uploadFile);
  }

  return normalized;
}

function normalizeProjectContextUploadFiles(files: File[]): File[] {
  const seen = new Set<string>();
  const normalized: File[] = [];

  for (const file of files) {
    if (file.size === 0) continue;
    const uploadFile = fileWithUploadPath(file, uploadPathForFile(file));
    if (!isSupportedProjectContextUploadFile(uploadFile)) continue;
    const key = `${uploadFile.name}\0${uploadFile.size}\0${uploadFile.type}\0${uploadFile.lastModified}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(uploadFile);
  }

  return normalized;
}

function isSupportedProjectContextUploadFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith(".pdf") ||
    name.endsWith(".csv") ||
    name.endsWith(".tsv") ||
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    name.endsWith(".json") ||
    name.endsWith(".docx") ||
    name.endsWith(".xlsx") ||
    name.endsWith(".xlsm") ||
    name.endsWith(".zip") ||
    type.startsWith("text/") ||
    type.includes("json") ||
    type.includes("pdf") ||
    type.includes("zip") ||
    type.includes("spreadsheet") ||
    type.includes("wordprocessingml")
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uploadPathForFile(file: File): string {
  const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return relativePath?.trim() || file.name;
}

function fileWithUploadPath(file: File, path: string): File {
  const normalizedPath = normalizeBidUploadPath(path);
  if (!normalizedPath || normalizedPath === file.name) return file;
  return new File([file], normalizedPath, { type: file.type, lastModified: file.lastModified });
}

function normalizeBidUploadPath(path: string): string | null {
  const parts = path
    .replace(/\\/g, "/")
    .replace(/^[a-z]:/i, "")
    .replace(/^\/+/, "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) return null;
  if (parts.some((part) => part === "." || part === ".." || part.includes("\0"))) return null;
  return parts.join("/");
}

type BidLevelingEntry = {
  bid: BidDocumentComparison;
  comparison: BidFixtureComparison;
};

type BidLevelingRow = {
  fixture: FixtureSeed;
  entriesByBidDocumentId: Map<string, BidLevelingEntry[]>;
};

function bidDocumentContactSummary(bid: BidDocumentComparison): string | null {
  const contacts = bid.fixtures.flatMap((fixtureComparison) => fixtureComparison.bidFixture.contacts);
  if (contacts.length === 0) return null;

  const name = firstBidContactValue(contacts, ["name", "contact", "contactName"]);
  const email = firstBidContactValue(contacts, ["email", "emailAddress", "e mail"]);
  const phone = firstBidContactValue(contacts, [
    "phone",
    "telephone",
    "tel",
    "tel no",
    "tel no.",
    "phoneNumber",
  ]);
  const parts = [name, email, phone].filter((value): value is string => Boolean(value));
  return parts.length > 0 ? parts.join(" | ") : null;
}

function firstBidContactValue(
  contacts: Array<Record<string, string>>,
  keys: string[]
): string | null {
  for (const contact of contacts) {
    for (const key of keys) {
      const value = contactValue(contact, key);
      if (value) return value;
    }
  }
  return null;
}

function contactValue(contact: Record<string, string>, key: string): string | null {
  for (const [field, value] of Object.entries(contact)) {
    if (!sameFixtureAttributeKey(field, key)) continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function sameFixtureAttributeKey(a: string, b: string): boolean {
  return a.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") ===
    b.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function buildBidLevelingRows(comparison: BidComparisonResponse): BidLevelingRow[] {
  return comparison.specFixtures.map((fixture) => {
    const entriesByBidDocumentId = new Map<string, BidLevelingEntry[]>();

    for (const bid of comparison.bids) {
      const bidEntries = bid.fixtures
        .filter((fixtureComparison) => fixtureComparison.linkedSpecFixtureId === fixture.fixtureId)
        .map((fixtureComparison) => bidLevelingEntry(bid, fixtureComparison));
      entriesByBidDocumentId.set(bid.document.id, bidEntries);
    }

    return {
      fixture,
      entriesByBidDocumentId,
    };
  });
}

function bidLevelingEntry(
  bid: BidDocumentComparison,
  comparison: BidFixtureComparison
): BidLevelingEntry {
  return {
    bid,
    comparison,
  };
}

function bidDocumentDisplayName(bid: BidDocumentComparison): string {
  return bid.vendorName?.trim() || "Bid package";
}

function bidFixtureWithTableMetadata(
  bid: BidDocumentComparison,
  comparison: BidFixtureComparison
): FixtureSeed {
  const fixture = comparison.bidFixture;
  const bidderCompany = bid.vendorName?.trim() || null;
  const bidderContact = bidDocumentContactSummary(bid);
  const bidTimestamp = bid.uploadedAt?.trim() || null;
  const technicalAttributes = { ...(fixture.technicalAttributes ?? {}) };
  let changed = false;
  let displayFixtureChanged = false;

  const setDefault = (key: string, value: string | null) => {
    if (!value) return;
    const current = technicalAttributes[key];
    if (typeof current === "string" && current.trim()) return;
    technicalAttributes[key] = value;
    changed = true;
  };

  setDefault("bidderCompany", bidderCompany);
  setDefault("bidderContact", bidderContact);
  setDefault("bidTimestamp", bidTimestamp);
  setDefault(BID_FIXTURE_TABLE_ROW_KIND_KEY, BID_FIXTURE_TABLE_ROW_KIND_BID);
  setDefault("bidUnitPrice", formatBidMoneyValue(comparison.commercial.unitPrice));
  setDefault("bidExtendedPrice", formatBidMoneyValue(comparison.commercial.extendedPrice));
  setDefault("bidLeadTime", comparison.commercial.leadTime?.trim() || null);
  setDefault("bidAlternate", comparison.commercial.alternate?.trim() || null);
  setDefault("bidNotes", comparison.commercial.notes?.trim() || null);
  const bidTotal = bidComparisonAmount(comparison);
  setDefault(
    "bidTotal",
    bidTotal == null ? null : formatBidMoneyAmount(bidTotal, bidComparisonCurrency(comparison))
  );

  const fixturePatch: Partial<FixtureSeed> = {};
  if (!fixture.manufacturerRaw?.trim() && !fixture.manufacturerNormalized?.trim() && bidderCompany) {
    fixturePatch.manufacturerRaw = bidderCompany;
    fixturePatch.manufacturerNormalized = bidderCompany;
    displayFixtureChanged = true;
  }

  const inferredBidModel = inferBidTableModelNumber(fixture);
  if (!fixture.modelNumberRaw?.trim() && !fixture.modelNumberCleanGuess?.trim() && inferredBidModel) {
    fixturePatch.modelNumberRaw = inferredBidModel;
    fixturePatch.modelNumberCleanGuess = inferredBidModel;
    displayFixtureChanged = true;
  }

  return changed || displayFixtureChanged
    ? { ...fixture, ...fixturePatch, technicalAttributes }
    : fixture;
}

function inferBidTableModelNumber(fixture: FixtureSeed): string | null {
  const tag = fixture.tag?.trim();
  const values = [
    fixture.description,
    ...fixture.sourceEvidence
      .filter((item) => isBidModelInferenceEvidenceField(item.fieldName))
      .flatMap((item) => [item.value, item.rawText]),
  ];

  for (const value of values) {
    const model = inferLeadingBidModelNumber(value, tag);
    if (model) return model;
  }

  return null;
}

function isBidModelInferenceEvidenceField(fieldName: string): boolean {
  return /^(?:description|scheduleDescription|model|modelNumberRaw|catalogNumber|productCode)$/i.test(
    fieldName.trim()
  );
}

function inferLeadingBidModelNumber(value: string | null | undefined, tag: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const escapedTag = tag ? escapeRegExp(tag.trim()) : "[A-Z]{1,4}\\s*[-.]?\\s*\\d+[A-Z]?";
  const match = trimmed.match(
    new RegExp(
      `^(?:${escapedTag}\\s+)?([A-Z0-9][A-Z0-9./_-]*(?:\\s*-\\s*[A-Z0-9][A-Z0-9./_-]*){0,6})\\b`,
      "i"
    )
  );
  const candidate = match?.[1]?.replace(/\s*-\s*/g, "-").trim() ?? "";
  if (!candidate || candidate.length < 5) return null;
  if (!/[0-9]/.test(candidate)) return null;
  if (!/[A-Za-z]/.test(candidate) && !/[-./_]/.test(candidate)) return null;
  if (/^\d{4}[-/]\d{2}[-/]\d{2}(?:t|\b)/i.test(candidate)) return null;
  if (/^\d+(?:[.,]\d{2})?$/.test(candidate)) return null;
  if (/^(?:quote|total|price|amount|description|fixture|type)$/i.test(candidate)) return null;
  return candidate;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceBidFixtureInComparison(
  current: BidComparisonResponse | null,
  target: BidFixtureComparison,
  updatedFixture: FixtureSeed
): BidComparisonResponse | null {
  if (!current) return current;

  return {
    ...current,
    bids: current.bids.map((bid) => ({
      ...bid,
      fixtures: bid.fixtures.map((comparison) =>
        comparison.bidDocumentId === target.bidDocumentId &&
        comparison.bidFixtureId === target.bidFixtureId
          ? { ...comparison, bidFixture: updatedFixture }
          : comparison
      ),
    })),
  };
}

function bidFixtureActionKey(comparison: BidFixtureComparison): string {
  return `${comparison.bidDocumentId}:${comparison.bidFixtureId}`;
}

function bidLevelingEntryStableKey(entry: BidLevelingEntry): string {
  return [
    bidFixtureActionKey(entry.comparison),
    entry.comparison.linkedSpecFixtureId ?? "unlinked",
  ].join(":");
}

function bidLevelingEntrySelectionKey(entry: BidLevelingEntry, index: number): string {
  void index;
  return `${entry.bid.document.id}:${bidLevelingEntryStableKey(entry)}`;
}

function bidLevelingEntryMatchesPayload(
  entry: BidLevelingEntry,
  payload: BidFixtureDragPayload
): boolean {
  return (
    entry.comparison.bidDocumentId === payload.bidDocumentId &&
    entry.comparison.bidFixtureId === payload.bidFixtureId
  );
}

function bidFixtureDragPayloadFromEvent(
  event: React.DragEvent
): BidFixtureDragPayload | null {
  const raw = event.dataTransfer.getData(BID_FIXTURE_DRAG_MIME);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<BidFixtureDragPayload>;
    if (
      parsed.type !== "bid-fixture" ||
      typeof parsed.documentId !== "string" ||
      typeof parsed.bidDocumentId !== "string" ||
      typeof parsed.bidFixtureId !== "string"
    ) {
      return null;
    }

    return {
      type: "bid-fixture",
      documentId: parsed.documentId,
      bidDocumentId: parsed.bidDocumentId,
      bidFixtureId: parsed.bidFixtureId,
      sourceSpecFixtureId:
        typeof parsed.sourceSpecFixtureId === "string" ? parsed.sourceSpecFixtureId : null,
    };
  } catch {
    return null;
  }
}

function eventHasBidFixtureDragPayload(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes(BID_FIXTURE_DRAG_MIME);
}

function bidRankForIndex(index: number): number {
  return (index + 1) * 1000;
}

function sortedBidLevelingEntries(row: BidLevelingRow): BidLevelingEntry[] {
  return [...row.entriesByBidDocumentId.values()]
    .flat()
    .sort((left, right) => {
      const leftRank = left.comparison.bidRank;
      const rightRank = right.comparison.bidRank;
      if (leftRank != null || rightRank != null) {
        if (leftRank == null) return 1;
        if (rightRank == null) return -1;
        if (leftRank !== rightRank) return leftRank - rightRank;
      }
      const bidder = bidDocumentDisplayName(left.bid).localeCompare(
        bidDocumentDisplayName(right.bid)
      );
      if (bidder !== 0) return bidder;
      return (left.comparison.bidFixture.tag ?? left.comparison.bidFixtureId).localeCompare(
        right.comparison.bidFixture.tag ?? right.comparison.bidFixtureId
      );
    });
}

function projectContextOcrRetryMessage(payload: ProjectContextLiteOcrResponse): string {
  if (payload.warnings.length > 0 && payload.filesProcessed === 0) {
    return payload.warnings.join(" ");
  }
  const fileLabel =
    payload.filesProcessed === 1 ? "1 project file" : `${payload.filesProcessed} project files`;
  const pageLabel =
    payload.pagesProcessed === 1 ? "1 page" : `${payload.pagesProcessed} pages`;
  const warningText = payload.warnings.length > 0 ? ` ${payload.warnings.join(" ")}` : "";
  if (payload.textLineCount <= 0) {
    if (payload.pagesProcessed <= 0) {
      return `Retry processing finished for ${fileLabel}; no OCR pages were available.${warningText}`;
    }
    return `Retry processing finished for ${fileLabel}; OCR checked ${pageLabel}, but no fixture-relevant AI context was recovered.${warningText}`;
  }
  const lineLabel =
    payload.textLineCount === 1 ? "1 AI context line" : `${payload.textLineCount} AI context lines`;
  return `Retry processing finished for ${fileLabel}; processed ${pageLabel} and recovered ${lineLabel}.${warningText}`;
}

function bidRefreshMessage(runCount: number): string {
  const documentLabel = runCount === 1 ? "1 bid document" : `${runCount} bid documents`;
  return `Retry refresh finished for ${documentLabel}; extracted rows, refreshed OEM data, and rebuilt comparison.`;
}

function bidComparisonAmount(comparison: BidFixtureComparison): number | null {
  const extended = parseBidMoney(comparison.commercial.extendedPrice);
  if (extended != null) return extended;

  const unit = parseBidMoney(comparison.commercial.unitPrice);
  if (unit == null) return null;
  return comparison.commercial.quantity ? unit * comparison.commercial.quantity : unit;
}

function bidComparisonCurrency(comparison: BidFixtureComparison): BidMoneyCurrency | null {
  return firstBidMoneyCurrency(
    comparison.commercial.extendedPrice,
    comparison.commercial.unitPrice,
    comparison.bidFixture.technicalAttributes?.bidTotal?.toString(),
    comparison.bidFixture.technicalAttributes?.bidExtendedPrice?.toString(),
    comparison.bidFixture.technicalAttributes?.bidUnitPrice?.toString()
  );
}

function specFindFailureSummary(results: SpecFindResult[]): string | null {
  const failed = results.filter(
    (result) => result.failureReason || result.status === "not_found"
  );
  if (failed.length === 0) return null;

  const items = failed.slice(0, 4).map((result) => {
    const tag = result.tag?.trim() || result.fixtureId;
    const reason = result.failureReason ?? "No matching OEM spec sheet was found.";
    return `${tag}: ${reason}`;
  });
  const extra = failed.length > items.length ? `; +${failed.length - items.length} more` : "";
  return `Spec find finished for the other rows. Issues: ${items.join("; ")}${extra}`;
}

async function readErrorMessage(response: Response): Promise<string> {
  const body = await readResponseBody(response);
  return responseBodyMessage(response, body);
}

async function consumeAgentStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (event: {
    step: string;
    completedPhases: string[];
    leanSpecSearch: FixtureScheduleLeanSpecSearchProgress;
    result?: SpecFindResult;
    resolved?: ResolvedFixture;
    configuratorMirror?: ConfiguratorMirror;
  }) => void
): Promise<{
  results: unknown[];
  search: unknown;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  configuratorMirrors: ConfiguratorMirror[];
  finalProgress: FixtureScheduleLeanSpecSearchProgress;
}> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalProgress: FixtureScheduleLeanSpecSearchProgress = {
    tags: [],
    total: 0,
    fixturePhases: {},
    fixtureDetails: {},
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as {
        type: string;
        message?: string;
        step?: string;
        completedPhases?: string[];
        leanSpecSearch?: FixtureScheduleLeanSpecSearchProgress;
        results?: unknown[];
        search?: unknown;
        result?: SpecFindResult;
        resolved?: ResolvedFixture;
        configuratorMirror?: ConfiguratorMirror;
        specFindResults?: SpecFindResult[];
        modelConfigureResults?: ResolvedFixture[];
        configuratorMirrors?: ConfiguratorMirror[];
      };

      if (event.type === "error") {
        throw new Error(event.message ?? "Agent run failed.");
      }

      if (
        event.type === "progress" &&
        event.step &&
        event.leanSpecSearch &&
        event.completedPhases
      ) {
        finalProgress = event.leanSpecSearch;
        onProgress({
          step: event.step,
          completedPhases: event.completedPhases,
          leanSpecSearch: event.leanSpecSearch,
          ...(event.result ? { result: event.result } : {}),
          ...(event.resolved ? { resolved: event.resolved } : {}),
          ...(event.configuratorMirror
            ? { configuratorMirror: event.configuratorMirror }
            : {}),
        });
      }

      if (event.type === "complete" && event.results && event.search) {
        const modelConfigureResults =
          event.modelConfigureResults ??
          (event.results.filter(isResolvedFixtureLike) as ResolvedFixture[]);
        return {
          results: event.results,
          search: event.search,
          specFindResults: event.specFindResults ?? [],
          modelConfigureResults,
          configuratorMirrors: event.configuratorMirrors ?? [],
          finalProgress,
        };
      }
    }
  }

  throw new Error("Agent run ended before completion.");
}

function isResolvedFixtureLike(value: unknown): value is ResolvedFixture {
  return Boolean(
    value &&
      typeof value === "object" &&
      "fixtureId" in value &&
      "finalModelNumber" in value
  );
}

async function extractDocumentNow(documentId: string): Promise<ExtractionResult> {
  const extractResponse = await fetch(
    `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/extract`,
    { method: "POST" }
  );
  return readJson<ExtractionResult>(extractResponse);
}

async function loadExtractedDocumentAfterRun(
  documentId: string,
  runId: string
): Promise<ExtractionResult> {
  await waitForIntakeRun(runId);
  return loadIntakeDocumentDetail(documentId);
}

async function waitForIntakeRun(runId: string): Promise<IntakeRunStatusResponse> {
  const maxAttempts = 240;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const response = await fetch(`/api/fixture-intake/runs/${encodeURIComponent(runId)}`, {
      cache: "no-store",
    });
    const run = await readJson<IntakeRunStatusResponse>(response);
    if (run.status === "succeeded") return run;
    if (run.status === "failed") {
      throw new Error(run.errorMessage || "Intake run failed.");
    }
    await sleep(1000);
  }
  throw new Error("Intake run is still processing. Refresh the project in a moment.");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await readResponseBody(response);
  if (!response.ok) {
    throw new Error(responseBodyMessage(response, body));
  }
  if (body.value == null) {
    throw new Error("Response did not include JSON.");
  }
  return body.value as T;
}

async function readResponseBody(
  response: Response
): Promise<{ value: unknown; text: string }> {
  const text = await response.text().catch(() => "");
  const trimmed = text.trim();
  if (!trimmed) return { value: null, text: "" };
  try {
    return { value: JSON.parse(trimmed) as unknown, text: trimmed };
  } catch {
    return { value: null, text: trimmed };
  }
}

function responseBodyMessage(
  response: Response,
  body: { value: unknown; text: string }
): string {
  if (body.value && typeof body.value === "object") {
    const record = body.value as Record<string, unknown>;
    const explicitMessage = record.error ?? record.detail ?? record.message;
    if (explicitMessage != null && String(explicitMessage).trim()) {
      return String(explicitMessage);
    }
  }

  const statusLabel = `${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
  if (!body.text) {
    return `Request failed (${statusLabel}).`;
  }
  if (/^<!doctype html/i.test(body.text) || /^<html[\s>]/i.test(body.text)) {
    return `Request failed (${statusLabel}).`;
  }
  return body.text.replace(/\s+/g, " ").slice(0, 500);
}
