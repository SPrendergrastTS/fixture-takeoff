"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  DatabaseZapIcon,
  FileSearchIcon,
  Loader2Icon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  RefreshCwIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GlobalErrorDevReference } from "@/components/dev/global-error-dev-preview";
import { ErrorState, type ErrorStateAction } from "@/components/ui/error-state";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FixtureExtractionThinkingSteps } from "@/components/drawings/fixture-extraction-thinking-steps";
import { ZoomPanImageViewport } from "@/components/drawings/zoom-pan-image-viewport";
import { OemOrderCodeBuilder } from "@/components/fixture-intake/oem-order-code-builder";
import {
  CanonicalScheduleFields,
  RawExtractedFieldsCollapsible,
} from "@/components/fixture-intake/canonical-schedule-fields";
import { buildCanonicalScheduleFields } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { EvidenceHighlight, ExtractionResult, FixtureSeed, IntakeDocument, SearchTask } from "@/lib/fixture-intake/types";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import {
  consumePendingIntakeUpload,
  notifyIntakeDocumentsChanged,
  notifyIntakeAgentStarted,
  notifyIntakeAgentStopped,
  openIntakeUploadDialog,
  subscribeIntakeUploadSubmit,
  type IntakeUploadPayload,
} from "@/lib/fixture-intake/events";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";
import {
  buildOrderCodeFromSelections,
  initialOrderCodeSelections,
  orderCodeBuilderSegments,
  resolveSpecSheetDisplayUrl,
} from "@/lib/services/spec-searcher/order-code-builder";
import { mapFixtureSeedToSpecSearchInput } from "@/lib/services/fixture-intake/spec-search-input.mapper";
import { intakeScheduleEvidenceLines } from "@/lib/services/spec-searcher/fixture-intake-context";
import {
  formatSearchAttemptSource,
  searchAttemptResultUrls,
  summarizeSpecSearchTrace,
} from "@/lib/services/spec-searcher/spec-search-trace";
import {
  buildLeanExtractionThinkingSteps,
  type FixtureScheduleLeanSpecSearchProgress,
} from "@/schemas/fixtureSchedule";

type UploadRun = {
  id: string;
  fileName: string;
  document: IntakeDocument | null;
  fixtures: FixtureSeed[];
  state: "queued" | "uploading" | "extracting" | "complete" | "failed";
  error: string | null;
};

const statusLabels: Record<string, string> = {
  ready_for_search: "Ready",
  approved_for_search: "Approved",
  missing_required_data: "Missing data",
  conflicting_data: "Conflict",
  low_confidence_extraction: "Low confidence",
  needs_review: "Review",
};

type AgentRunContext = {
  step: string;
  status: "queued" | "running" | "succeeded" | "failed";
  completedPhases: string[];
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress | null;
  runComplete: boolean;
  mode: "extract" | "search";
};

