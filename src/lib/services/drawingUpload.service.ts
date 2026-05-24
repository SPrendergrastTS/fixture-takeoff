import { createDrawingUpload } from "@/lib/repos/drawing-upload.repo";
import {
  enqueueFixtureScheduleExtractionRun,
  scheduleFixtureScheduleProcessingAfterEnqueue,
} from "@/lib/services/fixtureScheduleExtractionTrigger.service";
import { saveDrawingPdfFile } from "@/lib/services/stored-file.service";
import { uploadDrawingSchema } from "@/schemas/fixtureSchedule";

export async function createDrawingUploadFromPdf(input: {
  file: File;
  userId: string;
  organizationId?: string | null;
  label?: string | null;
}): Promise<{ drawingUploadId: string; extractionRunId: string }> {
  const meta = uploadDrawingSchema.safeParse({
    label: input.label,
  });
  if (!meta.success) {
    throw new Error(meta.error.issues.map((i) => i.message).join("; "));
  }

  const file = input.file;
  if (!file || file.size === 0) throw new Error("PDF file is required.");

  const bytes = Buffer.from(await file.arrayBuffer());
  const stored = await saveDrawingPdfFile({
    originalName: file.name || "drawing.pdf",
    bytes,
    mimeType: file.type || "application/pdf",
    sizeBytes: bytes.length,
  });

  const upload = await createDrawingUpload({
    storedFileId: stored.id,
    originalFileName: stored.originalName,
    label: meta.data.label ?? null,
    organizationId: input.organizationId ?? null,
    createdById: input.userId,
  });

  const { id: extractionRunId } = await enqueueFixtureScheduleExtractionRun(upload.id);
  await scheduleFixtureScheduleProcessingAfterEnqueue(extractionRunId);

  return { drawingUploadId: upload.id, extractionRunId };
}
