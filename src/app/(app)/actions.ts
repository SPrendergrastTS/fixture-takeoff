"use server";

import { revalidatePath } from "next/cache";

import { requireUserId } from "@/lib/auth/requireUser";
import { wrapProofCaptureHtml } from "@/lib/display/proofCaptureHtml";
import { downloadImageBytes, safeHttpsUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import { loadStoredFileForDownload } from "@/lib/services/stored-file.service";
import { getDrawingUploadById } from "@/lib/repos/drawing-upload.repo";
import { getLatestExtractionRunForDrawingUpload } from "@/lib/repos/fixture-schedule-extraction-run.repo";
import { createDrawingUploadFromPdf } from "@/lib/services/drawingUpload.service";
import {
  applyManufacturerReprocessCorrections,
  resolveOrganizationIdForDrawingUpload,
} from "@/lib/services/fixtureAgentMemory.service";
import { commitFixtureSchedule } from "@/lib/services/fixtureScheduleCommit.service";
import { cancelFixtureScheduleExtractionRun } from "@/lib/services/fixtureScheduleExtractionCancel.service";
import { retryFixtureScheduleExtractionRun } from "@/lib/services/fixtureScheduleExtraction.service";
import { scheduleFixtureScheduleProcessingAfterEnqueue } from "@/lib/services/fixtureScheduleExtractionTrigger.service";
import {
  isLeanFixturePipelineEnabled,
  LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE,
} from "@/lib/services/fixturePipelineMode.service";
import {
  reprocessFixtureManufacturerEnrichment,
  runManufacturerReprocessPhase,
} from "@/lib/services/fixtureScheduleManufacturerReprocess.service";
import {
  runCrossFixtureRescueForSingleFixture,
  type SingleFixtureRescueResult,
} from "@/lib/services/fixtureManufacturerCrossFixtureOrchestrator.service";
import { resolveOfficialManufacturerSite } from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import {
  getFixtureScheduleExtractionRunById,
  updateFixtureScheduleExtractionRun,
} from "@/lib/repos/fixture-schedule-extraction-run.repo";
import {
  commitFixtureScheduleSchema,
  fixtureSchedulePreviewV1Schema,
  parseFixtureSchedulePreviewJson,
  type FixtureScheduleLineDraft,
  parseFixtureSchedulePipelineTrace,
  type FixtureScheduleLeanSpecSearchProgress,
  type FixtureScheduleMfrEnrichProgress,
} from "@/schemas/fixtureSchedule";
import type {
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  manufacturerReprocessPhaseInputSchema,
  reprocessManufacturerEnrichmentInputSchema,
} from "@/schemas/fixtureManufacturerReprocess";

export type UploadDrawingResult =
  | { ok: true; drawingUploadId: string; extractionRunId: string }
  | { ok: false; error: string; code?: "unauthorized" };

export type StoredFileContentResult =
  | { ok: true; dataUrl: string }
  | { ok: false; error: string; code?: "unauthorized" };

export async function getProofPageCaptureHtmlAction(
  fileId: string
): Promise<StoredFileContentResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const id = fileId.trim();
  if (!id) return { ok: false, error: "Missing file id." };

  const file = await loadStoredFileForDownload(id);
  if (!file) return { ok: false, error: "Capture file not found." };

  const wrapped = wrapProofCaptureHtml(file.bytes.toString("utf8"));
  const b64 = Buffer.from(wrapped, "utf8").toString("base64");
  return {
    ok: true,
    dataUrl: `data:text/html;charset=utf-8;base64,${b64}`,
  };
}

/** Fetch a manufacturer product image server-side (avoids hotlink blocking in the browser). */
export async function getExternalProductImageDataUrlAction(
  imageUrl: string,
  refererUrl?: string | null
): Promise<StoredFileContentResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const url = safeHttpsUrl(imageUrl);
  if (!url) return { ok: false, error: "Invalid image URL." };

  const img = await downloadImageBytes(url, { referer: refererUrl });
  if (!img) {
    return {
      ok: false,
      error: "Could not load image from manufacturer site (blocked or not an image).",
    };
  }

  const b64 = img.bytes.toString("base64");
  return {
    ok: true,
    dataUrl: `data:${img.mimeType};base64,${b64}`,
  };
}

export async function getStoredFileDataUrlAction(
  fileId: string
): Promise<StoredFileContentResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const id = fileId.trim();
  if (!id) return { ok: false, error: "Missing file id." };

  const file = await loadStoredFileForDownload(id);
  if (!file) return { ok: false, error: "File not found." };

  if (!file.mimeType.startsWith("image/")) {
    return { ok: false, error: "Stored file is not an image." };
  }

  const b64 = file.bytes.toString("base64");
  return {
    ok: true,
    dataUrl: `data:${file.mimeType};base64,${b64}`,
  };
}