export function FixtureIntakeWorkbench() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [runs, setRuns] = React.useState<UploadRun[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = React.useState(true);
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);
  const [selectedFixtureId, setSelectedFixtureId] = React.useState<string | null>(null);
  const [isCreatingTasks, setIsCreatingTasks] = React.useState(false);
  const [rerunningFixtureId, setRerunningFixtureId] = React.useState<string | null>(null);
  const [taskMessage, setTaskMessage] = React.useState<string | null>(null);
  const [searchResults, setSearchResults] = React.useState<ResolvedFixture[]>([]);
  const [orderCodeSelections, setOrderCodeSelections] = React.useState<
    Record<string, Record<string, string>>
  >({});
  const [agentRun, setAgentRun] = React.useState<AgentRunContext | null>(null);

  const targetDocumentId = searchParams.get("documentId");
  const isDetailOpen = searchParams.get("details") !== "closed";
  const showGlobalErrorDev = searchParams.get("devGlobalError") === "1";
  const selectedRunKey = targetDocumentId ?? selectedRunId;
  const selectedRun = runs.find((run) => run.id === selectedRunKey) ?? runs[0] ?? null;
  const fixtures = selectedRun?.fixtures ?? [];
  const hasUploads = runs.length > 0;
  const completedWithoutFixtures = selectedRun?.state === "complete" && fixtures.length === 0;
  const selectedFixture =
    fixtures.find((fixture) => fixture.fixtureId === selectedFixtureId) ?? fixtures[0] ?? null;
  const searchableFixtures = fixtures.filter(isFixtureSearchable);

  React.useEffect(() => {
    for (const result of searchResults) {
      setOrderCodeSelections((current) => {
        if (current[result.fixtureId]) return current;
        return {
          ...current,
          [result.fixtureId]: initialOrderCodeSelections(result),
        };
      });
    }
  }, [searchResults]);

  function handleOrderCodeSelectionChange(
    fixtureId: string,
    segment: string,
    value: string | null
  ) {
    setOrderCodeSelections((current) => {
      const nextFixtureSelections = { ...(current[fixtureId] ?? {}) };
      if (value) nextFixtureSelections[segment] = value;
      else delete nextFixtureSelections[segment];
      return { ...current, [fixtureId]: nextFixtureSelections };
    });
  }

  const activePipelineRun =
    runs.find((run) => run.state === "uploading" || run.state === "extracting") ?? null;

  const thinkingSteps = React.useMemo(() => {
    if (agentRun) {
      return buildLeanExtractionThinkingSteps(
        agentRun.step,
        agentRun.status,
        agentRun.completedPhases,
        agentRun.leanSpecSearch
      );
    }
    if (activePipelineRun?.state === "uploading") {
      return buildLeanExtractionThinkingSteps("intake:classify", "running", [], null);
    }
    if (activePipelineRun?.state === "extracting") {
      return buildLeanExtractionThinkingSteps("intake:extract", "running", [], null);
    }
    if (isCreatingTasks) {
      return buildLeanExtractionThinkingSteps("spec-search:plan", "running", ["intake"], null);
    }
    return [];
  }, [agentRun, activePipelineRun?.state, isCreatingTasks]);

  const isPipelineRunning =
    agentRun?.status === "running" ||
    isCreatingTasks ||
    Boolean(activePipelineRun);

  const showThinkingInsteadOfGrid =
    activePipelineRun?.state === "uploading" ||
    activePipelineRun?.state === "extracting" ||
    isCreatingTasks;
  const displayThinkingSteps =
    thinkingSteps.length > 0
      ? thinkingSteps
      : isPipelineRunning
        ? buildLeanExtractionThinkingSteps("intake:extract", "running", [], null)
        : [];

  const showCompletedAgentSummary = Boolean(
    agentRun?.runComplete && displayThinkingSteps.length > 0 && !isPipelineRunning
  );

  React.useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setIsLoadingHistory(true);
      try {
        const response = await fetch("/api/fixture-intake/documents", { cache: "no-store" });
        const history = await readJson<ExtractionResult[]>(response);
        if (cancelled) return;
        const hydratedRuns = history.map((item) => ({
          id: item.document.id,
          fileName: item.document.filename,
          document: item.document,
          fixtures: item.fixtures,
          state: item.document.status === "extracted" ? "complete" : "queued",
          error: null,
        })) satisfies UploadRun[];
        setRuns(hydratedRuns);
        const urlDocumentId = new URLSearchParams(window.location.search).get("documentId");
        const initialRun =
          hydratedRuns.find((run) => run.id === urlDocumentId) ?? hydratedRuns[0] ?? null;
        setSelectedRunId(initialRun?.id ?? null);
        setSelectedFixtureId(initialRun?.fixtures[0]?.fixtureId ?? null);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Could not load intake history.";
          setTaskMessage(message);
        }
      } finally {
        if (!cancelled) setIsLoadingHistory(false);
      }
    }

    void loadHistory();

    return () => {
      cancelled = true;
    };
  }, []);

  async function processUpload({ files, projectName }: IntakeUploadPayload) {
    if (files.length === 0) return;

    for (const file of files) {
      const localId = crypto.randomUUID();
      router.replace(pathname, { scroll: false });
      setSearchResults([]);
      setTaskMessage(null);
      setRuns((current) => [
        ...current,
        { id: localId, fileName: file.name, document: null, fixtures: [], state: "uploading", error: null },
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

      let activeDocumentId: string | null = null;

      try {
        const formData = new FormData();
        formData.append("file", file);
        if (projectName) formData.append("projectName", projectName);
        const uploadResponse = await fetch("/api/fixture-intake/documents/upload", {
          method: "POST",
          body: formData,
        });
        const document = await readJson<IntakeDocument>(uploadResponse);
        activeDocumentId = document.id;
        notifyIntakeDocumentsChanged();
        notifyIntakeAgentStarted(document.id);
        setSelectedRunId(localId);
        setRuns((current) =>
          current.map((run) =>
            run.id === localId ? { ...run, document, state: "extracting" } : run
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

        const extractResponse = await fetch(
          `/api/fixture-intake/documents/${encodeURIComponent(document.id)}/extract`,
          { method: "POST" }
        );
        setAgentRun({
          mode: "extract",
          step: "intake:validate",
          status: "running",
          completedPhases: [],
          leanSpecSearch: null,
          runComplete: false,
        });
        const extracted = await readJson<ExtractionResult>(extractResponse);
        setRuns((current) =>
          current.map((run) =>
            run.id === localId
              ? {
                  ...run,
                  id: extracted.document.id,
                  document: extracted.document,
                  fixtures: extracted.fixtures,
                  state: "complete",
                }
              : run
          )
        );
        setSelectedRunId(extracted.document.id);
        setSelectedFixtureId((current) => current ?? extracted.fixtures[0]?.fixtureId ?? null);
        notifyIntakeDocumentsChanged();
        router.replace(
          `/intake?documentId=${encodeURIComponent(extracted.document.id)}`,
          { scroll: false }
        );
        setAgentRun({
          mode: "extract",
          step: "done:ready",
          status: "succeeded",
          completedPhases: ["intake"],
          leanSpecSearch: null,
          runComplete: true,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        setRuns((current) =>
          current.map((run) =>
            run.id === localId ? { ...run, state: "failed", error: message } : run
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
    }
  }

  const processUploadRef = React.useRef(processUpload);
  processUploadRef.current = processUpload;

  React.useEffect(() => {
    function processPendingUpload() {
      const pending = consumePendingIntakeUpload();
      if (pending) void processUploadRef.current(pending);
    }

    processPendingUpload();
    return subscribeIntakeUploadSubmit(processPendingUpload);
  }, []);

  async function extractExistingDocument(documentId: string) {
    setTaskMessage(null);
    notifyIntakeAgentStarted(documentId);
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
          ? { ...run, state: "extracting", error: null }
          : run
      )
    );

    try {
      const extractResponse = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/extract`,
        { method: "POST" }
      );
      const extracted = await readJson<ExtractionResult>(extractResponse);
      setRuns((current) =>
        current.map((run) =>
          run.id === documentId || run.document?.id === documentId
            ? {
                ...run,
                id: extracted.document.id,
                document: extracted.document,
                fixtures: extracted.fixtures,
                state: "complete",
                error: null,
              }
            : run
        )
      );
      setSelectedRunId(extracted.document.id);
      setSelectedFixtureId(extracted.fixtures[0]?.fixtureId ?? null);
      notifyIntakeDocumentsChanged();
      setAgentRun({
        mode: "extract",
        step: "done:ready",
        status: "succeeded",
        completedPhases: ["intake"],
        leanSpecSearch: null,
        runComplete: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Extraction failed.";
      setRuns((current) =>
        current.map((run) =>
          run.id === documentId || run.document?.id === documentId
            ? { ...run, state: "failed", error: message }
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
      notifyIntakeAgentStopped(documentId);
    }
  }

  async function runSpecSearchForFixtures(
    fixtureIds: string[],
    options: { trackAgentRun?: boolean } = {}
  ) {
    const trackAgentRun = options.trackAgentRun ?? false;
    const seeds = fixtures.filter((fixture) => fixtureIds.includes(fixture.fixtureId));
    const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;

    if (trackAgentRun) {
      if (searchDocumentId) notifyIntakeAgentStarted(searchDocumentId);
      setAgentRun({
        mode: "search",
        step: "spec-search:plan",
        status: "running",
        completedPhases: ["intake"],
        leanSpecSearch: {
          tags: seeds.map((fixture) => fixture.tag?.trim() || fixture.fixtureId),
          total: seeds.length,
          fixturePhases: Object.fromEntries(
            seeds.map((fixture) => [
              fixture.tag?.trim() || fixture.fixtureId,
              "pending" as const,
            ])
          ),
          fixtureDetails: {},
        },
        runComplete: false,
      });
    }

    const response = await fetch("/api/fixture-intake/search-tasks/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fixtureIds,
        fixtureSeeds: seeds.length > 0 ? seeds : undefined,
      }),
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }
    if (!response.body) {
      throw new Error("Spec search stream did not start.");
    }

    const payload = await consumeSpecSearchStream(response.body, (progress) => {
      if (!trackAgentRun) return;
      setAgentRun({
        mode: "search",
        step: progress.step,
        status: "running",
        completedPhases: progress.completedPhases,
        leanSpecSearch: progress.leanSpecSearch,
        runComplete: false,
      });
    });

    setSearchResults((current) => mergeSearchResults(current, payload.results));

    if (trackAgentRun) {
      setTaskMessage(null);
      setAgentRun({
        mode: "search",
        step: "done:ready",
        status: "succeeded",
        completedPhases: ["intake", "spec-search"],
        leanSpecSearch: payload.finalProgress,
        runComplete: true,
      });
    }

    return payload;
  }

  async function rerunFixtureSearch(fixtureId: string) {
    const fixture = fixtures.find((item) => item.fixtureId === fixtureId);
    if (!fixture) {
      setTaskMessage("Fixture not found in the current upload.");
      return;
    }
    if (!isFixtureSearchable(fixture)) {
      setTaskMessage(
        `${fixture.tag?.trim() || fixtureId} needs a tag plus manufacturer, model, or description before spec search can run.`
      );
      return;
    }

    setTaskMessage(null);
    setRerunningFixtureId(fixtureId);

    try {
      await runSpecSearchForFixtures([fixtureId]);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not rerun spec search for this fixture.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setRerunningFixtureId(null);
    }
  }

  async function createSearchTasks() {
    setTaskMessage(null);
    setSearchResults([]);
    setIsCreatingTasks(true);
    router.replace(pathname, { scroll: false });

    try {
      await runSpecSearchForFixtures(
        searchableFixtures.map((fixture) => fixture.fixtureId),
        { trackAgentRun: true }
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not run spec search.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setIsCreatingTasks(false);
      const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;
      if (searchDocumentId) notifyIntakeAgentStopped(searchDocumentId);
    }
  }

  function toggleDetails() {
    const nextParams = new URLSearchParams(searchParams);

    if (isDetailOpen) {
      nextParams.set("details", "closed");
    } else {
      nextParams.delete("details");
    }

    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function toggleGlobalErrorDev() {
    const nextParams = new URLSearchParams(searchParams);

    if (showGlobalErrorDev) {
      nextParams.delete("devGlobalError");
    } else {
      nextParams.set("devGlobalError", "1");
    }

    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function retryFromTaskMessage() {
    if (agentRun?.mode === "extract" && selectedRun?.document?.id) {
      void extractExistingDocument(selectedRun.document.id);
      return;
    }
    if (searchableFixtures.length > 0) {
      void createSearchTasks();
    }
  }

  function taskMessageActions(): ErrorStateAction[] {
    if (isPipelineRunning || isCreatingTasks) return [];
    if (agentRun?.mode === "extract" && selectedRun?.document?.id) {
      return [{ label: "Retry extraction", onClick: retryFromTaskMessage, variant: "default" }];
    }
    if (searchableFixtures.length > 0) {
      return [{ label: "Retry search", onClick: retryFromTaskMessage, variant: "default" }];
    }
    return [];
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
      <div className="flex shrink-0 flex-col gap-3 pb-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-medium leading-8 tracking-tight text-foreground">
            Fixture intake workbench
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground/90">
            Upload schedules, extract seed records, inspect evidence, and hand ready fixtures to search.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            variant={showGlobalErrorDev ? "secondary" : "outline"}
            onClick={toggleGlobalErrorDev}
          >
            {showGlobalErrorDev ? "Hide error UI" : "Compare error UI"}
          </Button>
          <Button variant="outline" onClick={openIntakeUploadDialog}>
            <UploadIcon />
            Upload
          </Button>
          <Button
            disabled={
              searchableFixtures.length === 0 || isCreatingTasks || rerunningFixtureId !== null
            }
            onClick={() => void createSearchTasks()}
          >
            {isCreatingTasks ? <Loader2Icon className="animate-spin" /> : <SearchIcon />}
            {isCreatingTasks
              ? "Searching..."
              : `Run spec search${searchableFixtures.length ? ` (${searchableFixtures.length})` : ""}`}
          </Button>
        </div>
      </div>

      {showGlobalErrorDev ? (
        <div className="shrink-0 rounded-lg border border-dashed border-amber-500/50 bg-amber-50/30 p-4 dark:bg-amber-950/10">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">
              Dev · DefaultGlobalError reference
            </p>
            <Button variant="outline" nativeButton={false} render={<Link href="/dev/global-error" />}>
              Open full page
            </Button>
          </div>
          <div className="grid gap-6 md:grid-cols-2 md:items-start">
            <div className="min-w-0">
              <p className="mb-3 text-xs font-medium text-muted-foreground">Workbench header</p>
              <div className="min-w-0">
                <h2 className="text-2xl font-medium leading-8 tracking-tight text-foreground">
                  Fixture intake workbench
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-foreground/90">
                  Upload schedules, extract seed records, inspect evidence, and hand ready fixtures to search.
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button variant="outline" type="button" disabled>
                    <UploadIcon />
                    Upload
                  </Button>
                  <Button type="button" disabled>
                    <SearchIcon />
                    Run spec search
                  </Button>
                </div>
              </div>
            </div>
            <div className="min-w-0">
              <p className="mb-3 text-xs font-medium text-muted-foreground">DefaultGlobalError</p>
              <GlobalErrorDevReference />
            </div>
          </div>
        </div>
      ) : null}

      {showThinkingInsteadOfGrid ? (
        <div className="flex min-h-[min(560px,calc(100dvh-14rem))] flex-1 flex-col py-6">
          <div className="w-full">
            <FixtureExtractionThinkingSteps
              steps={displayThinkingSteps}
              runComplete={false}
              defaultExpanded
              ariaLabel={
                agentRun?.mode === "extract" ? "Document intake progress" : "Spec search progress"
              }
              completeMessage={
                agentRun?.mode === "extract"
                  ? `Extracted ${fixtures.length} fixture seed${fixtures.length === 1 ? "" : "s"}`
                  : "Spec search complete"
              }
            />
            {taskMessage ? (
              <div className="mt-3">
                <ErrorState
                  variant="banner"
                  tone="destructive"
                  title="Something went wrong"
                  description={taskMessage}
                  actions={taskMessageActions()}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          {rerunningFixtureId ? (
            <div className="flex shrink-0 items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              Rerunning OEM spec search for{" "}
              {fixtures.find((item) => item.fixtureId === rerunningFixtureId)?.tag?.trim() ||
                rerunningFixtureId}
              …
            </div>
          ) : null}

          {taskMessage ? (
            <ErrorState
              variant="banner"
              tone="destructive"
              title="Something went wrong"
              description={taskMessage}
              actions={taskMessageActions()}
            />
          ) : null}

          {showCompletedAgentSummary ? (
            <div className="w-full shrink-0">
              <FixtureExtractionThinkingSteps
                steps={displayThinkingSteps}
                runComplete={agentRun!.runComplete}
                defaultExpanded={false}
                ariaLabel={
                  agentRun!.mode === "extract" ? "Document intake summary" : "Spec search summary"
                }
                completeMessage={
                  agentRun!.mode === "extract"
                    ? `Extracted ${fixtures.length} fixture seed${fixtures.length === 1 ? "" : "s"}`
                    : "Spec search complete"
                }
              />
            </div>
          ) : null}

          <div
            className={cn(
              "grid min-h-0 flex-1 gap-4 max-xl:overflow-y-auto",
              isDetailOpen
                ? "xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] xl:overflow-hidden"
                : "overflow-hidden xl:grid-cols-[minmax(0,1fr)]"
            )}
          >
            <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
              <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <DatabaseZapIcon className="size-4" />
                  Fixture seeds
                  <Badge variant="outline">{fixtures.length}</Badge>
                </div>
                <div className="flex items-center gap-2">
                  {!taskMessage && fixtures.length > 0 && searchableFixtures.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No searchable fixtures — need a tag plus manufacturer, model, or description.
                    </p>
                  ) : null}
                  <Button variant="outline" size="sm" onClick={toggleDetails}>
                    {isDetailOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
                    {isDetailOpen ? "Close details" : "Open details"}
                  </Button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
              <FixtureTable
                fixtures={fixtures}
                hasUploads={hasUploads}
                completedWithoutFixtures={completedWithoutFixtures}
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
                onSelect={setSelectedFixtureId}
                rerunningFixtureId={rerunningFixtureId}
                isSearchRunning={isCreatingTasks || rerunningFixtureId !== null}
                onRerunSearch={(fixtureId) => void rerunFixtureSearch(fixtureId)}
              />
              </div>
            </section>

            {isDetailOpen ? (
              <FixtureDetail
                fixture={selectedFixture}
                documentId={selectedRun?.document?.id ?? null}
                completedWithoutFixtures={completedWithoutFixtures}
                specSearchResult={
                  selectedFixture
                    ? (searchResults.find((result) => result.fixtureId === selectedFixture.fixtureId) ??
                      null)
                    : null
                }
                hasSpecSearchResults={searchResults.length > 0}
                isRerunningSearch={
                  selectedFixture != null && rerunningFixtureId === selectedFixture.fixtureId
                }
                canRerunSearch={
                  selectedFixture != null &&
                  isFixtureSearchable(selectedFixture) &&
                  !isCreatingTasks &&
                  rerunningFixtureId === null
                }
                onRerunSearch={() => {
                  if (!selectedFixture) return;
                  void rerunFixtureSearch(selectedFixture.fixtureId);
                }}
                orderCodeSelections={
                  selectedFixture
                    ? (orderCodeSelections[selectedFixture.fixtureId] ?? {})
                    : {}
                }
                onOrderCodeSelectionChange={(segment, value) => {
                  if (!selectedFixture) return;
                  handleOrderCodeSelectionChange(selectedFixture.fixtureId, segment, value);
                }}
              />
            ) : null}
          </div>
        </>
      )}
    </div>
  );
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

function FixtureTable({
  fixtures,
  hasUploads,
  completedWithoutFixtures,
  isLoadingHistory,
  isExtracting,
  extractionError,
  needsExtraction,
  onExtract,
  selectedFixtureId,
  onSelect,
  onRerunSearch,
  rerunningFixtureId,
  isSearchRunning,
}: {
  fixtures: FixtureSeed[];
  hasUploads: boolean;
  completedWithoutFixtures: boolean;
  isLoadingHistory: boolean;
  isExtracting: boolean;
  extractionError: string | null;
  needsExtraction: boolean;
  onExtract?: () => void;
  selectedFixtureId: string | null;
  onSelect: (fixtureId: string) => void;
  onRerunSearch: (fixtureId: string) => void;
  rerunningFixtureId: string | null;
  isSearchRunning: boolean;
}) {
  if (fixtures.length === 0) {
    return (
      <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
        {isLoadingHistory ? (
          <div className="flex items-center gap-2">
            <Loader2Icon className="size-4 animate-spin" />
            Loading previous intake results...
          </div>
        ) : isExtracting ? (
          <div className="flex items-center gap-2">
            <Loader2Icon className="size-4 animate-spin" />
            Extraction is running. Results will appear here when fixture rows are found.
          </div>
        ) : extractionError ? (
          <ErrorState
            variant="inline"
            title="Extraction failed"
            description={extractionError}
            actions={
              onExtract
                ? [{ label: "Retry extraction", onClick: onExtract, variant: "default" }]
                : []
            }
            className="max-w-md text-center [&_h2]:text-center [&_p]:text-center [&>svg]:mx-auto [&_div]:justify-center"
          />
        ) : needsExtraction ? (
          <div className="max-w-md space-y-3">
            <p className="font-medium text-foreground">Extraction has not run for this upload.</p>
            <p>Run extraction to populate fixture rows from the schedule.</p>
            {onExtract ? (
              <Button size="sm" variant="outline" onClick={onExtract}>
                Run extraction
              </Button>
            ) : null}
          </div>
        ) : completedWithoutFixtures ? (
          <div className="max-w-md">
            <p className="font-medium text-foreground">No fixture schedule rows found.</p>
            <p className="mt-2">
              The upload completed, but intake could not identify a structured fixture schedule table.
              Try a schedule page or spreadsheet with Type/Tag, Manufacturer, Model, and Qty columns.
            </p>
          </div>
        ) : hasUploads ? (
          "No fixture rows for this upload yet."
        ) : (
          "Upload a PDF or Excel fixture schedule to populate this table."
        )}
      </div>
    );
  }

  const showQuantityColumn = fixtures.some((fixture) => fixture.quantity != null);

  return (
    <Table className="border-separate border-spacing-0">
      <TableHeader className="sticky top-0 z-10 bg-background [&_th]:border-b [&_th]:border-border [&_th]:bg-background">
        <TableRow className="border-0 hover:bg-transparent">
          <TableHead className="w-[90px]">Tag</TableHead>
          <TableHead>Manufacturer</TableHead>
          <TableHead>Model</TableHead>
          {showQuantityColumn ? <TableHead className="w-[90px]">Qty</TableHead> : null}
          <TableHead className="w-[140px]">Status</TableHead>
          <TableHead className="w-[110px]">Overall</TableHead>
          <TableHead className="w-[120px]" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {fixtures.map((fixture) => (
          <TableRow
            key={fixture.fixtureId}
            data-state={fixture.fixtureId === selectedFixtureId ? "selected" : undefined}
            className="cursor-pointer"
            onClick={() => onSelect(fixture.fixtureId)}
          >
            <TableCell className="font-medium">{fixture.tag || "-"}</TableCell>
            <TableCell className="max-w-[220px] truncate">{fixture.manufacturerRaw || "-"}</TableCell>
            <TableCell className="max-w-[340px] truncate font-mono text-xs">
              {fixture.modelNumberRaw || "-"}
            </TableCell>
            {showQuantityColumn ? <TableCell>{fixture.quantity ?? "-"}</TableCell> : null}
            <TableCell>
              <StatusBadge status={fixture.status} />
            </TableCell>
            <TableCell>{Math.round(fixture.confidence.overall * 100)}%</TableCell>
            <TableCell onClick={(event) => event.stopPropagation()}>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !isFixtureSearchable(fixture) ||
                  isSearchRunning ||
                  rerunningFixtureId === fixture.fixtureId ||
                  (rerunningFixtureId !== null && rerunningFixtureId !== fixture.fixtureId)
                }
                onClick={() => onRerunSearch(fixture.fixtureId)}
              >
                {rerunningFixtureId === fixture.fixtureId ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <RefreshCwIcon />
                )}
                Rerun search
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function FixtureDetail({
  fixture,
  documentId,
  completedWithoutFixtures,
  specSearchResult,
  hasSpecSearchResults,
  isRerunningSearch,
  canRerunSearch,
  onRerunSearch,
  orderCodeSelections,
  onOrderCodeSelectionChange,
}: {
  fixture: FixtureSeed | null;
  documentId: string | null;
  completedWithoutFixtures: boolean;
  specSearchResult: ResolvedFixture | null;
  hasSpecSearchResults: boolean;
  isRerunningSearch: boolean;
  canRerunSearch: boolean;
  onRerunSearch: () => void;
  orderCodeSelections: Record<string, string>;
  onOrderCodeSelectionChange: (segment: string, value: string | null) => void;
}) {
  const evidencePages = React.useMemo(() => {
    if (!fixture) return [];
    const pages = new Set<number>();
    for (const item of fixture.sourceEvidence) {
      if (item.page != null && item.page > 0) pages.add(item.page);
    }
    return [...pages].sort((a, b) => a - b);
  }, [fixture]);

  if (!fixture) {
    return (
      <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-8 text-sm text-muted-foreground">
          {completedWithoutFixtures
            ? "No extracted fixture evidence is available for this upload."
            : "Select a fixture to inspect source evidence."}
        </div>
      </section>
    );
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
      <DetailPanelHeader>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FileSearchIcon className="size-4 shrink-0" />
            <h3 className="text-sm font-semibold leading-none">{fixture.tag || "Untitled fixture"}</h3>
            <StatusBadge status={fixture.status} />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!canRerunSearch}
            onClick={onRerunSearch}
          >
            {isRerunningSearch ? (
              <Loader2Icon className="animate-spin" />
            ) : (
              <RefreshCwIcon />
            )}
            Rerun search
          </Button>
        </div>
      </DetailPanelHeader>

      <Tabs defaultValue="basic-info" className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-3 py-2">
          <TabsList className="grid h-8 w-full grid-cols-3">
            <TabsTrigger value="basic-info" className="text-xs">
              Basic info
            </TabsTrigger>
            <TabsTrigger value="pdf-extract" className="text-xs">
              PDF extract
            </TabsTrigger>
            <TabsTrigger value="web-search" className="text-xs">
              Web search
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent
          value="basic-info"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 data-[inactive]:hidden"
        >
          <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1">
            <Field label="Tag" value={fixture.tag} />
            <Field label="Manufacturer" value={fixture.manufacturerRaw} />
            <Field label="Model" value={fixture.modelNumberRaw} mono />
            <Field label="Description" value={fixture.description} wide />
            <Field label="Quantity" value={fixture.quantity?.toString() ?? null} />
            <Field label="Confidence" value={`${Math.round(fixture.confidence.overall * 100)}% overall`} />
            <Field label="Status" value={fixture.status.replace(/_/g, " ")} />
          </dl>
        </TabsContent>

        <TabsContent
          value="pdf-extract"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 data-[inactive]:hidden"
        >
          {documentId && evidencePages.length > 0 ? (
            <div className="space-y-3">
              {evidencePages.map((page) => (
                <div key={page} className="space-y-2">
                  <PageEvidencePreview
                    documentId={documentId}
                    page={page}
                    tag={fixture.tag}
                    sourceEvidence={fixture.sourceEvidence}
                  />
                  <CanonicalScheduleFields
                    fields={canonicalScheduleFieldsForFixture(fixture, page)}
                  />
                  <RawExtractedFieldsCollapsible
                    itemCount={extractedFieldsForPage(fixture.sourceEvidence, page).length}
                  >
                    <ExtractedFieldsList
                      items={extractedFieldsForPage(fixture.sourceEvidence, page)}
                    />
                  </RawExtractedFieldsCollapsible>
                </div>
              ))}
            </div>
          ) : documentId ? (
            <p className="text-xs text-muted-foreground">
              No page-linked evidence for this fixture.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">No source document linked.</p>
          )}

          {documentId && evidencePages.length === 0 && fixture.sourceEvidence.length > 0 ? (
            <div className="mt-3 space-y-2">
              <CanonicalScheduleFields fields={canonicalScheduleFieldsForFixture(fixture)} />
              <RawExtractedFieldsCollapsible itemCount={extractedFieldsForPage(fixture.sourceEvidence).length}>
                <ExtractedFieldsList items={extractedFieldsForPage(fixture.sourceEvidence)} />
              </RawExtractedFieldsCollapsible>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent
          value="web-search"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 data-[inactive]:hidden"
        >
          {isRerunningSearch ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              Searching OEM sources… this can take up to a minute when the manufacturer site is
              bot-protected.
            </div>
          ) : specSearchResult ? (
            <SpecSearchDetail
              result={specSearchResult}
              scheduleAttributes={scheduleAttributesFromFixture(fixture)}
              orderCodeSelections={orderCodeSelections}
              onOrderCodeSelectionChange={onOrderCodeSelectionChange}
            />
          ) : hasSpecSearchResults ? (
            <p className="text-xs text-muted-foreground">No spec search result for this fixture.</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Run spec search to find the OEM spec sheet for this fixture.
            </p>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}

const EXTRACTED_FIELD_ORDER = [
  "manufacturerRaw",
  "manufacturer",
  "modelNumberRaw",
  "model",
  "catalogNumber",
  "productName",
  "scheduleDescription",
  "description",
  "quantity",
  "mounting",
  "voltage",
  "lumens",
  "colorTemp",
  "dimming",
  "remarks",
] as const;

const EXTRACTED_FIELD_LABELS: Record<string, string> = {
  manufacturerRaw: "Manufacturer",
  manufacturer: "Manufacturer",
  modelNumberRaw: "Model",
  model: "Model",
  catalogNumber: "Catalog #",
  productName: "Product",
  scheduleDescription: "Description",
  description: "Description",
  quantity: "Quantity",
  mounting: "Mounting",
  voltage: "Voltage",
  lumens: "Lumens",
  colorTemp: "Color temp",
  dimming: "Dimming",
  remarks: "Remarks",
};

function extractedFieldLabel(fieldName: string): string {
  return (
    EXTRACTED_FIELD_LABELS[fieldName] ??
    fieldName.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())
  );
}

function canonicalScheduleFieldsForFixture(fixture: FixtureSeed, page?: number): ReturnType<typeof buildCanonicalScheduleFields> {
  const evidence =
    page != null
      ? fixture.sourceEvidence.filter((item) => item.page === page)
      : fixture.sourceEvidence;

  const evidenceValue = (fieldName: string) =>
    evidence.find((item) => item.fieldName === fieldName)?.value?.trim() ?? null;

  return buildCanonicalScheduleFields({
    tag: fixture.tag,
    manufacturerRaw: fixture.manufacturerRaw,
    manufacturerNormalized: fixture.manufacturerNormalized,
    modelNumberRaw: fixture.modelNumberRaw,
    product: evidenceValue("productName"),
    description: fixture.description,
    quantity: fixture.quantity,
    location: evidenceValue("location"),
    technicalAttributes: fixture.technicalAttributes as Record<string, unknown>,
  });
}

function extractedFieldsForPage(
  evidence: FixtureSeed["sourceEvidence"],
  page?: number
): FixtureSeed["sourceEvidence"] {
  const seen = new Set<string>();
  const filtered = evidence.filter((item) => {
    if (page != null && item.page !== page) return false;
    if (item.fieldName === "tag") return false;
    const value = item.value?.trim();
    if (!value) return false;
    const key = `${item.fieldName}:${value.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return filtered.sort((a, b) => {
    const aIdx = EXTRACTED_FIELD_ORDER.indexOf(a.fieldName as (typeof EXTRACTED_FIELD_ORDER)[number]);
    const bIdx = EXTRACTED_FIELD_ORDER.indexOf(b.fieldName as (typeof EXTRACTED_FIELD_ORDER)[number]);
    const aRank = aIdx >= 0 ? aIdx : EXTRACTED_FIELD_ORDER.length + 1;
    const bRank = bIdx >= 0 ? bIdx : EXTRACTED_FIELD_ORDER.length + 1;
    return aRank - bRank || a.fieldName.localeCompare(b.fieldName);
  });
}

function regionHighlightsForPage(
  evidence: FixtureSeed["sourceEvidence"],
  page: number
): EvidenceHighlight[] {
  const tagHighlight = evidence.find(
    (item) => item.page === page && item.fieldName === "tag" && item.highlight
  )?.highlight;
  return tagHighlight ? [tagHighlight] : [];
}

function ExtractedFieldsList({ items }: { items: FixtureSeed["sourceEvidence"] }) {
  if (items.length === 0) return null;

  return (
    <ul className="space-y-1.5 rounded-md border bg-muted/15 p-2">
      {items.map((item) => (
        <li key={`${item.fieldName}-${item.value}`} className="text-xs">
          <span className="font-medium text-foreground">{extractedFieldLabel(item.fieldName)}</span>
          <span className="mx-1.5 text-muted-foreground">·</span>
          <span className="break-words text-foreground/85">{item.value}</span>
        </li>
      ))}
    </ul>
  );
}

function PageEvidencePreview({
  documentId,
  page,
  tag,
  sourceEvidence,
}: {
  documentId: string;
  page: number;
  tag: string | null;
  sourceEvidence: FixtureSeed["sourceEvidence"];
}) {
  const storedHighlights = React.useMemo(
    () => regionHighlightsForPage(sourceEvidence, page),
    [sourceEvidence, page]
  );
  const [highlights, setHighlights] = React.useState(storedHighlights);
  const [enlargedOpen, setEnlargedOpen] = React.useState(false);
  const previewSrc = `/api/fixture-intake/documents/${documentId}/pages/${page}/preview`;
  const enlargedSrc = `${previewSrc}?size=large`;

  React.useEffect(() => {
    setHighlights(storedHighlights);
    if (storedHighlights.length > 0 || !tag) return;

    let cancelled = false;
    async function loadRegionHighlight() {
      try {
        const params = new URLSearchParams({ tag });
        const response = await fetch(
          `/api/fixture-intake/documents/${documentId}/pages/${page}/highlights?${params.toString()}`,
          { cache: "no-store" }
        );
        if (!response.ok || cancelled) return;
        const payload = (await response.json()) as { highlights?: EvidenceHighlight[] };
        if (!cancelled && payload.highlights?.length) {
          setHighlights(payload.highlights);
        }
      } catch {
        if (!cancelled) setHighlights([]);
      }
    }

    void loadRegionHighlight();
    return () => {
      cancelled = true;
    };
  }, [documentId, page, tag, storedHighlights]);

  return (
    <>
      <figure className="overflow-hidden rounded-md border bg-muted/20">
        <button
          type="button"
          onClick={() => setEnlargedOpen(true)}
          className="relative block w-full cursor-zoom-in text-left transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Enlarge page ${page} preview`}
        >
          <EvidencePageImage
            src={previewSrc}
            alt={`Source document page ${page}`}
            highlights={highlights}
            loading="lazy"
          />
        </button>
        <figcaption className="border-t px-2 py-1 text-xs text-muted-foreground">
          Page {page}
          {highlights.length > 0 ? " · highlighted source region" : null}
          {" · "}
          <span className="text-foreground/70">Click to enlarge</span>
        </figcaption>
      </figure>

      <Dialog open={enlargedOpen} onOpenChange={setEnlargedOpen}>
        <DialogContent className="max-w-[min(96vw,1200px)] gap-3 p-3">
          <DialogHeader className="pr-8">
            <DialogTitle>
              Page {page}
              {highlights.length > 0 ? " · highlighted source region" : null}
            </DialogTitle>
          </DialogHeader>
          <div className="h-[min(75vh,900px)] overflow-hidden rounded-md border bg-muted/20">
            <ZoomPanImageViewport
              src={enlargedSrc}
              alt={`Source document page ${page} enlarged`}
              showHint
              overlay={<EvidenceHighlightOverlays highlights={highlights} />}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function EvidenceHighlightOverlays({ highlights }: { highlights: EvidenceHighlight[] }) {
  return highlights.map((highlight, index) => (
    <div
      key={`${highlight.x}-${highlight.y}-${index}`}
      className="absolute rounded-sm border-2 border-amber-400 bg-amber-400/25 shadow-sm ring-1 ring-amber-500/40"
      style={{
        left: `${highlight.x * 100}%`,
        top: `${highlight.y * 100}%`,
        width: `${highlight.width * 100}%`,
        height: `${highlight.height * 100}%`,
      }}
      aria-hidden
    />
  ));
}

function EvidencePageImage({
  src,
  alt,
  highlights,
  loading,
  className,
}: {
  src: string;
  alt: string;
  highlights: EvidenceHighlight[];
  loading?: "lazy" | "eager";
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="block w-full" loading={loading} />
      <EvidenceHighlightOverlays highlights={highlights} />
    </div>
  );
}

function DetailPanelHeader({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center border-b px-3 py-2">
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function SpecSearchTracePanel({ result }: { result: ResolvedFixture }) {
  const [expanded, setExpanded] = React.useState(false);
  const summary = React.useMemo(() => summarizeSpecSearchTrace(result), [result]);

  if (result.searchAttempts.length === 0 && result.rejectedSources.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 rounded-md border border-amber-500/25 bg-amber-50/40 p-2 dark:bg-amber-950/15">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-foreground">Search trace</p>
          <p className="text-[11px] leading-relaxed text-muted-foreground">{summary.failureHeadline}</p>
          <p className="text-[11px] text-muted-foreground">
            {summary.attemptCount} stage{summary.attemptCount === 1 ? "" : "s"}
            {summary.rejectedCount > 0
              ? ` · ${summary.rejectedCount} URL${summary.rejectedCount === 1 ? "" : "s"} rejected`
              : ""}
            {summary.openAiStages.length > 0
              ? ` · OpenAI: ${summary.openAiStages.map(formatSearchAttemptSource).join(", ")}`
              : ""}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 px-2 text-xs"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Hide details" : "Show details"}
        </Button>
      </div>

      {expanded ? (
        <div className="mt-2 space-y-3 border-t border-amber-500/15 pt-2">
          {summary.topCandidateUrls.length > 0 ? (
            <div>
              <p className="mb-1 text-[11px] font-medium text-foreground">Top URLs discovered</p>
              <ul className="max-h-32 space-y-0.5 overflow-y-auto font-mono text-[10px] text-muted-foreground">
                {summary.topCandidateUrls.map((url) => (
                  <li key={url} className="break-all">
                    {url}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <p className="mb-1 text-[11px] font-medium text-foreground">Stages</p>
            <ul className="space-y-2 text-[11px]">
              {result.searchAttempts.map((attempt, index) => (
                <li key={`${attempt.source}-${index}`} className="rounded border bg-background/60 px-2 py-1.5">
                  <p className="font-medium text-foreground">
                    {formatSearchAttemptSource(attempt.source)}
                    {attempt.success ? "" : " (no verified PDF)"}
                  </p>
                  {attempt.notes ? (
                    <p className="mt-0.5 text-muted-foreground">{attempt.notes}</p>
                  ) : null}
                  {searchAttemptResultUrls(attempt).length > 0 ? (
                    <ul className="mt-1 space-y-0.5 font-mono text-[10px] text-muted-foreground">
                      {searchAttemptResultUrls(attempt).slice(0, 5).map((url) => (
                        <li key={url} className="break-all">
                          {url}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          {result.rejectedSources.length > 0 ? (
            <div>
              <p className="mb-1 text-[11px] font-medium text-foreground">Rejected (wrong product family)</p>
              <ul className="space-y-0.5 font-mono text-[10px] text-muted-foreground">
                {result.rejectedSources.map((url) => (
                  <li key={url} className="break-all">
                    {url}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SpecSearchDetail({
  result,
  scheduleAttributes,
  orderCodeSelections,
  onOrderCodeSelectionChange,
}: {
  result: ResolvedFixture;
  scheduleAttributes: string[];
  orderCodeSelections: Record<string, string>;
  onOrderCodeSelectionChange: (segment: string, value: string | null) => void;
}) {
  const builderSegments = React.useMemo(
    () => orderCodeBuilderSegments(result, orderCodeSelections),
    [result, orderCodeSelections]
  );
  const assembledOrderCode = React.useMemo(
    () => buildOrderCodeFromSelections(builderSegments, orderCodeSelections),
    [builderSegments, orderCodeSelections]
  );
  const confirmedModel =
    Object.keys(orderCodeSelections).length > 0
      ? assembledOrderCode
      : result.finalModelNumber || result.modelNumberRaw;
  const specSheetUrl = resolveSpecSheetDisplayUrl(result.specSheetUrl);

  return (
    <div className="space-y-3">
      <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Status</dt>
          <dd className="mt-1">
            <SearchStatusBadge status={result.status} />
          </dd>
        </div>
        <Field label="Confidence" value={`${Math.round(result.confidenceScore * 100)}%`} />
        <Field label="Manufacturer" value={result.manufacturer} />
        <Field
          label="Confirmed model"
          value={confirmedModel}
          mono
          wide
        />
        {(specSheetUrl || result.productPageUrl) && (
          <div className="min-w-0 md:col-span-2 xl:col-span-1">
            <dt className="text-xs text-muted-foreground">OEM sources</dt>
            <dd className="mt-1 space-y-1 break-words text-sm">
              {specSheetUrl ? (
                <div>
                  <span className="text-xs text-muted-foreground">Spec sheet · </span>
                  <a
                    href={specSheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    Open spec sheet
                  </a>
                </div>
              ) : null}
              {result.productPageUrl ? (
                <div>
                  <span className="text-xs text-muted-foreground">Product page · </span>
                  <a
                    href={result.productPageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    Open product page
                  </a>
                </div>
              ) : null}
            </dd>
          </div>
        )}
      </dl>

      {scheduleAttributes.length > 0 ? (
        <div className="mt-3 rounded-md border bg-muted/15 p-2">
          <p className="mb-2 text-xs font-medium text-foreground">Schedule evidence used</p>
          <ul className="space-y-1 text-xs text-foreground/85">
            {scheduleAttributes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.specSheetSegments.length > 0 || result.evidence.length > 0 ? (
        <div className="mt-3 rounded-md border bg-muted/15 p-2">
          <p className="mb-2 text-xs font-medium text-foreground">Spec sheet evidence</p>
          {result.specSheetUrl ? (
            <p className="mb-2 text-[11px] text-muted-foreground">
              From{" "}
              <a
                href={result.specSheetUrl}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline-offset-4 hover:underline"
              >
                OEM spec sheet
              </a>
            </p>
          ) : null}
          {result.specSheetSegments.length > 0 ? (
            <ul className="space-y-2 text-xs">
              {result.specSheetSegments.map((segment) => (
                <li key={segment.segment} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{segment.segment}</span>
                    <SpecSegmentStatusBadge status={segment.status} />
                  </div>
                  {segment.token ? (
                    <p className="font-mono text-[11px] text-foreground/90">{segment.token}</p>
                  ) : null}
                  <p className="text-[11px] leading-relaxed text-muted-foreground">{segment.reason}</p>
                </li>
              ))}
            </ul>
          ) : null}
          {result.evidence.length > 0 ? (
            <ul
              className={cn(
                "space-y-2 text-xs",
                result.specSheetSegments.length > 0 && "mt-3 border-t pt-2"
              )}
            >
              {result.evidence.map((item) => (
                <li key={`${item.field}-${item.value}`} className="space-y-0.5">
                  <p className="font-medium text-foreground">
                    {formatSpecEvidenceField(item.field)}:{" "}
                    <span className="font-mono font-normal">{item.value}</span>
                  </p>
                  {item.evidenceText ? (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {item.evidenceText}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <OemOrderCodeBuilder
        result={result}
        selections={orderCodeSelections}
        onSelectionChange={onOrderCodeSelectionChange}
      />

      <SpecSearchTracePanel result={result} />

      {result.nextActions.length > 0 &&
      !builderSegments.every((segment) => Boolean(orderCodeSelections[segment.name])) ? (
        <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          {result.nextActions.map((action) => (
            <li key={action}>{action}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function formatSpecEvidenceField(field: string): string {
  const labels: Record<string, string> = {
    productFamily: "Product family",
    modelNumberRaw: "Model",
    manufacturer: "Manufacturer",
  };
  return labels[field] ?? field.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
}

function SpecSegmentStatusBadge({ status }: { status: ResolvedFixture["specSheetSegments"][number]["status"] }) {
  const label =
    status === "confirmed"
      ? "Confirmed"
      : status === "inferred_from_valid_option"
        ? "Inferred"
        : status === "conflict"
          ? "Conflict"
          : "Unresolved";

  const className =
    status === "confirmed"
      ? "border-emerald-500/30 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30"
      : status === "inferred_from_valid_option"
        ? "border-sky-500/30 bg-sky-50 text-sky-900 dark:bg-sky-950/30"
        : status === "conflict"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-amber-500/30 bg-amber-50 text-amber-900 dark:bg-amber-950/30";

  return (
    <Badge variant="outline" className={cn("text-[10px] font-normal", className)}>
      {label}
    </Badge>
  );
}

function scheduleAttributesFromFixture(fixture: FixtureSeed): string[] {
  const fromSearchInput = intakeScheduleEvidenceLines(mapFixtureSeedToSpecSearchInput(fixture));
  if (fromSearchInput.length > 0) return fromSearchInput;

  const labels: Record<string, string> = {
    cri: "CRI",
    wattage: "Wattage",
    colorTemp: "Color temp",
    lumens: "Lumens",
    mounting: "Mounting",
    dimming: "Dimming",
    voltage: "Voltage",
    driver: "Driver",
    finish: "Finish",
    type: "Source",
  };
  const lines: string[] = [];

  for (const [key, label] of Object.entries(labels)) {
    const value = fixture.technicalAttributes?.[key as keyof typeof fixture.technicalAttributes];
    if (typeof value === "string" && value.trim()) {
      lines.push(`${label}: ${value.trim()}`);
    }
  }

  return lines;
}

function Field({
  label,
  value,
  mono,
  wide,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  wide?: boolean;
}) {
  return (
    <div className={cn("min-w-0", wide && "md:col-span-2 xl:col-span-1")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 break-words", mono && "font-mono text-xs")}>{value || "-"}</dd>
    </div>
  );
}

function SearchStatusBadge({ status }: { status: ResolvedFixture["status"] }) {
  const label =
    status === "resolved"
      ? "Resolved"
      : status === "resolved_partial"
        ? "Partial"
        : status === "needs_review"
          ? "Review"
          : status === "conflicting_sources"
            ? "Conflict"
            : "Not found";
  const variant =
    status === "resolved"
      ? "default"
      : status === "resolved_partial"
        ? "secondary"
        : status === "not_found"
          ? "destructive"
          : "outline";
  return <Badge variant={variant}>{label}</Badge>;
}

function StatusBadge({ status }: { status: string }) {
  const variant =
    status === "ready_for_search" || status === "approved_for_search" || status === "complete"
      ? "default"
      : status === "failed" || status === "conflicting_data"
        ? "destructive"
        : "outline";
  const busy = status === "uploading" || status === "extracting";
  return (
    <Badge variant={variant} className="gap-1">
      {busy ? <Loader2Icon className="size-3 animate-spin" /> : null}
      {statusLabels[status] ?? status.replaceAll("_", " ")}
    </Badge>
  );
}

async function readErrorMessage(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  if (body && typeof body === "object" && "error" in body) {
    return String((body as { error: unknown }).error);
  }
  return `Request failed (${response.status}).`;
}

async function consumeSpecSearchStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (event: {
    step: string;
    completedPhases: string[];
    leanSpecSearch: FixtureScheduleLeanSpecSearchProgress;
  }) => void
): Promise<{
  tasks: SearchTask[];
  results: ResolvedFixture[];
  search: { summary: { resolved: number; notFound: number; needsReview: number } };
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
        tasks?: SearchTask[];
        results?: ResolvedFixture[];
        search?: { summary: { resolved: number; notFound: number; needsReview: number } };
      };

      if (event.type === "error") {
        throw new Error(event.message ?? "Spec search failed.");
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
        });
      }

      if (event.type === "complete" && event.tasks && event.results && event.search) {
        return {
          tasks: event.tasks,
          results: event.results,
          search: event.search,
          finalProgress,
        };
      }
    }
  }

  throw new Error("Spec search ended before completion.");
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: unknown }).error)
        : body && typeof body === "object" && "detail" in body
          ? String((body as { detail: unknown }).detail)
          : "Request failed.";
    throw new Error(message);
  }
  return body as T;
}
