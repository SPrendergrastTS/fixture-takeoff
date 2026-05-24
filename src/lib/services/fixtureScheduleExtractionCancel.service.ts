import {
  getFixtureScheduleExtractionRunById,
  updateFixtureScheduleExtractionRun,
} from "@/lib/repos/fixture-schedule-extraction-run.repo";

export class ExtractionCancelledError extends Error {
  constructor() {
    super("Extraction cancelled.");
    this.name = "ExtractionCancelledError";
  }
}

export async function isExtractionRunCancelled(runId: string): Promise<boolean> {
  const run = await getFixtureScheduleExtractionRunById(runId);
  return run?.status === "cancelled";
}

export async function assertExtractionNotCancelled(runId: string): Promise<void> {
  if (await isExtractionRunCancelled(runId)) {
    throw new ExtractionCancelledError();
  }
}

export async function cancelFixtureScheduleExtractionRun(runId: string): Promise<void> {
  const run = await getFixtureScheduleExtractionRunById(runId);
  if (!run) throw new Error("Extraction run not found.");
  if (run.status !== "queued" && run.status !== "running") {
    throw new Error("This extraction is no longer running.");
  }
  await updateFixtureScheduleExtractionRun(runId, {
    status: "cancelled",
    finishedAt: new Date(),
    step: null,
    errorCode: "user_cancelled",
    errorMessage: "Stopped by user.",
  });
}