/**
 * Render the exact PDF region the agent's Read phase used as vision input for
 * one fixture. Used in the review UI gallery as proof-of-work.
 */
export async function getAgentZoneImageDataUrlAction(
  drawingUploadId: string,
  rect: { pageNumber: number; x: number; y: number; width: number; height: number }
): Promise<StoredFileContentResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const id = drawingUploadId.trim();
  if (!id) return { ok: false, error: "Missing drawing upload id." };

  const upload = await getDrawingUploadById(id);
  if (!upload) return { ok: false, error: "Drawing upload not found." };

  const { findStoredFileById } = await import("@/lib/repos/stored-file.repo");
  const stored = await findStoredFileById(upload.storedFileId);
  if (!stored) return { ok: false, error: "Stored PDF not found." };

  if (!Number.isFinite(rect.pageNumber) || rect.pageNumber < 1) {
    return { ok: false, error: "Invalid page number." };
  }
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return { ok: false, error: "Invalid zone rect." };
  }

  try {
    const { PdfPageRenderCache, renderPdfPageRegion, pngBufferToDataUrl } =
      await import("@/lib/services/fixtureScheduleAgent/pdfPageRender.service");
    const cache = new PdfPageRenderCache();
    try {
      const buffer = await renderPdfPageRegion(
        stored.storedPath,
        rect.pageNumber,
        rect,
        cache,
        { dpi: 140, maxPixelWidth: 1600 }
      );
      return { ok: true, dataUrl: pngBufferToDataUrl(buffer) };
    } finally {
      await cache.dispose().catch(() => {
        /* ignore */
      });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to render zone";
    return { ok: false, error: msg };
  }
}

export async function uploadDrawingAction(
  _prev: UploadDrawingResult | undefined,
  formData: FormData
): Promise<UploadDrawingResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const label = String(formData.get("label") ?? "").trim() || null;
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return { ok: false, error: "PDF file is required." };
  }

  try {
    const result = await createDrawingUploadFromPdf({
      file,
      userId: auth.userId,
      label,
    });
    revalidatePath("/");
    revalidatePath(`/${result.drawingUploadId}/review`);
    return {
      ok: true,
      drawingUploadId: result.drawingUploadId,
      extractionRunId: result.extractionRunId,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Upload failed.",
    };
  }
}

export type ExtractionStatusResult =
  | {
      ok: true;
      runId: string;
      status: string;
      step: string | null;
      preview: ReturnType<typeof parseFixtureSchedulePreviewJson>;
      mfrEnrich: FixtureScheduleMfrEnrichProgress | null;
      leanSpecSearch: FixtureScheduleLeanSpecSearchProgress | null;
      completedTraceSteps: string[];
      errorMessage: string | null;
      committed: boolean;
    }
  | { ok: false; error: string; code?: "unauthorized" };

export async function getExtractionStatusAction(
  drawingUploadId: string
): Promise<ExtractionStatusResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const upload = await getDrawingUploadById(drawingUploadId.trim());
  if (!upload) return { ok: false, error: "Upload not found." };

  const run = await getLatestExtractionRunForDrawingUpload(upload.id);
  if (!run) return { ok: false, error: "No extraction run found." };

  return {
    ok: true,
    runId: run.id,
    status: run.status,
    step: run.step,
    preview: parseFixtureSchedulePreviewJson(run.previewJson),
    ...(() => {
      const trace = parseFixtureSchedulePipelineTrace(run.traceJson);
      return {
        mfrEnrich: trace.mfrEnrich,
        leanSpecSearch: trace.leanSpecSearch,
        completedTraceSteps: trace.completedTraceSteps,
      };
    })(),
    errorMessage: run.errorMessage,
    committed: Boolean(upload.fixtureSchedule),
  };
}

export type CommitFixtureScheduleResult =
  | { ok: true; fixtureScheduleId: string; lineCount: number }
  | { ok: false; error: string; code?: "unauthorized" };

export type RetryExtractionResult =
  | { ok: true }
  | { ok: false; error: string; code?: "unauthorized" };

export type AbortExtractionResult =
  | { ok: true }
  | { ok: false; error: string; code?: "unauthorized" };

export async function abortExtractionAction(
  extractionRunId: string
): Promise<AbortExtractionResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const id = extractionRunId.trim();
  if (!id) return { ok: false, error: "Missing extraction run id." };

  try {
    await cancelFixtureScheduleExtractionRun(id);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Could not stop extraction.",
    };
  }
}

