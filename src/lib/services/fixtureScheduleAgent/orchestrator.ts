/**
 * Multi-phase fixture schedule extraction orchestrator.
 *
 *   Discover → Survey → Read → Synthesize → Enrich → Reconcile → Evaluate
 *
 * Replaces the previous per-page deterministic+AI pipeline entirely. The DB
 * lifecycle (status / step / traceJson / previewJson) is preserved so the
 * existing UI polling contract keeps working.
 */

import { getDrawingUploadById, updateDrawingUploadPageCount } from "@/lib/repos/drawing-upload.repo";
import {
  getFixtureScheduleExtractionRunById,
  markFixtureScheduleExtractionRunRunning,
  updateFixtureScheduleExtractionRun,
} from "@/lib/repos/fixture-schedule-extraction-run.repo";
import { findStoredFileById } from "@/lib/repos/stored-file.repo";
import {
  getFixtureAgentMemoryPayloadJson,
  upsertFixtureAgentMemoryPayloadJson,
} from "@/lib/repos/fixtureAgentMemory.repo";

import {
  fixtureAgentMemoryOrgRowId,
  parseFixtureAgentMemoryPayload,
} from "@/schemas/fixtureAgentMemory";
import {
  FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING,
  filterFixtureScheduleIssueWarnings,
  fixtureSchedulePipelineTraceV1Schema,
  type FixtureScheduleLineDraft,
  type FixtureSchedulePipelineStepReport,
  type FixtureSchedulePreviewV1,
} from "@/schemas/fixtureSchedule";
import type { DocumentExtractionPlan } from "@/schemas/fixtureScheduleAgent";
import type { ExtractionQualitySummary } from "@/lib/services/fixtureScheduleExtractionQuality.service";
import {
  fixtureScheduleAgentTraceSchema,
  type FixtureScheduleAgentTrace,
  type PhaseAgentTrace,
  type ScheduleSurveyReport,
} from "@/schemas/fixtureScheduleAgent";

import {
  assertExtractionNotCancelled,
  assertOpenAiConfigured,
  ExtractionCancelledError,
  isExtractionRunCancelled,
  generateExecutiveDescriptionsForLines,
  getDocumentPlanHints,
  mergeFixtureCorrectionNominations,
  layoutMemoryNomination,
  resolveOrganizationIdForDrawingUpload,
} from "@/lib/services/fixtureScheduleAgent/tools";
import { getFixtureStandingRulesPromptBlock } from "@/lib/services/fixtureAgentMemory.service";
import { PdfPageRenderCache } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";

import { assertLegacyFixturePipelineAllowed } from "@/lib/services/fixturePipelineMode.service";
import { runDiscoverPhase, DiscoverPhaseError } from "@/lib/services/fixtureScheduleAgent/phases/discover";
import { runSurveyPhase, SurveyPhaseError, tableParseGroundingByTag } from "@/lib/services/fixtureScheduleAgent/phases/survey";
import { runReadPhase, ReadPhaseError } from "@/lib/services/fixtureScheduleAgent/phases/read";
import { runSynthesizePhase, SynthesizePhaseError } from "@/lib/services/fixtureScheduleAgent/phases/synthesize";
import { runEnrichPhase, runTargetedOemReEnrichPhase } from "@/lib/services/fixtureScheduleAgent/phases/enrich";
import { oemConfirmationGateFailed } from "@/lib/services/fixtureScheduleAgent/qualityScorer";
import { runReconcilePhase } from "@/lib/services/fixtureScheduleAgent/phases/reconcile";
import { runEvaluatePhase } from "@/lib/services/fixtureScheduleAgent/phases/evaluate";

const MAX_PAGES_INVENTORY = 200;
const MAX_PLAN_REVISIONS = 1;

function formatRunError(e: unknown): string {
  if (e instanceof Error && e.message.trim()) return e.message;
  if (typeof e === "string" && e.trim()) return e;
  try {
    return JSON.stringify(e);
  } catch {
    return "Fixture schedule extraction failed.";
  }
}

