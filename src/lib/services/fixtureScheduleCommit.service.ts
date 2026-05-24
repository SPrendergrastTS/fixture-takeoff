import { getFixtureScheduleExtractionRunById } from "@/lib/repos/fixture-schedule-extraction-run.repo";
import {
  createFixtureScheduleWithLines,
  getFixtureScheduleByDrawingUploadId,
} from "@/lib/repos/fixture-schedule.repo";
import {
  applyFixtureCommitCorrections,
  resolveOrganizationIdForDrawingUpload,
} from "@/lib/services/fixtureAgentMemory.service";
import { computeCommitDiffMetrics } from "@/lib/services/fixtureScheduleExtractionQuality.service";
import { diffFixtureScheduleLines } from "@/lib/services/fixtureScheduleCommitDiff.service";
import {
  commitFixtureScheduleSchema,
  normalizeFixtureScheduleLines,
  parseFixtureSchedulePreviewJson,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

export async function commitFixtureSchedule(input: {
  extractionRunId: string;
  lines: FixtureScheduleLineDraft[];
  userId: string;
  sortMode?: string;
}): Promise<{ fixtureScheduleId: string; lineCount: number }> {
  const parsed = commitFixtureScheduleSchema.safeParse({
    extractionRunId: input.extractionRunId,
    lines: input.lines,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
  }

  const run = await getFixtureScheduleExtractionRunById(parsed.data.extractionRunId);
  if (!run) throw new Error("Extraction run not found.");
  if (run.status !== "succeeded") {
    throw new Error("Extraction is not complete. Wait for processing to finish.");
  }

  const upload = run.drawingUpload;
  if (!upload) throw new Error("Drawing upload not found.");

  const existing = await getFixtureScheduleByDrawingUploadId(upload.id);
  if (existing) {
    throw new Error("This drawing upload has already been committed.");
  }

  const { lines, warnings } = normalizeFixtureScheduleLines(parsed.data.lines);
  const { consolidateFixtureScheduleLines } = await import(
    "@/lib/services/fixtureScheduleFieldConsolidation.service"
  );
  const consolidated = consolidateFixtureScheduleLines(lines);
  const commitLines = consolidated.lines;
  if (commitLines.length === 0) {
    throw new Error("At least one fixture line is required.");
  }

  const organizationId = await resolveOrganizationIdForDrawingUpload(upload);

  const schedule = await createFixtureScheduleWithLines({
    drawingUploadId: upload.id,
    extractionRunId: run.id,
    organizationId,
    createdById: input.userId,
    lines: commitLines,
  });

  if (!schedule) throw new Error("Failed to save fixture schedule.");

  if (warnings.length > 0) {
    /* warnings are informational; rows were normalized */
  }

  try {
    const preview = parseFixtureSchedulePreviewJson(run.previewJson);
    if (preview?.lines?.length) {
      const diff = diffFixtureScheduleLines(preview.lines, commitLines);
      const diffMetrics = computeCommitDiffMetrics(diff);
      await applyFixtureCommitCorrections({
        previewLines: preview.lines,
        committedLines: commitLines,
        drawingUploadId: upload.id,
        organizationId,
        sortMode: input.sortMode,
        diffMetrics,
      });
    }
  } catch {
    /* learning must not block commit */
  }

  return {
    fixtureScheduleId: schedule.id,
    lineCount: schedule._count?.lines ?? commitLines.length,
  };
}
