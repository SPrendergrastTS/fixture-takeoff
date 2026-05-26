"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2Icon, RotateCcwIcon } from "lucide-react";

import {
  abortExtractionAction,
  commitFixtureScheduleAction,
  getExtractionStatusAction,
  kickExtractionIfQueuedAction,
  retryExtractionAction,
} from "@/app/(app)/actions";
import {
  FixtureScheduleReviewTable,
  validateLinesForCommit,
  type FixtureScheduleReviewSortMode,
} from "@/components/drawings/fixture-schedule-review-table";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  FixtureScheduleLineDraft,
  FixtureScheduleLeanSpecSearchProgress,
  FixtureScheduleMfrEnrichProgress,
  FixtureSchedulePreviewV1,
} from "@/schemas/fixtureSchedule";
import { ExtractionProgressPanel } from "@/components/drawings/extraction-progress-panel";
import { IncompleteManufacturerLookupsPanel } from "@/components/drawings/incomplete-manufacturer-lookups-panel";
import {
  buildExtractionLoadingSteps,
  filterFixtureScheduleIssueWarnings,
  isExtractionThinkingComplete,
  isFixtureScheduleDraftPreview,
  isLeanPipelineExtractionStep,
  LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING,
  mergePreviewLinesPreservingEdits,
} from "@/schemas/fixtureSchedule";

const POLL_MS = 1500;

