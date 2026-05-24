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
  FixtureScheduleMfrEnrichProgress,
  FixtureSchedulePreviewV1,
} from "@/schemas/fixtureSchedule";
import { ExtractionProgressPanel } from "@/components/drawings/extraction-progress-panel";
import { IncompleteManufacturerLookupsPanel } from "@/components/drawings/incomplete-manufacturer-lookups-panel";
import {
  buildExtractionLoadingSteps,
  filterFixtureScheduleIssueWarnings,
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
  const [completedTraceSteps, setCompletedTraceSteps] = React.useState<string[]>([]);

  const active = status === "queued" || status === "running";
  const issueWarnings = React.useMemo(
    () => filterFixtureScheduleIssueWarnings(preview?.warnings ?? []),
    [preview?.warnings]
  );
  const thinkingSteps = React.useMemo(
    () =>
      buildExtractionLoadingSteps(step, status, completedTraceSteps, mfrEnrich),
    [step, status, completedTraceSteps, mfrEnrich]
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

    if (!active) {
      return () => {
        cancelled = true;
      };
    }

    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [active, committed, drawingUploadId]);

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

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Review fixture schedule</h2>
        <p className="text-sm text-muted-foreground">{fileName}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          AI reads the lighting fixture schedule table from the PDF, maps columns (TYPE, MODEL,
          LOAD, etc.), and builds a complete takeoff for your review.
        </p>
      </div>

      {committed ? (
        <Card>
          <CardHeader>
            <CardTitle>Committed</CardTitle>
            <CardDescription>
              This drawing&apos;s fixture schedule has been saved to the database.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button render={<Link href="/" />}>Upload another</Button>
          </CardContent>
        </Card>
      ) : null}

      <ExtractionProgressPanel
        active={active}
        status={status}
        thinkingSteps={thinkingSteps}
        mfrEnrich={mfrEnrich}
        pipelineStep={step}
        aborting={aborting}
        runComplete={status === "succeeded"}
        onAbort={() => void onAbortExtraction()}
      />

      {status === "failed" ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-base text-destructive">Extraction failed</CardTitle>
            <CardDescription className="text-destructive/90">
              {errorMessage ?? "Unknown error"}
            </CardDescription>
            {showRetry ? (
              <CardAction>
                <RetryExtractionButton />
              </CardAction>
            ) : null}
          </CardHeader>
        </Card>
      ) : null}

      {issueWarnings.length > 0 ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
          <p className="font-medium">Extraction notes</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900/90 dark:text-amber-100/90">
            {issueWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {status === "succeeded" && !committed && lines.length > 0 ? (
        <IncompleteManufacturerLookupsPanel lines={lines} />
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
              Edit tags, quantities, and specs, then save to the database.
              {preview?.pageCount
                ? ` (${lines.length} rows · ${preview.pageCount} pages in PDF${
                    preview.schedulePageNumbers?.length
                      ? ` · sheets ${preview.schedulePageNumbers.join(", ")}`
                      : ""
                  })`
                : null}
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
    </div>
  );
}
