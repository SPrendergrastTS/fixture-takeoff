/**
 * Thin entry for pages/actions that must not pull in PDF canvas or the full extraction pipeline.
 */

import { createFixtureScheduleExtractionRun } from "@/lib/repos/fixture-schedule-extraction-run.repo";

export async function enqueueFixtureScheduleExtractionRun(
  drawingUploadId: string
): Promise<{ id: string }> {
  const row = await createFixtureScheduleExtractionRun(drawingUploadId);
  return { id: row.id };
}

export async function scheduleFixtureScheduleProcessingAfterEnqueue(
  runId: string
): Promise<void> {
  const run = async () => {
    const { processFixtureScheduleExtractionRun } = await import(
      "@/lib/services/fixtureScheduleExtraction.service"
    );
    await processFixtureScheduleExtractionRun(runId);
  };

  try {
    const { after } = await import("next/server");
    if (typeof after === "function") {
      after(() => {
        void run();
      });
      return;
    }
  } catch {
    /* next/server unavailable */
  }
  void run();
}
