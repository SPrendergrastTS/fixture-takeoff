import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DrawingReviewClient } from "@/components/drawings/drawing-review-client";
import { getDrawingUploadById } from "@/lib/repos/drawing-upload.repo";
import { getLatestExtractionRunForDrawingUpload } from "@/lib/repos/fixture-schedule-extraction-run.repo";
import { scheduleFixtureScheduleProcessingAfterEnqueue } from "@/lib/services/fixtureScheduleExtractionTrigger.service";
import { parseFixtureSchedulePreviewJson } from "@/schemas/fixtureSchedule";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ uploadId: string }>;
}): Promise<Metadata> {
  const { uploadId } = await params;
  const upload = await getDrawingUploadById(uploadId.trim());
  if (!upload) return { title: "Review schedule" };

  const label = upload.label?.trim() || upload.originalFileName;
  return {
    title: label ? `Review · ${label}` : "Review schedule",
  };
}

export default async function DrawingReviewPage({
  params,
}: {
  params: Promise<{ uploadId: string }>;
}) {
  const { uploadId } = await params;
  const upload = await getDrawingUploadById(uploadId.trim());
  if (!upload) notFound();

  const run = await getLatestExtractionRunForDrawingUpload(upload.id);
  if (!run) notFound();

  const preview = parseFixtureSchedulePreviewJson(run.previewJson);

  if (run.status === "queued") {
    await scheduleFixtureScheduleProcessingAfterEnqueue(run.id);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-6">
      <DrawingReviewClient
        drawingUploadId={upload.id}
        fileName={upload.label ?? upload.originalFileName}
        initialRunId={run.id}
        initialStatus={run.status}
        initialStep={run.step}
        initialPreview={preview}
        initialErrorMessage={run.errorMessage}
        initialCommitted={Boolean(upload.fixtureSchedule)}
      />
    </div>
  );
}
