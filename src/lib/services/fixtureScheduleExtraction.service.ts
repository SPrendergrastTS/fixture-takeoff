/**
 * Public entry points for fixture schedule extraction.
 *
 * The body of `processFixtureScheduleExtractionRun` delegates to the
 * multi-phase agent orchestrator. The public surface (trigger / cancel / retry
 * / status) is unchanged so all existing UI and server-action callers keep
 * working.
 */

import { getDrawingUploadById } from "@/lib/repos/drawing-upload.repo";
import {
  getFixtureScheduleExtractionRunById,
  updateFixtureScheduleExtractionRun,
} from "@/lib/repos/fixture-schedule-extraction-run.repo";
import { findStoredFileById } from "@/lib/repos/stored-file.repo";
import { scheduleFixtureScheduleProcessingAfterEnqueue } from "@/lib/services/fixtureScheduleExtractionTrigger.service";
import { isLeanFixturePipelineEnabled } from "@/lib/services/fixturePipelineMode.service";
import { runLeanFixturePipeline } from "@/lib/services/leanFixturePipeline.service";
import { runFixtureScheduleAgent } from "@/lib/services/fixtureScheduleAgent/orchestrator";

export {
  cancelFixtureScheduleExtractionRun,
  ExtractionCancelledError,
} from "@/lib/services/fixtureScheduleExtractionCancel.service";

/** Reset a finished or failed run and re-enqueue it for processing. */
export async function retryFixtureScheduleExtractionRun(runId: string): Promise<void> {
  const run = await getFixtureScheduleExtractionRunById(runId);
  if (!run) throw new Error("Extraction run not found.");
  if (run.status === "running") {
    throw new Error("Extraction is still running.");
  }

  await updateFixtureScheduleExtractionRun(runId, {
    status: "queued",
    step: null,
    attempt: 0,
    lockedAt: null,
    startedAt: null,
    finishedAt: null,
    traceJson: null,
    previewJson: null,
    errorCode: null,
    errorMessage: null,
  });
  await scheduleFixtureScheduleProcessingAfterEnqueue(runId);
}

/** Body of the extraction job — delegates to the multi-phase agent. */
export async function processFixtureScheduleExtractionRun(runId: string): Promise<void> {
  // Pre-flight: make sure the run + upload + stored file exist before claiming
  // the lock inside the agent. Catches typos in callers early.
  const run = await getFixtureScheduleExtractionRunById(runId);
  if (!run) return;

  const upload = await getDrawingUploadById(run.drawingUploadId);
  if (!upload) {
    await updateFixtureScheduleExtractionRun(runId, {
      status: "failed",
      finishedAt: new Date(),
      errorCode: "missing_upload",
      errorMessage: "Drawing upload not found for this extraction run.",
    });
    return;
  }

  const stored = await findStoredFileById(upload.storedFileId);
  if (!stored) {
    await updateFixtureScheduleExtractionRun(runId, {
      status: "failed",
      finishedAt: new Date(),
      errorCode: "missing_stored_file",
      errorMessage: "Stored PDF file not found for this extraction run.",
    });
    return;
  }

  if (isLeanFixturePipelineEnabled()) {
    await runLeanFixturePipeline(runId);
    return;
  }

  await runFixtureScheduleAgent(runId);
}

export async function getExtractionRunStatusForUpload(drawingUploadId: string) {
  const { getLatestExtractionRunForDrawingUpload } = await import(
    "@/lib/repos/fixture-schedule-extraction-run.repo"
  );
  const run = await getLatestExtractionRunForDrawingUpload(drawingUploadId);
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    step: run.step,
    previewJson: run.previewJson,
    errorMessage: run.errorMessage,
    traceJson: run.traceJson,
  };
}