export async function retryExtractionAction(
  extractionRunId: string
): Promise<RetryExtractionResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const id = extractionRunId.trim();
  if (!id) return { ok: false, error: "Missing extraction run id." };

  try {
    await retryFixtureScheduleExtractionRun(id);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Could not retry extraction.",
    };
  }
}

/** Ensures a queued run is picked up when `after()` did not fire (e.g. serverless edge cases). */
export async function kickExtractionIfQueuedAction(
  extractionRunId: string
): Promise<{ ok: true; kicked: boolean } | { ok: false; error: string; code?: "unauthorized" }> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const run = await getFixtureScheduleExtractionRunById(extractionRunId.trim());
  if (!run) return { ok: false, error: "Extraction run not found." };
  if (run.status !== "queued") return { ok: true, kicked: false };

  await scheduleFixtureScheduleProcessingAfterEnqueue(run.id);
  return { ok: true, kicked: true };
}

export type ReprocessManufacturerEnrichmentResult =
  | { ok: true; line: FixtureScheduleLineDraft }
  | { ok: false; error: string; code?: "unauthorized" };

export type ReprocessManufacturerPhaseResult =
  | {
      ok: true;
      line: FixtureScheduleLineDraft;
      site?: OfficialManufacturerSite;
      search?: OpenAiFixtureManufacturerSearch;
    }
  | { ok: false; error: string; code?: "unauthorized" };

async function applyCrossFixtureRescueToLine(input: {
  line: FixtureScheduleLineDraft;
  extractionRunId: string;
  organizationId: string | null;
  site: OfficialManufacturerSite | undefined;
}): Promise<FixtureScheduleLineDraft> {
  // Load peers from the run's preview (same brand, excluding self).
  const run = await getFixtureScheduleExtractionRunById(input.extractionRunId);
  const preview = run?.previewJson ? parseFixtureSchedulePreviewJson(run.previewJson) : null;
  const peerLines = preview?.lines ?? [];
  if (peerLines.length === 0) return input.line;

  // Best-effort: resolve site if not provided (the reprocess phase may have it).
  let site = input.site;
  if (!site && input.line.manufacturer?.trim()) {
    try {
      site = (await resolveOfficialManufacturerSite(
        input.line.manufacturer.trim(),
        input.organizationId
      )) ?? undefined;
    } catch {
      site = undefined;
    }
  }

  let rescue: SingleFixtureRescueResult;
  try {
    rescue = await runCrossFixtureRescueForSingleFixture({
      line: input.line,
      peerLines,
      site,
      organizationId: input.organizationId,
    });
  } catch {
    return input.line;
  }

  const updated = rescue.line;
  // Always surface the cross-fixture diagnostic in notes so the user understands
  // what was tried — even when nothing was upgraded.
  const en = updated.manufacturerEnrichment;
  if (!en) return updated;
  const existingNotes = en.notes ?? "";
  if (existingNotes.includes("Cross-fixture rescue:")) return updated;
  const newNotes = [existingNotes, rescue.diagnostic].filter(Boolean).join(" — ").slice(0, 500);
  return {
    ...updated,
    manufacturerEnrichment: { ...en, notes: newNotes },
  };
}

async function persistReprocessedLineInPreview(
  extractionRunId: string,
  line: FixtureScheduleLineDraft
): Promise<{ ok: true } | { ok: false; error: string }> {
  const run = await getFixtureScheduleExtractionRunById(extractionRunId);
  if (!run) return { ok: false, error: "Extraction run not found." };

  const tagKey = line.tag.trim().toUpperCase();
  if (!tagKey) return { ok: false, error: "Fixture TYPE tag is required." };

  const preview = parseFixtureSchedulePreviewJson(run.previewJson);
  if (!preview) return { ok: true };

  const tagMatch = (t: string) => t.trim().toUpperCase() === tagKey;
  const lines = preview.lines.map((row) => (tagMatch(row.tag) ? line : row));
  const updatedPreview = fixtureSchedulePreviewV1Schema.parse({
    ...preview,
    lines,
  });
  await updateFixtureScheduleExtractionRun(run.id, {
    previewJson: JSON.stringify(updatedPreview),
  });

  const upload = run.drawingUpload;
  if (upload) {
    revalidatePath(`/${upload.id}/review`);
  }
  return { ok: true };
}