function report(
  step: string,
  started: number,
  ok: boolean,
  errorMessage?: string,
  detail?: Record<string, unknown>
): FixtureSchedulePipelineStepReport {
  return {
    step,
    durationMs: Date.now() - started,
    ok,
    errorMessage,
    at: new Date().toISOString(),
    detail,
  };
}

async function recordScheduleLayoutMemory(
  organizationId: string | null,
  survey: ScheduleSurveyReport,
  drawingUploadId: string
): Promise<void> {
  const layoutKind =
    survey.layoutFamily === "bpr_card"
      ? "bpr_card"
      : survey.layoutFamily === "vertical_table"
        ? "vertical_table"
        : "unknown";
  const nomination = layoutMemoryNomination(layoutKind);
  if (!nomination || !organizationId?.trim()) return;

  const rowId = fixtureAgentMemoryOrgRowId(organizationId.trim());
  const raw = await getFixtureAgentMemoryPayloadJson(rowId);
  const payload = parseFixtureAgentMemoryPayload(raw);
  const next = mergeFixtureCorrectionNominations(payload, [nomination], drawingUploadId);
  await upsertFixtureAgentMemoryPayloadJson(JSON.stringify(next), rowId);
}

/* ---------------------------------------------------------------------------
 * Public entry point — body of processFixtureScheduleExtractionRun.
 * ------------------------------------------------------------------------- */

