"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Loader2Icon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  SparklesIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { FixtureIntakeEmptyState } from "@/components/fixture-intake/fixture-intake-empty-state";
import {
  FixtureSeedsColumnVisibilityMenu,
  FixtureSeedsTable,
} from "@/components/fixture-intake/fixture-seeds-table";
import type { VisibilityState } from "@tanstack/react-table";
import { FixtureFilesTab } from "@/components/fixture-intake/fixture-files-tab";
import { IntakeDocumentActionsMenu } from "@/components/fixture-intake/intake-document-actions-menu";
import { IntakeDocumentStatusIndicator } from "@/components/fixture-intake/intake-document-status-indicator";
import { buildCanonicalScheduleFields } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { cn } from "@/lib/utils";
import { encodeFixtureIdForUrl } from "@/lib/fixture-intake/fixture-paths";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import { isSpecFindReadyForModelConfigure } from "@/lib/fixture-intake/model-configure-gates";
import {
  consumePendingIntakeUpload,
  notifyIntakeDocumentsChanged,
  notifyIntakeAgentStarted,
  notifyIntakeAgentStopped,
  subscribeIntakeDocumentsChanged,
  subscribeIntakeUploadSubmit,
  subscribeIntakeAgentActivity,
  isIntakeAgentRunning,
  type IntakeUploadPayload,
} from "@/lib/fixture-intake/events";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";
import {
  buildOrderCodeFromSelections,
  initialOrderCodeSelections,
  orderCodeBuilderSegments,
  resolveSpecSheetDisplayUrl,
  specSheetOpenUrl,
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
  warnings: string[];
  state: "queued" | "uploading" | "extracting" | "complete" | "failed";
  error: string | null;
};

type AgentRunContext = {
  step: string;
  status: "queued" | "running" | "succeeded" | "failed";
  completedPhases: string[];
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress | null;
  runComplete: boolean;
  mode: "extract" | "spec-find" | "model-configure";
};