export async function reprocessManufacturerEnrichmentPhaseAction(
  input: unknown
): Promise<ReprocessManufacturerPhaseResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const parsed = manufacturerReprocessPhaseInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join("; "),
    };
  }
  if (isLeanFixturePipelineEnabled()) {
    return { ok: false, error: LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE };
  }

  const run = await getFixtureScheduleExtractionRunById(parsed.data.extractionRunId);
  if (!run) return { ok: false, error: "Extraction run not found." };
  if (run.status !== "succeeded") {
    return {
      ok: false,
      error: "Extraction must be complete before re-running manufacturer lookup.",
    };
  }

  const upload = run.drawingUpload;
  if (!upload) return { ok: false, error: "Drawing upload not found." };
  if (upload.fixtureSchedule) {
    return { ok: false, error: "This drawing has already been committed." };
  }

  const organizationId = await resolveOrganizationIdForDrawingUpload(upload);
  const enrichmentBefore = parsed.data.line.manufacturerEnrichment;

  const result = await runManufacturerReprocessPhase(
    parsed.data.phase,
    parsed.data.line,
    parsed.data.hints,
    { site: parsed.data.site, search: parsed.data.search, organizationId }
  );
  if (!result.ok) return result;

  // After capture phases, ask cross-fixture rescue (Phases A→D) to fill in
  // any remaining gap using sibling fixtures from this run. This is the
  // step that turns "no spec sheet" into "found one via peer template / sitemap
  // / GPT reflection" — and at minimum surfaces a clear diagnostic when it
  // legitimately can't find one.
  let augmentedLine = result.line;
  if (parsed.data.phase === "capture_urls" || parsed.data.phase === "capture_proof") {
    augmentedLine = await applyCrossFixtureRescueToLine({
      line: result.line,
      extractionRunId: parsed.data.extractionRunId,
      organizationId,
      site: result.site,
    });
  }

  if (parsed.data.phase === "finalize") {
    const persisted = await persistReprocessedLineInPreview(
      parsed.data.extractionRunId,
      augmentedLine
    );
    if (!persisted.ok) return persisted;
    try {
      await applyManufacturerReprocessCorrections({
        hints: parsed.data.hints,
        line: augmentedLine,
        drawingUploadId: upload.id,
        organizationId,
        enrichmentBefore,
      });
    } catch {
      /* learning must not block reprocess */
    }
  }

  return {
    ok: true,
    line: augmentedLine,
    site: result.site,
    search: result.search,
  };
}

export async function reprocessManufacturerEnrichmentAction(
  input: unknown
): Promise<ReprocessManufacturerEnrichmentResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const parsed = reprocessManufacturerEnrichmentInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join("; "),
    };
  }
  if (isLeanFixturePipelineEnabled()) {
    return { ok: false, error: LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE };
  }

  const run = await getFixtureScheduleExtractionRunById(parsed.data.extractionRunId);
  if (!run) return { ok: false, error: "Extraction run not found." };
  if (run.status !== "succeeded") {
    return { ok: false, error: "Extraction must be complete before re-running manufacturer lookup." };
  }

  const upload = run.drawingUpload;
  if (!upload) return { ok: false, error: "Drawing upload not found." };
  if (upload.fixtureSchedule) {
    return { ok: false, error: "This drawing has already been committed." };
  }

  const organizationId = await resolveOrganizationIdForDrawingUpload(upload);
  const enrichmentBefore = parsed.data.line.manufacturerEnrichment;

  const result = await reprocessFixtureManufacturerEnrichment(
    parsed.data.line,
    parsed.data.hints,
    { organizationId }
  );
  if (!result.ok) return { ok: false, error: result.error };

  // Apply cross-fixture rescue (Phases A→D) using sibling fixtures from this
  // run, so single-row retries get the same intelligence as bulk extraction.
  const augmentedLine = await applyCrossFixtureRescueToLine({
    line: result.line,
    extractionRunId: parsed.data.extractionRunId,
    organizationId,
    site: undefined,
  });

  const persisted = await persistReprocessedLineInPreview(
    parsed.data.extractionRunId,
    augmentedLine
  );
  if (!persisted.ok) return persisted;

  try {
    await applyManufacturerReprocessCorrections({
      hints: parsed.data.hints,
      line: augmentedLine,
      drawingUploadId: upload.id,
      organizationId,
      enrichmentBefore,
    });
  } catch {
    /* learning must not block reprocess */
  }

  return { ok: true, line: augmentedLine };
}

export async function commitFixtureScheduleAction(input: {
  extractionRunId: string;
  lines: FixtureScheduleLineDraft[];
  sortMode?: string;
}): Promise<CommitFixtureScheduleResult> {
  const auth = await requireUserId();
  if (!auth.ok) return auth;

  const parsed = commitFixtureScheduleSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join("; "),
    };
  }

  try {
    const result = await commitFixtureSchedule({
      extractionRunId: parsed.data.extractionRunId,
      lines: parsed.data.lines,
      userId: auth.userId,
      sortMode: parsed.data.sortMode,
    });
    revalidatePath("/");
    return { ok: true, ...result };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Could not save fixture schedule.",
    };
  }
}