export async function runFixtureScheduleAgent(runId: string): Promise<void> {
  assertLegacyFixturePipelineAllowed();

  const run = await getFixtureScheduleExtractionRunById(runId);
  if (!run) return;
  if (run.status === "succeeded" || run.status === "failed" || run.status === "cancelled") {
    return;
  }
  if (run.status === "running") return;

  const claimed = await markFixtureScheduleExtractionRunRunning(runId);
  if (!claimed) return;

  const steps: FixtureSchedulePipelineStepReport[] = [];
  const warnings: string[] = [];
  const phaseTraces: PhaseAgentTrace[] = [];
  const renderCache = new PdfPageRenderCache();

  async function setStep(step: string) {
    await assertExtractionNotCancelled(runId);
    await updateFixtureScheduleExtractionRun(runId, { step });
  }

  async function persistTrace() {
    const trace = fixtureSchedulePipelineTraceV1Schema.parse({
      version: 1,
      steps: steps.slice(-40),
    });
    await updateFixtureScheduleExtractionRun(runId, {
      traceJson: JSON.stringify(trace),
    });
  }

  function pushPhaseTrace(phase: PhaseAgentTrace["phase"], extra?: Partial<PhaseAgentTrace>): void {
    phaseTraces.push({
      phase,
      retries: extra?.retries ?? 0,
      toolsCalled: extra?.toolsCalled ?? [],
      rationale: extra?.rationale,
      clarifyingQuestions: extra?.clarifyingQuestions ?? [],
    });
  }

  try {
    assertOpenAiConfigured();

    const upload = await getDrawingUploadById(run.drawingUploadId);
    if (!upload) throw new Error("Drawing upload not found.");
    const organizationId = await resolveOrganizationIdForDrawingUpload(upload);

    const stored = await findStoredFileById(upload.storedFileId);
    if (!stored) throw new Error("Stored PDF file not found.");
    const storedPath = stored.storedPath;

    /* ---- Discover ----------------------------------------------------- */
    let t = Date.now();
    await setStep("discover:classify_pages");
    const discover = await runDiscoverPhase({
      storedPath,
      fileName: upload.originalFileName,
      renderCache,
      onStep: setStep,
    });
    await updateDrawingUploadPageCount(upload.id, discover.inventory.pageCount);
    if (discover.inventory.pageCount > MAX_PAGES_INVENTORY) {
      warnings.push(
        `PDF has ${discover.inventory.pageCount} pages; only the first ${MAX_PAGES_INVENTORY} were scanned.`
      );
    }
    steps.push(
      report("discover", t, true, undefined, {
        confidence: discover.report.confidence,
        schedulePages: discover.report.schedulePageNumbers,
        rcpPages: discover.report.rcpPageNumbers,
        cutSheetPages: discover.report.cutSheetPageNumbers,
        specSectionPages: discover.report.specSectionPageNumbers,
      })
    );
    pushPhaseTrace("discover", {
      rationale: discover.report.discoveryRationale,
      toolsCalled: discover.tocScan ? ["tocScan.vision", "scoreHeuristics"] : ["scoreHeuristics"],
    });
    await persistTrace();
    await assertExtractionNotCancelled(runId);

    /* ---- Survey ------------------------------------------------------- */
    t = Date.now();
    const survey = await runSurveyPhase({
      storedPath,
      renderCache,
      discovery: discover.report,
      scannedSchedulePageNumbers: discover.scannedSchedulePageNumbers,
      onStep: setStep,
    });
    steps.push(
      report("survey", t, true, undefined, {
        layoutFamily: survey.report.layoutFamily,
        layoutConfidence: survey.report.layoutConfidence,
        tagCount: survey.report.tagSamples.length,
        manufacturerCount: survey.report.manufacturerRoster.length,
        qualityFlags: survey.report.qualityFlags.length,
      })
    );
    pushPhaseTrace("survey", {
      rationale: `Layout ${survey.report.layoutFamily} with ${survey.report.tagSamples.length} TYPE tag(s).`,
      toolsCalled: ["loadPdfPageItems", "detectFixtureZones"],
    });
    await recordScheduleLayoutMemory(organizationId, survey.report, upload.id);
    await persistTrace();
    await assertExtractionNotCancelled(runId);

    /* ---- Read --------------------------------------------------------- */
    t = Date.now();
    const standingRulesPrompt = await getFixtureStandingRulesPromptBlock(organizationId);
    const read = await runReadPhase({
      runId,
      storedPath,
      renderCache,
      survey: survey.report,
      pageItems: survey.pageItems,
      zones: survey.zoneCoverage.zones,
      fallbackPageRects: survey.zoneCoverage.fallbackPageRects,
      standingRulesPrompt,
      onStep: setStep,
    });
    warnings.push(...read.warnings);
    steps.push(
      report("read", t, true, undefined, {
        readingCount: read.readings.length,
        degraded: read.degraded,
      })
    );
    pushPhaseTrace("read", {
      rationale: `Read ${read.readings.length} zone(s); ${read.degraded ? "degraded path" : "vision path"}.`,
      toolsCalled: ["readFixtureZone.vision", "readFixtureZone.text"],
    });
    await persistTrace();
    await assertExtractionNotCancelled(runId);

    let lastPreviewPersistAt = 0;

    async function persistPreviewDraft(
      draftLines: FixtureScheduleLineDraft[],
      draftPlan: DocumentExtractionPlan,
      partial: boolean,
      extractionQuality?: ExtractionQualitySummary
    ): Promise<void> {
      if (draftLines.length === 0) return;

      const previewWarnings = partial
        ? [FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING, ...warnings]
        : [...warnings];

      const preview: FixtureSchedulePreviewV1 = {
        version: 1,
        lines: draftLines,
        warnings: filterFixtureScheduleIssueWarnings(previewWarnings).slice(0, 40),
        schedulePageNumbers: discover.schedulePageNumbers,
        pagesProcessed: discover.inventory.pages.length,
        pageCount: discover.inventory.pageCount,
        extractionQuality,
        documentSchema: draftPlan,
        surveyReport: survey.report,
      };

      await updateFixtureScheduleExtractionRun(runId, {
        previewJson: JSON.stringify(preview),
      });
    }

    async function persistPreviewDraftThrottled(
      draftLines: FixtureScheduleLineDraft[],
      draftPlan: DocumentExtractionPlan,
      partial = true,
      extractionQuality?: ExtractionQualitySummary
    ): Promise<void> {
      const now = Date.now();
      if (now - lastPreviewPersistAt < 4000) return;
      lastPreviewPersistAt = now;
      await persistPreviewDraft(draftLines, draftPlan, partial, extractionQuality);
    }

    /* ---- Synthesize → Enrich → Reconcile → Evaluate (with bounded retry) */
    const priorHints = await getDocumentPlanHints(organizationId, survey.report.layoutFamily);
    let revision: import("@/schemas/fixtureScheduleAgent").PlanRevision | undefined;
    let plan: import("@/schemas/fixtureScheduleAgent").DocumentExtractionPlan | undefined;
    let lines: FixtureScheduleLineDraft[] = [];
    let scorecard: import("@/schemas/fixtureScheduleAgent").QualityScorecard | undefined;
    let lastExtractionQuality: import("@/lib/services/fixtureScheduleExtractionQuality.service").ExtractionQualitySummary | undefined;
    let pendingOemReEnrich = false;

    const manufacturerByTag = manufacturerByTagFromGrounding(survey.pageItems);

    for (let pass = 0; pass <= MAX_PLAN_REVISIONS; pass++) {
      const isFinalPass = pass === MAX_PLAN_REVISIONS;

      t = Date.now();
      const synth = await runSynthesizePhase({
        survey: survey.report,
        readings: read.readings,
        manufacturerByTag,
        priorHints,
        revision,
        standingRulesPrompt,
        onStep: setStep,
      });
      plan = synth.plan;
      lines = synth.lines;
      warnings.push(...synth.warnings);
      steps.push(
        report("synthesize", t, true, undefined, {
          revision: pass,
          optionalColumnCount: synth.plan.optionalColumns.length,
          lineCount: synth.lines.length,
        })
      );
      pushPhaseTrace("synthesize", {
        rationale: synth.plan.planRationale,
        toolsCalled: ["clusterReadings"],
        retries: pass,
      });
      await persistTrace();
      await assertExtractionNotCancelled(runId);
      lastPreviewPersistAt = Date.now();
      await persistPreviewDraft(lines, synth.plan, true);

      // ---- Enrich (full on pass 0; targeted OEM retry on later passes) ----
      if (pass === 0) {
        t = Date.now();
        try {
          const enrichedTags = new Set<string>();
          const enrich = await runEnrichPhase({
            runId,
            lines,
            plan: synth.plan,
            organizationId,
            shouldAbort: () => isExtractionRunCancelled(runId),
            onProgress: async (progressStep, snapshot) => {
              await assertExtractionNotCancelled(runId);
              const trace = fixtureSchedulePipelineTraceV1Schema.parse({
                version: 1,
                steps: steps.slice(-40),
                mfrEnrich: snapshot,
                enrichCheckpoint: {
                  completedTags: [...enrichedTags],
                  updatedAt: new Date().toISOString(),
                },
              });
              await updateFixtureScheduleExtractionRun(runId, {
                step: progressStep,
                traceJson: JSON.stringify(trace),
              });
            },
            onRowCheckpoint: async (tag) => {
              enrichedTags.add(tag);
            },
            onPreviewLines: async (snapshotLines) => {
              await persistPreviewDraftThrottled(snapshotLines, synth.plan, true);
            },
          });
          lines = enrich.lines;
          warnings.push(...filterFixtureScheduleIssueWarnings(enrich.warnings));
          lastPreviewPersistAt = Date.now();
          await persistPreviewDraft(lines, synth.plan, true);
          steps.push(
            report("enrich", t, true, undefined, {
              verified: lines.filter(
                (l) => l.manufacturerEnrichment?.status === "verified"
              ).length,
              total: lines.length,
            })
          );
        } catch (e) {
          const msg = e instanceof Error ? e.message : "Manufacturer enrichment failed";
          warnings.push(msg.slice(0, 200));
          steps.push(report("enrich", t, false, msg.slice(0, 200)));
        }
        pushPhaseTrace("enrich", {
          rationale: "Spec-sheet-first OEM lookup with proof capture.",
          toolsCalled: ["runManufacturerLookupAgent", "captureManufacturerProof"],
        });
        await persistTrace();
        await assertExtractionNotCancelled(runId);
      } else if (pendingOemReEnrich) {
        t = Date.now();
        pendingOemReEnrich = false;
        try {
          const enrich = await runTargetedOemReEnrichPhase({
            runId,
            lines,
            plan: synth.plan,
            organizationId,
            shouldAbort: () => isExtractionRunCancelled(runId),
            onPreviewLines: async (snapshotLines) => {
              await persistPreviewDraftThrottled(snapshotLines, synth.plan, true);
            },
          });
          lines = enrich.lines;
          warnings.push(...filterFixtureScheduleIssueWarnings(enrich.warnings));
          lastPreviewPersistAt = Date.now();
          await persistPreviewDraft(lines, synth.plan, true);
          steps.push(
            report("enrich", t, true, undefined, {
              mode: "oem_retry",
              total: lines.length,
            })
          );
        } catch (e) {
          const msg = e instanceof Error ? e.message : "Manufacturer re-enrichment failed";
          warnings.push(msg.slice(0, 200));
          steps.push(report("enrich", t, false, msg.slice(0, 200)));
        }
        pushPhaseTrace("enrich", {
          rationale: "Targeted OEM re-lookup for rows below confirmation threshold.",
          toolsCalled: ["reEnrichUnconfirmedOemLines"],
          retries: pass,
        });
        await persistTrace();
        await assertExtractionNotCancelled(runId);
      }

      /* ---- Reconcile ------------------------------------------------- */
      t = Date.now();
      const reconcile = await runReconcilePhase({
        storedPath,
        lines,
        plan: synth.plan,
        schedulePageNumbers: discover.schedulePageNumbers,
        scannedSchedulePageNumbers: discover.scannedSchedulePageNumbers,
        onStep: setStep,
      });
      lines = reconcile.lines;
      warnings.push(...reconcile.warnings);
      lastExtractionQuality = reconcile.extractionQuality;
      steps.push(
        report("reconcile", t, true, undefined, {
          lineCount: lines.length,
        })
      );
      pushPhaseTrace("reconcile", {
        rationale: "Resolved conflicts, consolidated columns, attached images.",
        toolsCalled: [
          "consolidateFixtureScheduleLines",
          "attachScheduleImagesFromPdf",
        ],
      });
      await persistTrace();
      lastPreviewPersistAt = Date.now();
      await persistPreviewDraft(lines, synth.plan, true, reconcile.extractionQuality);
      await assertExtractionNotCancelled(runId);

      const executiveDescriptionsPromise = generateExecutiveDescriptionsForLines(lines).catch(
        (e) => {
          const msg = e instanceof Error ? e.message : "Executive description step failed";
          warnings.push(msg.slice(0, 200));
          return { lines, warnings: [] as string[] };
        }
      );

      /* ---- Evaluate + executive descriptions (parallel) -------------- */
      t = Date.now();
      const [evaluate, executiveDescriptions] = await Promise.all([
        runEvaluatePhase({
          plan: synth.plan,
          lines,
          readings: read.readings,
          isFinalPass,
          onStep: setStep,
        }),
        executiveDescriptionsPromise,
      ]);
      lines = executiveDescriptions.lines;
      warnings.push(...filterFixtureScheduleIssueWarnings(executiveDescriptions.warnings));
      scorecard = evaluate.scorecard;
      // Surface scorecard notes (manufacturer coverage, conflicts, etc.) into
      // the preview warnings so the review UI banner shows them.
      for (const note of evaluate.scorecard.notes) {
        if (!warnings.includes(note)) warnings.push(note);
      }
      steps.push(
        report("evaluate", t, true, undefined, {
          passed: evaluate.scorecard.passed,
          requiredCoverage: evaluate.scorecard.requiredCoverage,
          conflictRate: evaluate.scorecard.conflictRate,
          schemaFitness: evaluate.scorecard.schemaFitness,
          oemConfirmedRate: evaluate.scorecard.oemConfirmedRate,
          retryScheduled: Boolean(evaluate.revision),
        })
      );
      pushPhaseTrace("evaluate", {
        rationale: `${evaluate.scorecard.passed ? "Passed" : "Below threshold"} — ${evaluate.scorecard.notes.join(" ") || "no notes"}.`,
        toolsCalled: ["computeQualityScorecard", "generateExecutiveDescriptionsForLines"],
        retries: pass,
      });
      await persistTrace();

      if (evaluate.scorecard.passed) break;

      const oemRetryNeeded = oemConfirmationGateFailed(evaluate.scorecard);
      if (evaluate.revision) {
        revision = evaluate.revision;
        if (oemRetryNeeded && !isFinalPass) pendingOemReEnrich = true;
        continue;
      }
      if (oemRetryNeeded && !isFinalPass) {
        pendingOemReEnrich = true;
        continue;
      }
      break;
    }

    if (!plan || !scorecard) {
      throw new Error("Agent finished without producing a plan or scorecard.");
    }

    const agentTrace: FixtureScheduleAgentTrace = fixtureScheduleAgentTraceSchema.parse({
      phases: phaseTraces,
      evaluateRevision: revision,
    });

    const preview: FixtureSchedulePreviewV1 = {
      version: 1,
      lines,
      warnings: warnings.slice(0, 40),
      schedulePageNumbers: discover.schedulePageNumbers,
      pagesProcessed: discover.inventory.pages.length,
      pageCount: discover.inventory.pageCount,
      extractionQuality: lastExtractionQuality,
      documentSchema: plan,
      surveyReport: survey.report,
      qualityScorecard: scorecard,
      agentTrace,
    };

    await updateFixtureScheduleExtractionRun(runId, {
      previewJson: JSON.stringify(preview),
    });
    await setStep("done:ready");
    await updateFixtureScheduleExtractionRun(runId, {
      status: "succeeded",
      finishedAt: new Date(),
    });
  } catch (e) {
    if (e instanceof ExtractionCancelledError || (await isExtractionRunCancelled(runId))) {
      return;
    }
    const msg = formatRunError(e);
    const code = errorCodeFromException(e);
    steps.push(report(run.step ?? "failed", Date.now(), false, msg.slice(0, 800)));
    try {
      await persistTrace();
    } catch {
      /* ignore */
    }
    await updateFixtureScheduleExtractionRun(runId, {
      status: "failed",
      finishedAt: new Date(),
      errorCode: code,
      errorMessage: msg.slice(0, 2000),
    });
  } finally {
    await renderCache.dispose().catch(() => {
      /* ignore */
    });
  }
}

/* ---------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

function manufacturerByTagFromGrounding(
  pageItems: Parameters<typeof tableParseGroundingByTag>[0]
): Map<string, string> | undefined {
  const grounding = tableParseGroundingByTag(pageItems);
  const out = new Map<string, string>();
  for (const [tag, info] of grounding) {
    if (info.manufacturer?.trim()) out.set(tag, info.manufacturer.trim());
  }
  return out.size > 0 ? out : undefined;
}

function errorCodeFromException(e: unknown): string {
  if (e instanceof DiscoverPhaseError) return "discover_failed";
  if (e instanceof SurveyPhaseError) return "survey_failed";
  if (e instanceof ReadPhaseError) return "read_failed";
  if (e instanceof SynthesizePhaseError) return "synthesize_failed";
  return "run_failed";
}