export function DrawingReviewClient({
  drawingUploadId,
  fileName,
  initialRunId,
  initialStatus,
  initialStep,
  initialPreview,
  initialErrorMessage,
  initialCommitted,
}: {
  drawingUploadId: string;
  fileName: string;
  initialRunId: string;
  initialStatus: string;
  initialStep: string | null;
  initialPreview: FixtureSchedulePreviewV1 | null;
  initialErrorMessage: string | null;
  initialCommitted: boolean;
}) {
  const router = useRouter();
  const [runId, setRunId] = React.useState(initialRunId);
  const [status, setStatus] = React.useState(initialStatus);
  const [step, setStep] = React.useState<string | null>(initialStep);
  const [preview, setPreview] = React.useState<FixtureSchedulePreviewV1 | null>(initialPreview);
  const [lines, setLines] = React.useState<FixtureScheduleLineDraft[]>(
    initialPreview?.lines ?? []
  );
  const [reviewSortMode, setReviewSortMode] =
    React.useState<FixtureScheduleReviewSortMode>("schedule");
  const [committed, setCommitted] = React.useState(initialCommitted);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(initialErrorMessage);
  const [saving, setSaving] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);
  const [aborting, setAborting] = React.useState(false);
  const [mfrEnrich, setMfrEnrich] = React.useState<FixtureScheduleMfrEnrichProgress | null>(
    null
  );
  const [leanSpecSearch, setLeanSpecSearch] =
    React.useState<FixtureScheduleLeanSpecSearchProgress | null>(null);
  const [completedTraceSteps, setCompletedTraceSteps] = React.useState<string[]>([]);

  const active = status === "queued" || status === "running";
  const leanPipelineActive =
    isLeanPipelineExtractionStep(step) ||
    completedTraceSteps.some((s) => s === "intake" || s === "spec-search") ||
    Boolean(leanSpecSearch?.tags.length);
  const thinkingSteps = React.useMemo(
    () =>
      buildExtractionLoadingSteps(
        step,
        status,
        completedTraceSteps,
        mfrEnrich,
        leanSpecSearch
      ),
    [step, status, completedTraceSteps, mfrEnrich, leanSpecSearch]
  );
  const phasesComplete = React.useMemo(
    () => isExtractionThinkingComplete(thinkingSteps, status),
    [thinkingSteps, status]
  );
  const resultsReady = status === "succeeded" || lines.length > 0;
  const needsStatusPoll =
    !committed &&
    status !== "failed" &&
    status !== "cancelled" &&
    (active || !resultsReady);
  const issueWarnings = React.useMemo(
    () => filterFixtureScheduleIssueWarnings(preview?.warnings ?? []),
    [preview?.warnings]
  );

  React.useEffect(() => {
    if (committed || status !== "queued") return;
    void kickExtractionIfQueuedAction(initialRunId);
  }, [committed, initialRunId, status]);

  React.useEffect(() => {
    if (committed) return;

    let cancelled = false;

    async function refresh() {
      const res = await getExtractionStatusAction(drawingUploadId);
      if (!res.ok || cancelled) return;
      setRunId(res.runId);
      setStatus(res.status);
      setStep(res.step);
      setMfrEnrich(res.mfrEnrich);
      setLeanSpecSearch(res.leanSpecSearch);
      setCompletedTraceSteps(res.completedTraceSteps);
      setErrorMessage(res.errorMessage);
      setCommitted(res.committed);
      if (res.preview) {
        const nextPreview = res.preview;
        setPreview(nextPreview);
        setLines((prev) => mergePreviewLinesPreservingEdits(prev, nextPreview.lines));
      }
    }

    void refresh();

    if (!needsStatusPoll) {
      return () => {
        cancelled = true;
      };
    }

    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [committed, drawingUploadId, needsStatusPoll]);

  React.useEffect(() => {
    if (preview?.lines && lines.length === 0) {
      setLines(preview.lines);
    }
  }, [preview, lines.length]);

  async function onRetryExtraction() {
    setRetrying(true);
    const res = await retryExtractionAction(runId);
    setRetrying(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setStatus("queued");
    setStep(null);
    setMfrEnrich(null);
    setLeanSpecSearch(null);
    setCompletedTraceSteps([]);
    setErrorMessage(null);
    setPreview(null);
    setLines([]);
    toast.success("Retrying extraction…");
    void kickExtractionIfQueuedAction(runId);
  }

  const showRetry =
    !committed && !active && (status === "succeeded" || status === "failed");

  React.useEffect(() => {
    if (committed || status !== "cancelled") return;
    router.replace("/");
  }, [committed, status, router]);

  async function onAbortExtraction() {
    setAborting(true);
    const res = await abortExtractionAction(runId);
    setAborting(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Extraction stopped.");
    router.replace("/");
  }

  function RetryExtractionButton({ className }: { className?: string }) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={className}
        disabled={retrying || saving}
        onClick={() => void onRetryExtraction()}
      >
        {retrying ? (
          <>
            <Loader2Icon className="mr-2 size-4 animate-spin" />
            Starting…
          </>
        ) : (
          <>
            <RotateCcwIcon className="mr-2 size-4" />
            Retry extraction
          </>
        )}
      </Button>
    );
  }

  async function onSave() {
    const err = validateLinesForCommit(lines);
    if (err) {
      toast.error(err);
      return;
    }
    setSaving(true);
    const res = await commitFixtureScheduleAction({
      extractionRunId: runId,
      lines,
      sortMode: reviewSortMode,
    });
    setSaving(false);
    if (res.ok) {
      toast.success(`Saved ${res.lineCount} fixture rows`);
      setCommitted(true);
      router.refresh();
    } else {
      toast.error(res.error);
    }
  }

  const showReviewTable = !committed && (status === "succeeded" || lines.length > 0);
  const draftPreview =
    active && lines.length > 0 && isFixtureScheduleDraftPreview(preview?.warnings);
  const leanSpecSearchDraft = Boolean(
    preview?.warnings?.includes(LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING)
  );
  const stuckFinalizing = active && !resultsReady && phasesComplete;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Review fixture schedule</h2>
        <p className="text-sm text-muted-foreground">{fileName}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {leanPipelineActive
            ? "Document Intake extracts schedule rows from your PDF, then Spec Searcher resolves OEM spec sheets per fixture."
            : "AI reads the lighting fixture schedule table from the PDF, maps columns (TYPE, MODEL, LOAD, etc.), and builds a complete takeoff for your review."}
        </p>
      </div>

      {!committed && active ? (
        <ExtractionProgressPanel
          active={active}
          status={status}
          thinkingSteps={thinkingSteps}
          mfrEnrich={mfrEnrich}
          leanPipelineActive={leanPipelineActive}
          pipelineStep={step}
          aborting={aborting}
          runComplete={resultsReady}
          resultsReady={resultsReady}
          onAbort={() => void onAbortExtraction()}
        />
      ) : null}

      {committed ? (
        <Card>
          <CardHeader>
            <CardTitle>Committed</CardTitle>
            <CardDescription>
              This drawing&apos;s fixture schedule has been saved to the database.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button nativeButton={false} render={<Link href="/" />}>Upload another</Button>
          </CardContent>
        </Card>
      ) : null}

      {stuckFinalizing ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
          <p className="font-medium text-foreground">Still finalizing results…</p>
          <p className="mt-1 text-muted-foreground">
            All extraction steps finished but the schedule preview has not loaded yet. This usually
            takes a few seconds — use Stop if it stays stuck.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            disabled={aborting}
            onClick={() => void onAbortExtraction()}
          >
            {aborting ? (
              <>
                <Loader2Icon className="mr-2 size-4 animate-spin" />
                Stopping…
              </>
            ) : (
              "Stop extraction"
            )}
          </Button>
        </div>
      ) : null}

      {draftPreview ? (
        <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
          <p className="font-medium text-foreground">
            {leanSpecSearchDraft ? "Draft schedule from intake" : "Draft schedule ready"}
          </p>
          <p className="mt-1 text-muted-foreground">
            {leanSpecSearchDraft
              ? "Rows below are from the Document Intake agent. Spec Searcher is filling OEM links and resolved models as each fixture completes."
              : "Rows are available below while manufacturer verification and final cleanup continue. Manufacturer columns will fill in as lookups complete."}
          </p>
        </div>
      ) : null}

      {status === "failed" ? (
        <div className="flex justify-center py-4">
          <ErrorState
            variant="page"
            title="Extraction failed"
            description={errorMessage ?? "Unknown error"}
            actions={
              showRetry
                ? [
                    {
                      label: retrying ? "Starting…" : "Retry extraction",
                      onClick: () => void onRetryExtraction(),
                      variant: "default",
                    },
                  ]
                : []
            }
          />
        </div>
      ) : null}

      {issueWarnings.length > 0 ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
          <p className="font-medium">Extraction notes</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900/90 dark:text-amber-100/90">
            {issueWarnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {status === "succeeded" && !committed && lines.length > 0 && !leanPipelineActive ? (
        <IncompleteManufacturerLookupsPanel lines={lines} />
      ) : null}

      {status === "succeeded" && !committed && leanPipelineActive && lines.length > 0 ? (
        <div className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm">
          <p className="font-medium text-foreground">Lean pipeline finished</p>
          <p className="mt-1 text-muted-foreground">
            {lines.length} row(s) from Document Intake
            {lines.filter((l) => l.manufacturerEnrichment?.specSheetUrl).length > 0
              ? ` · ${lines.filter((l) => l.manufacturerEnrichment?.specSheetUrl).length} with OEM spec links`
              : " · Spec Searcher did not find OEM PDFs yet (web search provider is still a stub)"}
            . Expand <span className="font-medium">Agent run summary</span> above for step-by-step
            detail.
          </p>
        </div>
      ) : null}

      {status === "succeeded" && !committed && lines.length === 0 ? (
        <p className="text-sm text-amber-600 dark:text-amber-500">
          Extraction finished with no rows. Use <span className="font-medium">Retry extraction</span> on
          the card above, or add rows manually below.
        </p>
      ) : null}

      {showReviewTable ? (
        <Card>
          <CardHeader>
            <CardTitle>Extracted rows</CardTitle>
            <CardDescription>
              Schedule data from Document Intake; OEM columns from Spec Searcher.
              {lines.length > 0 ? ` (${lines.length} rows)` : null}
            </CardDescription>
            {showRetry ? (
              <CardAction>
                <RetryExtractionButton />
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FixtureScheduleReviewTable
              lines={lines}
              onChange={setLines}
              onSortModeChange={setReviewSortMode}
              extractionRunId={runId}
              drawingUploadId={drawingUploadId}
              disabled={saving || retrying}
              documentSchema={preview?.documentSchema ?? null}
              footer={
                <Button onClick={() => void onSave()} disabled={saving || retrying}>
                  {saving ? (
                    <>
                      <Loader2Icon className="mr-2 size-4 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    "Save to database"
                  )}
                </Button>
              }
            />
          </CardContent>
        </Card>
      ) : null}

      {!committed && !active && leanPipelineActive && status === "succeeded" ? (
        <ExtractionProgressPanel
          active={false}
          status={status}
          thinkingSteps={thinkingSteps}
          mfrEnrich={mfrEnrich}
          leanPipelineActive={leanPipelineActive}
          pipelineStep={step}
          aborting={aborting}
          runComplete
          resultsReady
          onAbort={() => void onAbortExtraction()}
        />
      ) : null}

      {!committed && !resultsReady && status !== "failed" && !active ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
          Loading extraction results…
        </p>
      ) : null}
    </div>
  );
}
