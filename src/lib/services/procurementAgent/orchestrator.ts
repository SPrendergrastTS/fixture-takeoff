/**
 * Goal-directed procurement agent — one loop per fixture row.
 */

import { sanitizeReachableSearchUrls } from "@/lib/services/fixtureManufacturerCatalogGrounding.service";
import {
  hasManufacturerSpecSheetUrl,
  pickPrimaryDocumentUrl,
  type BrandSearchAnchor,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { runProcurementExtract } from "@/lib/services/procurementAgent/extract";
import { runProcurementNavigateAction } from "@/lib/services/procurementAgent/navigate";
import { resolveManufacturerSiteProfile } from "@/lib/services/procurementAgent/router";
import { observeSuccessfulManufacturerLookup } from "@/lib/services/fixtureAgentMemory.service";
import { assertLegacyFixturePipelineAllowed } from "@/lib/services/fixturePipelineMode.service";
import { runProcurementVerify } from "@/lib/services/procurementAgent/verify";
import { buildProcurementActionQueue } from "@/lib/services/procurementAgent/actionQueue";
import { tryInlinePeerCascade } from "@/lib/services/procurementAgent/inlinePeerCascade";
import type { BrandBatchContext } from "@/lib/services/procurementAgent/batchSetup";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import {
  clampManufacturerEnrichmentNotes,
  fixtureManufacturerEnrichmentSchema,
  type OfficialManufacturerSite,
  type OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  PROCUREMENT_MAX_ACTIONS,
  type ProcurementAction,
  type ProcurementActionAttempt,
} from "@/schemas/procurementAgent";
import { manufacturerEnrichmentLookupFailed } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { recordProcurementMetric } from "@/lib/services/procurementAgent/metrics";
import { filterProcurementActionQueue } from "@/lib/services/procurementAgent/escalationLadder";
import type {
  FixtureRowAgentTrace,
  OemLookupAttempt,
  OemLookupStrategy,
} from "@/schemas/fixtureScheduleExtractionAgent";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { scheduleModelNumber, scheduleProductName } from "@/schemas/fixtureSchedule";

const ACTION_TO_LEGACY_STRATEGY: Partial<Record<ProcurementAction, OemLookupStrategy>> = {
  ai_web_search: "ai_web_search",
  deterministic_search: "deterministic_oem_search",
  product_name_search: "product_name_only",
  brand_anchor_retry: "brand_anchor_retry",
  acuity_headless_search: "headless_oem_search",
};

function attemptFromAction(
  action: ProcurementAction,
  search: OpenAiFixtureManufacturerSearch | null,
  started: number
): ProcurementActionAttempt {
  if (!search) {
    return {
      action,
      outcome: "no_match",
      notes: "No URLs returned.",
      durationMs: Date.now() - started,
    };
  }
  const hasSpec = hasManufacturerSpecSheetUrl(search);
  const primary = pickPrimaryDocumentUrl(search);
  return {
    action,
    outcome: hasSpec ? "partial" : primary ? "partial" : "no_match",
    confidence: search.confidence,
    productPageUrl: search.productPageUrl,
    specSheetUrl: search.specSheetUrl,
    notes: search.notes ?? search.rejectionReason,
    durationMs: Date.now() - started,
  };
}

function legacyAttemptsFromActions(
  actions: ProcurementActionAttempt[]
): OemLookupAttempt[] {
  return actions
    .map((a) => {
      const strategy = ACTION_TO_LEGACY_STRATEGY[a.action];
      if (!strategy) return null;
      return {
        strategy,
        outcome: a.outcome,
        confidence: a.confidence,
        productPageUrl: a.productPageUrl,
        specSheetUrl: a.specSheetUrl,
        notes: a.notes,
      } satisfies OemLookupAttempt;
    })
    .filter(Boolean) as OemLookupAttempt[];
}

function attachAgentTraceSafely(
  enrichment: import("@/schemas/fixtureManufacturerEnrichment").FixtureManufacturerEnrichment | undefined,
  trace: {
    routedStrategy?: string;
    actions: ProcurementActionAttempt[];
    oemAttempts: OemLookupAttempt[];
    crossValidation?: import("@/schemas/fixtureScheduleExtractionAgent").CrossValidationReport;
  }
) {
  if (!enrichment) return enrichment;
  const agentTrace = {
    oemAttempts: trace.oemAttempts,
    crossValidation: trace.crossValidation,
    routedStrategy: trace.routedStrategy,
    procurementActions: trace.actions.map((a) => ({
      action: a.action,
      outcome: a.outcome,
      durationMs: a.durationMs,
    })),
  };
  const withTrace = { ...enrichment, agentTrace };
  const parsed = fixtureManufacturerEnrichmentSchema.safeParse(withTrace);
  return parsed.success ? parsed.data : enrichment;
}

export type ProcurementAgentResult = {
  line: FixtureScheduleLineDraft;
  trace: FixtureRowAgentTrace & { actions?: ProcurementActionAttempt[] };
  verified: boolean;
  failed: boolean;
};

function procurementNavigationComplete(
  line: FixtureScheduleLineDraft
): boolean {
  const e = line.manufacturerEnrichment;
  if (!e) return false;
  if (e.status === "verified") return true;
  if (
    e.status === "incomplete" &&
    e.specSheetUrl?.trim() &&
    Boolean(e.proofGuideImageStoredFileIds?.length)
  ) {
    return true;
  }
  return false;
}

/** Run the unified procurement loop for one schedule row. */
export async function runProcurementAgent(input: {
  line: FixtureScheduleLineDraft;
  site: OfficialManufacturerSite;
  scheduleExtraFieldKeys: readonly string[];
  brandAnchor?: BrandSearchAnchor | null;
  organizationId?: string | null;
  batchContext?: BrandBatchContext | null;
  scratchpad?: BrandScratchpad | null;
  drawingUploadId?: string | null;
}): Promise<ProcurementAgentResult> {
  assertLegacyFixturePipelineAllowed();
  const profile = await resolveManufacturerSiteProfile({
    site: input.site,
    manufacturerDisplayName: input.line.manufacturer,
    organizationId: input.organizationId,
  });

  if (procurementNavigationComplete(input.line)) {
    const existing = input.line.manufacturerEnrichment!;
    const verifiedResult = runProcurementVerify({
      line: input.line,
      enrichment: existing,
    });
    return {
      line: verifiedResult.line,
      trace: {
        routedStrategy: profile.strategy,
        actions: [],
        oemAttempts: [],
        crossValidation: verifiedResult.validation,
      },
      verified: verifiedResult.verified,
      failed: manufacturerEnrichmentLookupFailed(verifiedResult.enrichment),
    };
  }

  const actionQueue = filterProcurementActionQueue(
    buildProcurementActionQueue({
      strategy: profile.strategy,
      batchContext: input.batchContext,
    }),
    input.scratchpad
  );
  const actions: ProcurementActionAttempt[] = [];
  let search: OpenAiFixtureManufacturerSearch | null = null;

  for (let i = 0; i < actionQueue.length && actions.length < PROCUREMENT_MAX_ACTIONS; i++) {
    const action = actionQueue[i]!;
    const started = Date.now();

    if (action === "capture_proof" || action === "verify") continue;

    input.scratchpad?.markProcurementActionAttempted(action);

    search = await runProcurementNavigateAction({
      action,
      line: input.line,
      site: input.site,
      search,
      brandAnchor: input.brandAnchor,
      organizationId: input.organizationId,
      batchContext: input.batchContext,
      scratchpad: input.scratchpad,
    });

    actions.push(attemptFromAction(action, search, started));

    if (hasManufacturerSpecSheetUrl(search)) break;
  }

  const legacyAttempts = legacyAttemptsFromActions(actions);

  if (!search) {
    const model = scheduleModelNumber(input.line) ?? "";
    return {
      line: {
        ...input.line,
        manufacturerEnrichment: {
          status: "not_found",
          confidence: 0.2,
          officialManufacturerDomain: input.site.officialDomain,
          scheduleModel: model || undefined,
          notes: clampManufacturerEnrichmentNotes(
            `Procurement agent exhausted actions (${actions.map((a) => a.action).join(", ")}).`
          ),
          searchedAt: new Date().toISOString(),
        },
      },
      trace: {
        routedStrategy: profile.strategy,
        actions,
        oemAttempts: legacyAttempts,
      },
      verified: false,
      failed: true,
    };
  }

  const sanitizeContext = {
    productName:
      scheduleProductName(input.line) ?? search?.filledFields?.productName ?? null,
    scheduleModel: scheduleModelNumber(input.line) ?? null,
    manufacturer: input.line.manufacturer?.trim() ?? null,
  };

  const { search: reachableSearch, dropped } = await sanitizeReachableSearchUrls(
    search,
    sanitizeContext
  );

  if (dropped.length > 0 && !reachableSearch.productPageUrl && !reachableSearch.specSheetUrl) {
    const model = scheduleModelNumber(input.line) ?? "";
    return {
      line: {
        ...input.line,
        manufacturerEnrichment: {
          status: "not_found",
          confidence: 0.25,
          officialManufacturerDomain: input.site.officialDomain,
          scheduleModel: model || undefined,
          notes: clampManufacturerEnrichmentNotes(
            `Procurement agent found candidates but none were reachable (${dropped.slice(0, 2).join(", ")}).`
          ),
          searchedAt: new Date().toISOString(),
        },
      },
      trace: {
        routedStrategy: profile.strategy,
        actions,
        oemAttempts: legacyAttempts,
      },
      verified: false,
      failed: true,
    };
  }

  search = reachableSearch;

  const proofStarted = Date.now();
  const proof = await runProcurementExtract({
    line: input.line,
    search,
    site: input.site,
    scheduleExtraFieldKeys: input.scheduleExtraFieldKeys,
  }).catch((e) => {
    const msg = e instanceof Error ? e.message : "Proof capture failed";
    const model = scheduleModelNumber(input.line) ?? "";
    return {
      status: "low_confidence" as const,
      confidence: 0.35,
      officialManufacturerDomain: input.site.officialDomain,
      scheduleModel: model || undefined,
      productPageUrl: null,
      specSheetUrl: null,
      primaryDocumentUrl: null,
      modelMatchOnPage: false,
      notes: clampManufacturerEnrichmentNotes(
        `Proof capture error: ${msg.slice(0, 180)}. Agent did not store unverified OEM URLs.`
      ),
      searchedAt: new Date().toISOString(),
    };
  });

  actions.push({
    action: "capture_proof",
    outcome:
      proof.status === "verified"
        ? "verified"
        : proof.status === "not_found"
          ? "no_match"
          : "partial",
    confidence: proof.confidence,
    productPageUrl: proof.productPageUrl,
    specSheetUrl: proof.specSheetUrl,
    durationMs: Date.now() - proofStarted,
  });

  const verifiedResult = runProcurementVerify({ line: input.line, enrichment: proof });

  actions.push({
    action: "verify",
    outcome: verifiedResult.verified ? "verified" : "partial",
    confidence: verifiedResult.enrichment.confidence,
    notes: `Cross-validated; ${verifiedResult.filledGaps} gap(s) filled; ${verifiedResult.validation.conflicts.length} conflict(s).`,
    durationMs: 0,
  });

  legacyAttempts.push({
    strategy: "proof_and_synthesis",
    outcome: verifiedResult.verified ? "verified" : "partial",
    confidence: verifiedResult.enrichment.confidence,
    productPageUrl: verifiedResult.enrichment.productPageUrl,
    specSheetUrl: verifiedResult.enrichment.specSheetUrl,
    notes: actions[actions.length - 1]?.notes,
  });

  recordProcurementMetric({
    domain: profile.domain,
    strategy: profile.strategy,
    verified: verifiedResult.verified,
    actions: actions.map((a) => a.action),
    durationMs: actions.reduce((sum, a) => sum + (a.durationMs ?? 0), 0),
  });

  input.scratchpad?.recordPeer(verifiedResult.line);
  if (
    input.batchContext?.lineTracker &&
    input.scratchpad &&
    !manufacturerEnrichmentLookupFailed(verifiedResult.enrichment)
  ) {
    input.batchContext.lineTracker.markComplete(verifiedResult.line);
    await tryInlinePeerCascade({
      successLine: verifiedResult.line,
      tracker: input.batchContext.lineTracker,
      scratchpad: input.scratchpad,
      site: input.site,
      scheduleExtraFieldKeys: input.scheduleExtraFieldKeys,
    }).catch(() => {
      /* inline peer is best-effort */
    });
  }

  const enrichment = verifiedResult.line.manufacturerEnrichment;
  if (enrichment && input.drawingUploadId?.trim()) {
    void observeSuccessfulManufacturerLookup({
      enrichment,
      domain: profile.domain,
      strategy: profile.strategy,
      drawingUploadId: input.drawingUploadId.trim(),
      organizationId: input.organizationId,
    }).catch(() => {
      /* learning is best-effort */
    });
  }

  return {
    line: {
      ...verifiedResult.line,
      manufacturerEnrichment: attachAgentTraceSafely(
        verifiedResult.line.manufacturerEnrichment,
        {
          routedStrategy: profile.strategy,
          actions,
          oemAttempts: legacyAttempts,
          crossValidation: verifiedResult.validation,
        }
      ),
    },
    trace: {
      routedStrategy: profile.strategy,
      actions,
      oemAttempts: legacyAttempts,
      crossValidation: verifiedResult.validation,
    },
    verified: verifiedResult.verified,
    failed: manufacturerEnrichmentLookupFailed(verifiedResult.enrichment),
  };
}