export function FixtureIntakeWorkbench() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [runs, setRuns] = React.useState<UploadRun[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = React.useState(true);
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);
  const [selectedFixtureId, setSelectedFixtureId] = React.useState<string | null>(null);
  const [selectedFixtureIds, setSelectedFixtureIds] = React.useState<Set<string>>(() => new Set());
  const [fixtureSeedColumnVisibility, setFixtureSeedColumnVisibility] =
    React.useState<VisibilityState>({});
  const [isRunningSpecFind, setIsRunningSpecFind] = React.useState(false);
  const [isRunningModelConfigure, setIsRunningModelConfigure] = React.useState(false);
  const [rerunningFixtureId, setRerunningFixtureId] = React.useState<string | null>(null);
  const [rerunningAgent, setRerunningAgent] = React.useState<"spec-find" | "model-configure" | null>(
    null
  );
  const specFindQueueRef = React.useRef<string[]>([]);
  const specFindPumpActiveRef = React.useRef(false);
  const agentActivityRef = React.useRef({
    isRunningSpecFind: false,
    isRunningModelConfigure: false,
    rerunningFixtureId: null as string | null,
  });
  const [specFindQueuedIds, setSpecFindQueuedIds] = React.useState<string[]>([]);
  const [taskMessage, setTaskMessage] = React.useState<string | null>(null);
  const [specFindResults, setSpecFindResults] = React.useState<SpecFindResult[]>([]);
  const [searchResults, setSearchResults] = React.useState<ResolvedFixture[]>([]);
  const [orderCodeSelections, setOrderCodeSelections] = React.useState<
    Record<string, Record<string, string>>
  >({});
  const [agentRun, setAgentRun] = React.useState<AgentRunContext | null>(null);
  const [, setAgentActivityVersion] = React.useState(0);

  React.useEffect(() => {
    return subscribeIntakeAgentActivity(() => {
      setAgentActivityVersion((version) => version + 1);
    });
  }, []);

  const targetDocumentId = searchParams.get("documentId");
  const isDetailOpen = searchParams.get("details") !== "closed";
  const showIntakeHome = !targetDocumentId;
  const selectedRunKey = targetDocumentId ?? selectedRunId;
  const selectedRun =
    runs.find(
      (run) => run.id === selectedRunKey || run.document?.id === selectedRunKey
    ) ?? runs[0] ?? null;
  const fixtures = selectedRun?.fixtures ?? [];
  const extractionWarnings = selectedRun?.warnings ?? [];
  const hasUploads = runs.length > 0;
  const completedWithoutFixtures = selectedRun?.state === "complete" && fixtures.length === 0;
  const extractCompleteMessage =
    fixtures.length > 0
      ? `Extracted ${fixtures.length} fixture seed${fixtures.length === 1 ? "" : "s"}`
      : "No fixture schedule rows found";
  const taskMessageTone: "warning" | "destructive" =
    completedWithoutFixtures && !selectedRun?.error ? "warning" : "destructive";
  const taskMessageTitle =
    completedWithoutFixtures && !selectedRun?.error ? "No fixture rows found" : "Something went wrong";
  const selectedFixture =
    fixtures.find((fixture) => fixture.fixtureId === selectedFixtureId) ?? fixtures[0] ?? null;
  const searchableFixtures = fixtures.filter((fixture) => isFixtureSearchable(fixture));
  const selectedSearchableFixtures = fixtures.filter(
    (fixture) => selectedFixtureIds.has(fixture.fixtureId) && searchableFixtures.includes(fixture)
  );
  const specFindTargetFixtures =
    selectedSearchableFixtures.length > 0 ? selectedSearchableFixtures : searchableFixtures;
  const modelConfigureTargetFixtures = (
    selectedSearchableFixtures.length > 0 ? selectedSearchableFixtures : fixtures
  ).filter((fixture) => {
    const specFind = specFindResults.find((result) => result.fixtureId === fixture.fixtureId);
    return specFind != null && isSpecFindReadyForModelConfigure(specFind);
  });
  const tableTitle =
    selectedRun?.document?.projectName?.trim() ||
    selectedRun?.document?.filename ||
    selectedRun?.fileName ||
    "Fixture seeds";
  const selectedDocumentId = selectedRun?.document?.id ?? null;
  const isSelectedDocumentAgentRunning =
    selectedDocumentId != null &&
    (isIntakeAgentRunning(selectedDocumentId) ||
      selectedRun?.state === "uploading" ||
      selectedRun?.state === "extracting");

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

  React.useEffect(() => {
    if (!targetDocumentId) return;
    const match = runs.find(
      (run) => run.id === targetDocumentId || run.document?.id === targetDocumentId
    );
    if (match) setSelectedRunId(match.id);
  }, [targetDocumentId, runs]);

  React.useEffect(() => {
    agentActivityRef.current = {
      isRunningSpecFind,
      isRunningModelConfigure,
      rerunningFixtureId,
    };
  }, [isRunningSpecFind, isRunningModelConfigure, rerunningFixtureId]);

  function syncSpecFindQueueState() {
    setSpecFindQueuedIds([...specFindQueueRef.current]);
  }

  function setAgentActivityRef(patch: Partial<typeof agentActivityRef.current>) {
    agentActivityRef.current = { ...agentActivityRef.current, ...patch };
  }

  function isSpecFindAgentBusy() {
    return (
      agentActivityRef.current.isRunningSpecFind ||
      agentActivityRef.current.isRunningModelConfigure ||
      agentActivityRef.current.rerunningFixtureId !== null
    );
  }

  async function pumpSpecFindQueue() {
    if (specFindPumpActiveRef.current) return;
    specFindPumpActiveRef.current = true;
    try {
      while (specFindQueueRef.current.length > 0) {
        if (isSpecFindAgentBusy()) return;
        const fixtureId = specFindQueueRef.current.shift();
        if (!fixtureId) return;
        syncSpecFindQueueState();
        await executeFixtureSpecFind(fixtureId);
      }
    } finally {
      specFindPumpActiveRef.current = false;
      syncSpecFindQueueState();
      if (specFindQueueRef.current.length > 0 && !isSpecFindAgentBusy()) {
        void pumpSpecFindQueue();
      }
    }
  }

  function scheduleSpecFindQueuePump() {
    void pumpSpecFindQueue();
  }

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

  function handleFixtureUpdated(updated: FixtureSeed) {
    setRuns((current) =>
      current.map((run) => ({
        ...run,
        fixtures: run.fixtures.map((fixture) =>
          fixture.fixtureId === updated.fixtureId ? updated : fixture
        ),
      }))
    );
    notifyIntakeDocumentsChanged();
  }

  const activePipelineRun =
    runs.find((run) => run.state === "uploading" || run.state === "extracting") ?? null;

  const thinkingSteps = React.useMemo(() => {
    const pipelineOptions = { pipelineMode: "workbench" as const };
    if (agentRun) {
      return buildLeanExtractionThinkingSteps(
        agentRun.step,
        agentRun.status,
        agentRun.completedPhases,
        agentRun.leanSpecSearch,
        pipelineOptions
      );
    }
    if (activePipelineRun?.state === "uploading") {
      return buildLeanExtractionThinkingSteps("intake:classify", "running", [], null, pipelineOptions);
    }
    if (activePipelineRun?.state === "extracting") {
      return buildLeanExtractionThinkingSteps("intake:extract", "running", [], null, pipelineOptions);
    }
    if (isRunningSpecFind) {
      return buildLeanExtractionThinkingSteps("spec-find:plan", "running", ["intake"], null, pipelineOptions);
    }
    if (isRunningModelConfigure) {
      return buildLeanExtractionThinkingSteps(
        "model-configure:parse",
        "running",
        ["intake", "spec-find"],
        null,
        pipelineOptions
      );
    }
    return [];
  }, [agentRun, activePipelineRun?.state, isRunningSpecFind, isRunningModelConfigure]);

  const isPipelineRunning =
    agentRun?.status === "running" ||
    isRunningSpecFind ||
    isRunningModelConfigure ||
    Boolean(activePipelineRun);

  const recentProjects = React.useMemo(
    () =>
      runs
        .filter((run) => run.document?.id)
        .slice(0, 5)
        .map((run) => ({
          document: run.document!,
          title: run.document!.projectName?.trim() || run.document!.filename,
          fixtureCount: run.fixtures.length,
        })),
    [runs]
  );

  const showThinkingInsteadOfGrid =
    activePipelineRun?.state === "uploading" ||
    activePipelineRun?.state === "extracting";

  const showIntakeEmptyState =
    showIntakeHome && !isLoadingHistory && !showThinkingInsteadOfGrid && !isPipelineRunning;

  const displayThinkingSteps =
    thinkingSteps.length > 0
      ? thinkingSteps
      : isPipelineRunning
        ? buildLeanExtractionThinkingSteps("intake:extract", "running", [], null, {
            pipelineMode: "workbench",
          })
        : [];

  const loadSeqRef = React.useRef(0);
  const uploadInFlightRef = React.useRef(false);

  const mergeRunsFromServer = React.useCallback(
    (current: UploadRun[], history: ExtractionResult[]): UploadRun[] => {
      const hydratedRuns = history.map((item) => ({
        id: item.document.id,
        fileName: item.document.filename,
        document: item.document,
        fixtures: item.fixtures,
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
          merged.push({ ...serverRun, state: "extracting" });
          continue;
        }
        if (
          localMatch &&
          localMatch.fixtures.length > serverRun.fixtures.length
        ) {
          merged.push({
            ...serverRun,
            fixtures: localMatch.fixtures,
            warnings: localMatch.warnings.length > 0 ? localMatch.warnings : serverRun.warnings,
            state: localMatch.state,
          });
          continue;
        }
        merged.push(serverRun);
      }

      return merged;
    },
    []
  );

  const hydrateAgentResults = React.useCallback(async (documentId: string) => {
    try {
      const response = await fetch(
        `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/agent-results`,
        { cache: "no-store" }
      );
      if (!response.ok) return;
      const payload = await readJson<{
        specFindResults?: SpecFindResult[];
        modelConfigureResults?: ResolvedFixture[];
      }>(response);
      setSpecFindResults((current) =>
        mergeSpecFindResults(current, payload.specFindResults ?? [])
      );
      setSearchResults((current) =>
        mergeSearchResults(current, payload.modelConfigureResults ?? [])
      );
    } catch {
      // Ignore hydration failures; user can re-run spec find.
    }
  }, []);

  const refreshRunsFromServer = React.useCallback(async () => {
    if (uploadInFlightRef.current) return;
    const seq = ++loadSeqRef.current;
    setIsLoadingHistory(true);
    try {
      const response = await fetch("/api/fixture-intake/documents", { cache: "no-store" });
      const history = await readJson<ExtractionResult[]>(response);
      if (seq !== loadSeqRef.current) return;
      setRuns((current) => mergeRunsFromServer(current, history));
      const urlDocumentId = new URLSearchParams(window.location.search).get("documentId");
      setSelectedRunId((current) => {
        if (current) return current;
        const hydratedRuns = mergeRunsFromServer([], history);
        const initialRun =
          hydratedRuns.find(
            (run) => run.id === urlDocumentId || run.document?.id === urlDocumentId
          ) ?? hydratedRuns[0] ?? null;
        return initialRun?.id ?? null;
      });
      setSelectedFixtureId((current) => {
        if (current) return current;
        const hydratedRuns = mergeRunsFromServer([], history);
        const urlDocumentId = new URLSearchParams(window.location.search).get("documentId");
        const initialRun =
          hydratedRuns.find(
            (run) => run.id === urlDocumentId || run.document?.id === urlDocumentId
          ) ?? hydratedRuns[0] ?? null;
        return initialRun?.fixtures[0]?.fixtureId ?? null;
      });
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      const message = error instanceof Error ? error.message : "Could not load intake history.";
      setTaskMessage(message);
    } finally {
      if (seq === loadSeqRef.current) setIsLoadingHistory(false);
    }
  }, [mergeRunsFromServer]);

  React.useEffect(() => {
    const documentId = targetDocumentId ?? selectedRun?.document?.id ?? null;
    if (!documentId || isLoadingHistory) return;
    void hydrateAgentResults(documentId);
  }, [targetDocumentId, selectedRun?.document?.id, isLoadingHistory, hydrateAgentResults]);

  React.useEffect(() => {
    void refreshRunsFromServer();
    return subscribeIntakeDocumentsChanged(() => {
      void refreshRunsFromServer();
    });
  }, [refreshRunsFromServer]);

  async function processUpload({ files, projectName }: IntakeUploadPayload) {
    if (files.length === 0) return;

    uploadInFlightRef.current = true;

    try {
      for (const file of files) {
        const localId = crypto.randomUUID();
      router.replace(pathname, { scroll: false });
      setSearchResults([]);
      setTaskMessage(null);
      setRuns((current) => [
        ...current,
        {
          id: localId,
          fileName: file.name,
          document: null,
          fixtures: [],
          warnings: [],
          state: "uploading",
          error: null,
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
                }
              : run
          )
        );
        setSelectedRunId(extracted.document.id);
        setSelectedFixtureId((current) => current ?? extracted.fixtures[0]?.fixtureId ?? null);
        router.replace(
          `/intake?documentId=${encodeURIComponent(extracted.document.id)}`,
          { scroll: false }
        );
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
    } finally {
      uploadInFlightRef.current = false;
      notifyIntakeDocumentsChanged();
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
      loadSeqRef.current += 1;
      setRuns((current) =>
        current.map((run) =>
          run.id === documentId || run.document?.id === documentId
            ? {
                ...run,
                id: extracted.document.id,
                document: extracted.document,
                fixtures: extracted.fixtures,
                warnings: extracted.warnings ?? [],
                state: "complete",
                error: null,
              }
            : run
        )
      );
      setSelectedRunId(extracted.document.id);
      setSelectedFixtureId(extracted.fixtures[0]?.fixtureId ?? null);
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
      notifyIntakeDocumentsChanged();
    }
  }

  async function runSpecFindForFixtures(
    targetFixtures: FixtureSeed[],
    options: { trackAgentRun?: boolean } = {}
  ) {
    const trackAgentRun = options.trackAgentRun ?? false;
    const fixtureIds = targetFixtures.map((fixture) => fixture.fixtureId);
    const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;

    if (trackAgentRun) {
      if (searchDocumentId) notifyIntakeAgentStarted(searchDocumentId);
      setAgentRun({
        mode: "spec-find",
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

    const response = await fetch("/api/fixture-intake/spec-find/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fixtureIds,
        fixtureSeeds: targetFixtures,
      }),
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }
    if (!response.body) {
      throw new Error("Spec find stream did not start.");
    }

    const payload = await consumeAgentStream(response.body, (progress) => {
      if (progress.result) {
        setSpecFindResults((current) => mergeSpecFindResults(current, [progress.result!]));
      }
      if (!trackAgentRun) return;
      setAgentRun({
        mode: "spec-find",
        step: progress.step,
        status: "running",
        completedPhases: progress.completedPhases,
        leanSpecSearch: progress.leanSpecSearch,
        runComplete: false,
      });
    });

    setSpecFindResults((current) => mergeSpecFindResults(current, payload.results as SpecFindResult[]));

    if (trackAgentRun) {
      setTaskMessage(null);
      setAgentRun({
        mode: "spec-find",
        step: "done:ready",
        status: "succeeded",
        completedPhases: ["intake", "spec-find"],
        leanSpecSearch: payload.finalProgress,
        runComplete: true,
      });
    }

    return payload;
  }

  async function runModelConfigureForFixtures(
    targetFixtures: FixtureSeed[],
    options: { trackAgentRun?: boolean; specFindResults?: SpecFindResult[] } = {}
  ) {
    const trackAgentRun = options.trackAgentRun ?? false;
    const fixtureIds = targetFixtures.map((fixture) => fixture.fixtureId);
    const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;
    const sourceSpecFind = options.specFindResults ?? specFindResults;
    const relevantSpecFind = sourceSpecFind.filter((result) =>
      fixtureIds.includes(result.fixtureId)
    );

    if (trackAgentRun) {
      if (searchDocumentId) notifyIntakeAgentStarted(searchDocumentId);
      setAgentRun({
        mode: "model-configure",
        step: "model-configure:parse",
        status: "running",
        completedPhases: ["intake", "spec-find"],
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

    const response = await fetch("/api/fixture-intake/model-configure/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fixtureIds,
        fixtureSeeds: targetFixtures,
        specFindResults: relevantSpecFind,
      }),
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }
    if (!response.body) {
      throw new Error("Model configure stream did not start.");
    }

    const payload = await consumeAgentStream(response.body, (progress) => {
      if (!trackAgentRun) return;
      setAgentRun({
        mode: "model-configure",
        step: progress.step,
        status: "running",
        completedPhases: progress.completedPhases,
        leanSpecSearch: progress.leanSpecSearch,
        runComplete: false,
      });
    });

    setSearchResults((current) =>
      mergeSearchResults(current, payload.results as ResolvedFixture[])
    );

    if (trackAgentRun) {
      setTaskMessage(null);
      setAgentRun({
        mode: "model-configure",
        step: "done:ready",
        status: "succeeded",
        completedPhases: ["intake", "spec-find", "model-configure"],
        leanSpecSearch: payload.finalProgress,
        runComplete: true,
      });
    }

    return payload;
  }

  async function executeFixtureSpecFind(fixtureId: string) {
    const fixture = fixtures.find((item) => item.fixtureId === fixtureId);
    if (!fixture) {
      setTaskMessage("Fixture not found in the current upload.");
      return;
    }
    if (!searchableFixtures.includes(fixture)) {
      setTaskMessage(
        `${fixture.tag?.trim() || fixtureId} needs a tag plus manufacturer, model, or description before spec find can run.`
      );
      return;
    }

    setTaskMessage(null);
    setRerunningFixtureId(fixtureId);
    setRerunningAgent("spec-find");
    setAgentActivityRef({ rerunningFixtureId: fixtureId });

    try {
      await runSpecFindForFixtures([fixture]);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not rerun spec find for this fixture.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setRerunningFixtureId(null);
      setRerunningAgent(null);
      setAgentActivityRef({ rerunningFixtureId: null });
      scheduleSpecFindQueuePump();
    }
  }

  async function requestFixtureSpecFind(fixtureId: string) {
    const fixture = fixtures.find((item) => item.fixtureId === fixtureId);
    if (!fixture) {
      setTaskMessage("Fixture not found in the current upload.");
      return;
    }
    if (!searchableFixtures.includes(fixture)) {
      setTaskMessage(
        `${fixture.tag?.trim() || fixtureId} needs a tag plus manufacturer, model, or description before spec find can run.`
      );
      return;
    }
    if (rerunningFixtureId === fixtureId && rerunningAgent === "spec-find") return;
    if (specFindQueueRef.current.includes(fixtureId)) return;

    if (isSpecFindAgentBusy()) {
      specFindQueueRef.current.push(fixtureId);
      syncSpecFindQueueState();
      return;
    }

    await executeFixtureSpecFind(fixtureId);
  }

  async function rerunFixtureModelConfigure(fixtureId: string) {
    const fixture = fixtures.find((item) => item.fixtureId === fixtureId);
    const specFind = specFindResults.find((result) => result.fixtureId === fixtureId);
    if (!fixture || !specFind) {
      setTaskMessage("Run Find spec sheets for this fixture first.");
      return;
    }
    if (!isSpecFindReadyForModelConfigure(specFind)) {
      setTaskMessage("Spec find did not locate enough OEM evidence to determine an order code.");
      return;
    }

    setTaskMessage(null);
    setRerunningFixtureId(fixtureId);
    setRerunningAgent("model-configure");
    setAgentActivityRef({ rerunningFixtureId: fixtureId });

    try {
      await runModelConfigureForFixtures([fixture]);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not rerun model configure for this fixture.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setRerunningFixtureId(null);
      setRerunningAgent(null);
      setAgentActivityRef({ rerunningFixtureId: null });
      scheduleSpecFindQueuePump();
    }
  }

  async function runSpecFindBatch() {
    setTaskMessage(null);
    setIsRunningSpecFind(true);
    setAgentActivityRef({ isRunningSpecFind: true });

    try {
      await runSpecFindForFixtures(specFindTargetFixtures, { trackAgentRun: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not find spec sheets.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setIsRunningSpecFind(false);
      setAgentActivityRef({ isRunningSpecFind: false });
      const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;
      if (searchDocumentId) notifyIntakeAgentStopped(searchDocumentId);
      scheduleSpecFindQueuePump();
    }
  }

  async function runModelConfigureBatch() {
    setTaskMessage(null);
    setIsRunningModelConfigure(true);
    setAgentActivityRef({ isRunningModelConfigure: true });

    try {
      await runModelConfigureForFixtures(modelConfigureTargetFixtures, { trackAgentRun: true });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not determine order codes.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setIsRunningModelConfigure(false);
      setAgentActivityRef({ isRunningModelConfigure: false });
      const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;
      if (searchDocumentId) notifyIntakeAgentStopped(searchDocumentId);
      scheduleSpecFindQueuePump();
    }
  }

  async function runAiRefreshForSelected() {
    if (selectedSearchableFixtures.length === 0) return;

    setTaskMessage(null);
    setIsRunningSpecFind(true);
    setAgentActivityRef({ isRunningSpecFind: true });

    const searchDocumentId = selectedRun?.document?.id ?? selectedRunKey;

    try {
      const specPayload = await runSpecFindForFixtures(selectedSearchableFixtures, {
        trackAgentRun: true,
      });
      const specResults = (specPayload.results ?? []) as SpecFindResult[];
      const modelTargets = selectedSearchableFixtures.filter((fixture) => {
        const specFind = specResults.find((result) => result.fixtureId === fixture.fixtureId);
        return specFind != null && isSpecFindReadyForModelConfigure(specFind);
      });

      setIsRunningSpecFind(false);
      setAgentActivityRef({ isRunningSpecFind: false });

      if (modelTargets.length > 0) {
        setIsRunningModelConfigure(true);
        setAgentActivityRef({ isRunningModelConfigure: true });
        await runModelConfigureForFixtures(modelTargets, {
          trackAgentRun: true,
          specFindResults: specResults,
        });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not refresh selected fixtures.";
      setTaskMessage(message);
      setAgentRun((current) =>
        current ? { ...current, status: "failed", runComplete: true } : null
      );
    } finally {
      setIsRunningSpecFind(false);
      setIsRunningModelConfigure(false);
      setAgentActivityRef({ isRunningSpecFind: false, isRunningModelConfigure: false });
      if (searchDocumentId) notifyIntakeAgentStopped(searchDocumentId);
      scheduleSpecFindQueuePump();
    }
  }

  function toggleFixtureSelection(fixtureId: string, checked: boolean) {
    setSelectedFixtureIds((current) => {
      const next = new Set(current);
      if (checked) next.add(fixtureId);
      else next.delete(fixtureId);
      return next;
    });
  }

  function toggleSelectAllSearchable(checked: boolean) {
    setSelectedFixtureIds(
      checked ? new Set(searchableFixtures.map((fixture) => fixture.fixtureId)) : new Set()
    );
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

  function retryFromTaskMessage() {
    if (agentRun?.mode === "extract" && selectedRun?.document?.id) {
      void extractExistingDocument(selectedRun.document.id);
      return;
    }
    if (specFindTargetFixtures.length > 0) {
      void runSpecFindBatch();
    }
  }

  function taskMessageActions(): ErrorStateAction[] {
    if (isPipelineRunning || isRunningSpecFind || isRunningModelConfigure) return [];
    if (agentRun?.mode === "extract" && selectedRun?.document?.id) {
      return [{ label: "Retry extraction", onClick: retryFromTaskMessage, variant: "default" }];
    }
    if (agentRun?.mode === "spec-find" && specFindTargetFixtures.length > 0) {
      return [{ label: "Retry spec find", onClick: retryFromTaskMessage, variant: "default" }];
    }
    if (agentRun?.mode === "model-configure" && modelConfigureTargetFixtures.length > 0) {
      return [
        { label: "Retry model configure", onClick: retryFromTaskMessage, variant: "default" },
      ];
    }
    if (specFindTargetFixtures.length > 0) {
      return [{ label: "Retry spec find", onClick: retryFromTaskMessage, variant: "default" }];
    }
    return [];
  }

  const isAgentBusy =
    isRunningSpecFind || isRunningModelConfigure || rerunningFixtureId !== null;
  const selectedIsSpecFindRunning =
    selectedFixture != null &&
    rerunningFixtureId === selectedFixture.fixtureId &&
    rerunningAgent === "spec-find";
  const selectedIsSpecFindQueued =
    selectedFixture != null && specFindQueuedIds.includes(selectedFixture.fixtureId);
  const selectedCanRequestSpecFind =
    selectedFixture != null &&
    searchableFixtures.includes(selectedFixture) &&
    !selectedIsSpecFindRunning &&
    !selectedIsSpecFindQueued;
  const runningSpecFindFixtureIds = React.useMemo(() => {
    const ids = new Set<string>();
    if (rerunningFixtureId && rerunningAgent === "spec-find") {
      ids.add(rerunningFixtureId);
    }
    if (isRunningSpecFind) {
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
    }
    return ids;
  }, [
    rerunningFixtureId,
    rerunningAgent,
    isRunningSpecFind,
    specFindTargetFixtures,
    agentRun?.leanSpecSearch,
    specFindResults,
  ]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
      {showThinkingInsteadOfGrid ? (
        <div className="flex min-h-[min(560px,calc(100dvh-14rem))] flex-1 flex-col py-6">
          <div className="w-full">
            <FixtureExtractionThinkingSteps
              steps={displayThinkingSteps}
              runComplete={false}
              defaultExpanded
              ariaLabel={
                agentRun?.mode === "extract"
                  ? "Document intake progress"
                  : agentRun?.mode === "spec-find"
                    ? "Spec find progress"
                    : "Model configure progress"
              }
              completeMessage={
                agentRun?.mode === "extract"
                  ? extractCompleteMessage
                  : agentRun?.mode === "spec-find"
                    ? "Spec sheets located"
                    : "Order codes determined"
              }
            />
            {taskMessage ? (
              <div className="mt-3">
                <ErrorState
                  variant="banner"
                  tone={taskMessageTone}
                  title={taskMessageTitle}
                  description={taskMessage}
                  actions={taskMessageActions()}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : isLoadingHistory && showIntakeHome ? (
        <div className="flex min-h-[min(560px,calc(100dvh-14rem))] flex-1 items-center justify-center">
          <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : showIntakeEmptyState ? (
        <FixtureIntakeEmptyState
          busy={Boolean(activePipelineRun)}
          recentProjects={recentProjects}
        />
      ) : (
        <>
          {taskMessage ? (
            <ErrorState
              variant="banner"
              tone={taskMessageTone}
              title={taskMessageTitle}
              description={taskMessage}
              actions={taskMessageActions()}
            />
          ) : null}

          <div
            className={cn(
              "grid min-h-0 flex-1 max-xl:overflow-y-auto",
              isDetailOpen
                ? "gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] xl:gap-0 xl:overflow-hidden"
                : "gap-4 overflow-hidden xl:grid-cols-[minmax(0,1fr)]"
            )}
          >
            <Card
              className={cn(
                "flex h-fit min-w-0 flex-col gap-0 self-start overflow-hidden rounded-none bg-transparent py-0 shadow-none ring-0",
                isDetailOpen && "xl:pr-4"
              )}
            >
              <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 px-0 pt-3 pb-5">
                <div className="min-w-0 space-y-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <IntakeDocumentStatusIndicator
                      document={selectedRun?.document}
                      fixtureCount={fixtures.length}
                      isAgentRunning={isSelectedDocumentAgentRunning}
                    />
                    <CardTitle className="min-w-0 flex-1 truncate text-lg leading-none">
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
                <CardAction>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {fixtures.length > 0 ? (
                      <FixtureSeedsColumnVisibilityMenu
                        columnVisibility={fixtureSeedColumnVisibility}
                        onColumnVisibilityChange={setFixtureSeedColumnVisibility}
                        showQuantityColumn={fixtures.some((fixture) => fixture.quantity != null)}
                      />
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={modelConfigureTargetFixtures.length === 0 || isAgentBusy}
                      onClick={() => void runModelConfigureBatch()}
                    >
                      {isRunningModelConfigure ? (
                        <Loader2Icon className="animate-spin" />
                      ) : (
                        <SparklesIcon />
                      )}
                      {isRunningModelConfigure
                        ? "Determining order codes..."
                        : `Determine order codes${modelConfigureTargetFixtures.length ? ` (${modelConfigureTargetFixtures.length})` : ""}`}
                    </Button>
                    {selectedSearchableFixtures.length > 0 ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isAgentBusy}
                        onClick={() => void runAiRefreshForSelected()}
                      >
                        {isRunningSpecFind || isRunningModelConfigure ? (
                          <Loader2Icon className="animate-spin" />
                        ) : (
                          <SparklesIcon />
                        )}
                        Get spec sheet{selectedSearchableFixtures.length === 1 ? "" : "s"}
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={toggleDetails}
                      aria-label={isDetailOpen ? "Close details" : "Open details"}
                    >
                      {isDetailOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
                    </Button>
                  </div>
                </CardAction>
              </CardHeader>
              <CardContent className="h-fit overflow-hidden rounded-md border p-0">
              <FixtureSeedsTable
                fixtures={fixtures}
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
                onToggleSelectAllSearchable={toggleSelectAllSearchable}
                searchableCount={searchableFixtures.length}
                onSelect={setSelectedFixtureId}
                specFindResults={specFindResults}
                searchResults={searchResults}
                runningSpecFindFixtureIds={runningSpecFindFixtureIds}
                queuedSpecFindFixtureIds={specFindQueuedIds}
                columnVisibility={fixtureSeedColumnVisibility}
                onColumnVisibilityChange={setFixtureSeedColumnVisibility}
              />
              </CardContent>
            </Card>

            {isDetailOpen ? (
              <div className="flex min-h-0 min-w-0 flex-col max-xl:pt-4 xl:pl-4 xl:overflow-hidden">
              <FixtureDetail
                fixture={selectedFixture}
                documentId={selectedRun?.document?.id ?? null}
                sourceDocument={selectedRun?.document ?? null}
                completedWithoutFixtures={completedWithoutFixtures}
                specFindResult={
                  selectedFixture
                    ? (specFindResults.find((result) => result.fixtureId === selectedFixture.fixtureId) ??
                      null)
                    : null
                }
                specSearchResult={
                  selectedFixture
                    ? (searchResults.find((result) => result.fixtureId === selectedFixture.fixtureId) ??
                      null)
                    : null
                }
                hasSpecFindResults={specFindResults.length > 0}
                hasSpecSearchResults={searchResults.length > 0}
                isRerunning={
                  selectedFixture != null && rerunningFixtureId === selectedFixture.fixtureId
                }
                rerunningAgent={rerunningAgent}
                canRequestSpecFind={selectedCanRequestSpecFind}
                isSpecFindQueued={selectedIsSpecFindQueued}
                isSpecFindRunning={selectedIsSpecFindRunning}
                canRerunModelConfigure={
                  selectedFixture != null &&
                  specFindResults.some(
                    (result) =>
                      result.fixtureId === selectedFixture.fixtureId &&
                      isSpecFindReadyForModelConfigure(result)
                  ) &&
                  !isAgentBusy
                }
                onRerunSpecFind={() => {
                  if (!selectedFixture) return;
                  void requestFixtureSpecFind(selectedFixture.fixtureId);
                }}
                onRerunModelConfigure={() => {
                  if (!selectedFixture) return;
                  void rerunFixtureModelConfigure(selectedFixture.fixtureId);
                }}
                onFixtureUpdated={handleFixtureUpdated}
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
              </div>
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

function FixtureDetail({
  fixture,
  documentId,
  sourceDocument,
  completedWithoutFixtures,
  specFindResult,
  specSearchResult,
  hasSpecFindResults,
  hasSpecSearchResults,
  isRerunning,
  rerunningAgent,
  canRequestSpecFind,
  isSpecFindQueued,
  isSpecFindRunning,
  canRerunModelConfigure,
  onRerunSpecFind,
  onRerunModelConfigure,
  onFixtureUpdated,
  orderCodeSelections,
  onOrderCodeSelectionChange,
}: {
  fixture: FixtureSeed | null;
  documentId: string | null;
  sourceDocument: IntakeDocument | null;
  completedWithoutFixtures: boolean;
  specFindResult: SpecFindResult | null;
  specSearchResult: ResolvedFixture | null;
  hasSpecFindResults: boolean;
  hasSpecSearchResults: boolean;
  isRerunning: boolean;
  rerunningAgent: "spec-find" | "model-configure" | null;
  canRequestSpecFind: boolean;
  isSpecFindQueued: boolean;
  isSpecFindRunning: boolean;
  canRerunModelConfigure: boolean;
  onRerunSpecFind: () => void;
  onRerunModelConfigure: () => void;
  onFixtureUpdated: (fixture: FixtureSeed) => void;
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
      <Card className="flex min-h-0 min-w-0 flex-col gap-0 overflow-hidden rounded-none bg-transparent py-0 shadow-none ring-0">
        <CardContent className="min-h-0 flex-1 overflow-y-auto px-0 py-8 text-sm text-muted-foreground">
          {completedWithoutFixtures
            ? "No extracted fixture evidence is available for this upload."
            : "Select a fixture to inspect source evidence."}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="flex min-h-0 min-w-0 flex-col gap-0 overflow-hidden rounded-none bg-transparent py-0 shadow-none ring-0">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 px-0 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle className="text-lg font-semibold leading-none">{fixture.tag || "Untitled fixture"}</CardTitle>
        </div>
        <CardAction>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!canRequestSpecFind}
              onClick={onRerunSpecFind}
            >
              {isSpecFindRunning ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <SparklesIcon />
              )}
              {isSpecFindQueued ? "Queued" : "Get spec sheet"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canRerunModelConfigure}
              onClick={onRerunModelConfigure}
            >
              {isRerunning && rerunningAgent === "model-configure" ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <SparklesIcon />
              )}
              Order code
            </Button>
          </div>
        </CardAction>
      </CardHeader>

      <Tabs defaultValue="pdf-extract" className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 pt-3">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="pdf-extract">PDF extract</TabsTrigger>
            <TabsTrigger value="web-search">Web search</TabsTrigger>
            <TabsTrigger value="files">Files</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent
          value="pdf-extract"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 data-[inactive]:hidden"
        >
          {fixture.scheduleProductImageFileId ? (
            <ScheduleProductImagePreview
              fixtureId={fixture.fixtureId}
              fileId={fixture.scheduleProductImageFileId}
              tag={fixture.tag}
            />
          ) : sourceDocument?.status === "extracted" ? (
            <p className="mb-3 text-xs text-muted-foreground">
              No product photo was extracted from this schedule. Re-run extract to pull TYPE-column
              images from the PDF.
            </p>
          ) : null}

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
                    fixtureId={fixture.fixtureId}
                    page={page}
                    fields={canonicalScheduleFieldsForFixture(fixture, page)}
                    onSaved={onFixtureUpdated}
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
              <CanonicalScheduleFields
                fixtureId={fixture.fixtureId}
                fields={canonicalScheduleFieldsForFixture(fixture)}
                onSaved={onFixtureUpdated}
              />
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
          {isRerunning ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              {rerunningAgent === "model-configure"
                ? "Determining order code from OEM ordering guide…"
                : "Finding OEM spec sheet… this can take up to a minute when the manufacturer site is bot-protected."}
            </div>
          ) : specFindResult ? (
            <div className="space-y-4">
              <SpecFindDetail result={specFindResult} />
              {specSearchResult ? (
                <SpecSearchDetail
                  result={specSearchResult}
                  scheduleAttributes={scheduleAttributesFromFixture(fixture)}
                  orderCodeSelections={orderCodeSelections}
                  onOrderCodeSelectionChange={onOrderCodeSelectionChange}
                />
              ) : isSpecFindReadyForModelConfigure(specFindResult) ? (
                <p className="text-xs text-muted-foreground">
                  Spec sheet located. Run Determine order codes to build the OEM catalog number.
                </p>
              ) : null}
            </div>
          ) : hasSpecFindResults ? (
            <p className="text-xs text-muted-foreground">No spec find result for this fixture.</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Run Find spec sheets to locate the OEM spec PDF for this fixture.
            </p>
          )}
          {hasSpecSearchResults && !specSearchResult && specFindResult ? (
            <p className="mt-3 text-xs text-muted-foreground">
              Order code has not been determined for this fixture yet.
            </p>
          ) : null}
        </TabsContent>

        <TabsContent
          value="files"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 data-[inactive]:hidden"
        >
          <FixtureFilesTab
            fixtureId={fixture.fixtureId}
            sourceDocument={sourceDocument}
            specFindResult={specFindResult}
          />
        </TabsContent>
      </Tabs>
    </Card>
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

function evidenceValuesForHighlightFetch(
  evidence: FixtureSeed["sourceEvidence"],
  page: number
): string[] {
  const values = new Set<string>();
  for (const item of evidence) {
    if (item.page !== page) continue;
    if (item.fieldName === "tag") continue;
    const value = item.value?.trim();
    if (value && value.length >= 2) values.add(value);
  }
  return [...values];
}

function ExtractedFieldsList({ items }: { items: FixtureSeed["sourceEvidence"] }) {
  if (items.length === 0) return null;

  return (
    <ul className="space-y-1.5 rounded-md border p-2">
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

function ScheduleProductImagePreview({
  fixtureId,
  fileId,
  tag,
}: {
  fixtureId: string;
  fileId: string;
  tag: string | null;
}) {
  const src = `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(fixtureId)}/files/${fileId}`;
  const [enlargedOpen, setEnlargedOpen] = React.useState(false);
  const [loadFailed, setLoadFailed] = React.useState(false);

  if (loadFailed) {
    return (
      <p className="mb-3 text-xs text-muted-foreground">
        Schedule product image could not be loaded. Re-run extract to refresh images.
      </p>
    );
  }

  return (
    <>
      <figure className="mb-3 overflow-hidden rounded-md border">
        <figcaption className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">
          Product image from schedule{tag ? ` · ${tag}` : ""}
        </figcaption>
        <button
          type="button"
          onClick={() => setEnlargedOpen(true)}
          className="relative block w-full max-w-[220px] cursor-zoom-in p-3 text-left transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Enlarge schedule product image"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={tag ? `Product photo for ${tag}` : "Product photo from schedule"}
            className="mx-auto max-h-40 w-auto object-contain"
            onError={() => setLoadFailed(true)}
          />
        </button>
      </figure>

      <Dialog open={enlargedOpen} onOpenChange={setEnlargedOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Schedule product image{tag ? ` · ${tag}` : ""}</DialogTitle>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={tag ? `Product photo for ${tag}` : "Product photo from schedule"}
            className="mx-auto max-h-[70vh] w-auto object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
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
  const evidenceValues = React.useMemo(
    () => evidenceValuesForHighlightFetch(sourceEvidence, page),
    [sourceEvidence, page]
  );
  const [highlights, setHighlights] = React.useState(storedHighlights);
  const [enlargedOpen, setEnlargedOpen] = React.useState(false);
  const previewSrc = `/api/fixture-intake/documents/${documentId}/pages/${page}/preview`;
  const enlargedSrc = `${previewSrc}?size=large`;

  React.useEffect(() => {
    if (!tag) {
      setHighlights([]);
      return;
    }

    const tagValue = tag;
    let cancelled = false;
    async function loadRegionHighlight() {
      try {
        const params = new URLSearchParams({ tag: tagValue });
        for (const value of evidenceValues) {
          params.append("value", value);
        }
        const response = await fetch(
          `/api/fixture-intake/documents/${documentId}/pages/${page}/highlights?${params.toString()}`,
          { cache: "no-store" }
        );
        if (!response.ok || cancelled) {
          if (!cancelled) setHighlights(storedHighlights);
          return;
        }
        const payload = (await response.json()) as { highlights?: EvidenceHighlight[] };
        if (!cancelled) {
          setHighlights(payload.highlights?.length ? payload.highlights : storedHighlights);
        }
      } catch {
        if (!cancelled) setHighlights(storedHighlights);
      }
    }

    void loadRegionHighlight();
    return () => {
      cancelled = true;
    };
  }, [documentId, page, tag, storedHighlights, evidenceValues]);

  return (
    <>
      <figure className="overflow-hidden rounded-md border">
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
      </figure>

      <Dialog open={enlargedOpen} onOpenChange={setEnlargedOpen}>
        <DialogContent className="w-[min(96vw,1200px)] max-w-none sm:max-w-none gap-3 p-3">
          <DialogHeader className="pr-8">
            <DialogTitle>
              Page {page}
              {highlights.length > 0 ? " · highlighted source region" : null}
            </DialogTitle>
          </DialogHeader>
          <div className="h-[min(75vh,900px)] overflow-hidden rounded-md border">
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

function SpecSearchTracePanel({ result }: { result: ResolvedFixture }) {
  const [expanded, setExpanded] = React.useState(false);
  const summary = React.useMemo(() => summarizeSpecSearchTrace(result), [result]);

  if (result.searchAttempts.length === 0 && result.rejectedSources.length === 0) {
    return null;
  }

  return (
    <Alert className="mt-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <AlertTitle>Search trace</AlertTitle>
          <AlertDescription>{summary.failureHeadline}</AlertDescription>
          <AlertDescription>
            {summary.attemptCount} stage{summary.attemptCount === 1 ? "" : "s"}
            {summary.rejectedCount > 0
              ? ` · ${summary.rejectedCount} URL${summary.rejectedCount === 1 ? "" : "s"} rejected`
              : ""}
            {summary.openAiStages.length > 0
              ? ` · OpenAI: ${summary.openAiStages.map(formatSearchAttemptSource).join(", ")}`
              : ""}
          </AlertDescription>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Hide details" : "Show details"}
        </Button>
      </div>

      {expanded ? (
        <div className="mt-2 space-y-3 border-t pt-2">
          {summary.topCandidateUrls.length > 0 ? (
            <div>
              <p className="mb-1 text-xs font-medium text-foreground">Top URLs discovered</p>
              <ul className="max-h-32 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">
                {summary.topCandidateUrls.map((url) => (
                  <li key={url} className="break-all">
                    {url}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <p className="mb-1 text-xs font-medium text-foreground">Stages</p>
            <ul className="space-y-2 text-xs">
              {result.searchAttempts.map((attempt, index) => (
                <li key={`${attempt.source}-${index}`} className="rounded-md border px-2 py-1.5">
                  <p className="font-medium text-foreground">
                    {formatSearchAttemptSource(attempt.source)}
                    {attempt.success ? "" : " (no verified PDF)"}
                  </p>
                  {attempt.notes ? (
                    <p className="mt-0.5 text-muted-foreground">{attempt.notes}</p>
                  ) : null}
                  {searchAttemptResultUrls(attempt).length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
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
              <p className="mb-1 text-xs font-medium text-foreground">Rejected (wrong product family)</p>
              <ul className="space-y-0.5 text-xs text-muted-foreground">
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
    </Alert>
  );
}

function SpecFindDetail({ result }: { result: SpecFindResult }) {
  const specSheetUrl =
    result.status === "found" ? resolveSpecSheetDisplayUrl(result.specSheetUrl) : null;
  const specSheetHref =
    result.status === "found" ? specSheetOpenUrl(result.specSheetUrl) : null;

  return (
    <Card size="sm" className="py-3">
      <CardHeader className="border-0 pb-0">
        <CardTitle>Spec find</CardTitle>
      </CardHeader>
      <CardContent className="pt-3">
      <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Status</dt>
          <dd className="mt-1">
            <PhaseStatusBadge status={result.status} />
          </dd>
        </div>
        <Field label="Confidence" value={`${Math.round(result.confidence.score * 100)}%`} />
        <Field label="Manufacturer" value={result.manufacturer} />
        {specSheetHref ? (
          <div className="min-w-0 md:col-span-2 xl:col-span-1">
            <dt className="text-xs text-muted-foreground">OEM sources</dt>
            <dd className="mt-1 space-y-1 break-words text-sm">
              <div>
                <span className="text-xs text-muted-foreground">Spec sheet · </span>
                <a
                  href={specSheetHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Open spec sheet
                </a>
              </div>
              {specSheetUrl ? (
                <p className="break-all text-xs text-muted-foreground">{specSheetUrl}</p>
              ) : null}
            </dd>
          </div>
        ) : null}
      </dl>
      {result.searchAttempts.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Search trace</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {result.searchAttempts.slice(0, 8).map((attempt, index) => (
              <li key={`${attempt.query}-${index}`}>
                {formatSearchAttemptSource(attempt.source)} · {attempt.query.slice(0, 120)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      </CardContent>
    </Card>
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
  const specSheetUrl =
    result.status === "found" ? resolveSpecSheetDisplayUrl(result.specSheetUrl) : null;
  const specSheetHref =
    result.status === "found" ? specSheetOpenUrl(result.specSheetUrl) : null;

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
        {specSheetHref ? (
          <div className="min-w-0 md:col-span-2 xl:col-span-1">
            <dt className="text-xs text-muted-foreground">OEM sources</dt>
            <dd className="mt-1 space-y-1 break-words text-sm">
              <div>
                <span className="text-xs text-muted-foreground">Spec sheet · </span>
                <a
                  href={specSheetHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Open spec sheet
                </a>
              </div>
            </dd>
          </div>
        ) : null}
      </dl>

      {scheduleAttributes.length > 0 ? (
        <div className="mt-3 rounded-md border p-2">
          <p className="mb-2 text-xs font-medium text-foreground">Schedule evidence used</p>
          <ul className="space-y-1 text-xs text-foreground/85">
            {scheduleAttributes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.specSheetSegments.length > 0 || result.evidence.length > 0 ? (
        <div className="mt-3 rounded-md border p-2">
          <p className="mb-2 text-xs font-medium text-foreground">Spec sheet evidence</p>
          {specSheetHref ? (
            <p className="mb-2 text-xs text-muted-foreground">
              From{" "}
              <a
                href={specSheetHref}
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
                    <p className="text-xs text-foreground/90">{segment.token}</p>
                  ) : null}
                  <p className="text-xs leading-relaxed text-muted-foreground">{segment.reason}</p>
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
                    <p className="text-xs leading-relaxed text-muted-foreground">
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

  const variant =
    status === "confirmed"
      ? "default"
      : status === "inferred_from_valid_option"
        ? "secondary"
        : status === "conflict"
          ? "destructive"
          : "outline";

  return <Badge variant={variant}>{label}</Badge>;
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

function PhaseStatusBadge({ status }: { status: string }) {
  const variant =
    status === "found" ||
    status === "resolved" ||
    status === "ready_for_search" ||
    status === "approved_for_search"
      ? "default"
      : status === "partial" || status === "resolved_partial"
        ? "secondary"
        : status === "not_found" || status === "conflicting_data" || status === "error"
          ? "destructive"
          : "outline";
  const label =
    status === "pending"
      ? "Pending"
      : status.replaceAll("_", " ");
  return <Badge variant={variant}>{label}</Badge>;
}

async function readErrorMessage(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  if (body && typeof body === "object" && "error" in body) {
    return String((body as { error: unknown }).error);
  }
  return `Request failed (${response.status}).`;
}

async function consumeAgentStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (event: {
    step: string;
    completedPhases: string[];
    leanSpecSearch: FixtureScheduleLeanSpecSearchProgress;
    result?: SpecFindResult;
  }) => void
): Promise<{
  results: unknown[];
  search: unknown;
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
        });
      }

      if (event.type === "complete" && event.results && event.search) {
        return {
          results: event.results,
          search: event.search,
          finalProgress,
        };
      }
    }
  }

  throw new Error("Agent run ended before completion.");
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
