import { isOpenAiConfigured } from "@/lib/env";
import {
  isLeanFixturePipelineEnabled,
  LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE,
} from "@/lib/services/fixturePipelineMode.service";
import { sanitizeReachableSearchUrls } from "@/lib/services/fixtureManufacturerCatalogGrounding.service";
import { runManufacturerLookupAgent } from "@/lib/services/fixtureScheduleExtractionAgent.service";
import {
  pickPrimaryDocumentUrl,
  resolveOfficialManufacturerSite,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import {
  applyManufacturerEnrichmentToLine,
  enrichSingleFixtureLine,
  lineEligibleForManufacturerEnrich,
} from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { collectScheduleExtraFieldKeys } from "@/lib/services/fixtureScheduleManufacturerGaps";
import {
  allowedDomainsForBrand,
  normalizeOfficialManufacturerDomainInput,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  MANUFACTURER_ENRICH_MIN_CONFIDENCE,
  officialManufacturerSiteSchema,
  openAiFixtureManufacturerSearchSchema,
  type OfficialManufacturerSite,
  type OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import type {
  FixtureManufacturerReprocessHints,
  ManufacturerReprocessPhase,
} from "@/schemas/fixtureManufacturerReprocess";
import {
  coalesceScheduleModelFields,
  pickManufacturerLabel,
  scheduleModelNumber,
  scheduleProductName,
  withSanitizedFixtureIdentifiers,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

function emptyFilledFields(): OpenAiFixtureManufacturerSearch["filledFields"] {
  return {
    description: null,
    catalogNumber: null,
    model: null,
    lampType: null,
    wattage: null,
    load: null,
    wattsPerFoot: null,
    voltage: null,
    mounting: null,
    dimming: null,
    colorTemp: null,
    lumens: null,
    driver: null,
  };
}

function mergeHintsIntoLine(
  line: FixtureScheduleLineDraft,
  hints: FixtureManufacturerReprocessHints
): FixtureScheduleLineDraft {
  const pick = (current: string | null | undefined, next: string | null | undefined) =>
    next?.trim() ? next.trim() : current?.trim() ? current : next ?? current;

  const modelHint = hints.model?.trim() || hints.catalogNumber?.trim();
  return coalesceScheduleModelFields({
    ...line,
    manufacturer:
      pickManufacturerLabel(line.manufacturer, hints.manufacturer) ?? line.manufacturer,
    model: pick(line.model, modelHint ?? undefined) ?? line.model,
  });
}

function siteFromDomainHint(
  manufacturer: string,
  domain: string
): OfficialManufacturerSite {
  const officialDomain = normalizeOfficialManufacturerDomainInput(domain);
  return officialManufacturerSiteSchema.parse({
    manufacturer,
    officialDomain,
    allowedDomains: allowedDomainsForBrand(manufacturer, officialDomain),
    homepageUrl: `https://${officialDomain}/`,
    confidence: 0.95,
    notes: "User-provided official manufacturer domain.",
  });
}

async function resolveSiteForReprocess(
  line: FixtureScheduleLineDraft,
  hints: FixtureManufacturerReprocessHints,
  organizationId?: string | null
): Promise<OfficialManufacturerSite | undefined> {
  const manufacturer = line.manufacturer?.trim();
  if (!manufacturer) return undefined;

  const domainHint = hints.officialManufacturerDomain?.trim();
  if (domainHint) {
    return siteFromDomainHint(manufacturer, domainHint);
  }

  return (await resolveOfficialManufacturerSite(manufacturer, organizationId)) ?? undefined;
}

function syntheticSearchFromHints(
  hints: FixtureManufacturerReprocessHints,
  site: OfficialManufacturerSite | undefined
): OpenAiFixtureManufacturerSearch {
  const productPageUrl = safeHttpsUrl(hints.productPageUrl ?? null);
  const specSheetUrl = safeHttpsUrl(hints.specSheetUrl ?? null);
  const domain =
    site?.officialDomain ??
    hints.officialManufacturerDomain?.replace(/^www\./, "").toLowerCase() ??
    null;

  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: domain,
    productPageUrl,
    specSheetUrl,
    productImageUrl: null,
    confidence: productPageUrl || specSheetUrl ? 0.85 : 0.5,
    modelMatchOnPage: false,
    filledFields: emptyFilledFields(),
    notes: "User-provided manufacturer URLs (human-assisted reprocess).",
    rejectionReason: null,
  });
}

function hasUserProvidedUrls(hints: FixtureManufacturerReprocessHints): boolean {
  return Boolean(hints.productPageUrl?.trim() || hints.specSheetUrl?.trim());
}

function lineNotFoundWithoutSite(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  return {
    ...line,
    manufacturerEnrichment: {
      status: "not_found",
      confidence: 0,
      notes: "Could not resolve official manufacturer website for this brand.",
      searchedAt: new Date().toISOString(),
    },
  };
}

async function applySearchEnrichment(
  line: FixtureScheduleLineDraft,
  site: OfficialManufacturerSite,
  search: OpenAiFixtureManufacturerSearch
): Promise<FixtureScheduleLineDraft> {
  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys([line]);
  const proofOpts = { scheduleExtraFieldKeys };
  const sanitizeContext = {
    productName:
      scheduleProductName(line) ?? search.filledFields?.productName ?? null,
    scheduleModel: scheduleModelNumber(line) ?? null,
    manufacturer: line.manufacturer?.trim() ?? null,
  };
  const { search: reachableSearch } = await sanitizeReachableSearchUrls(
    search,
    sanitizeContext
  );
  search = reachableSearch;

  if (
    search.confidence < MANUFACTURER_ENRICH_MIN_CONFIDENCE ||
    search.rejectionReason?.trim()
  ) {
    const proof = await captureManufacturerProof(line, search, site, proofOpts);
    return applyManufacturerEnrichmentToLine(line, proof);
  }

  const primary = pickPrimaryDocumentUrl(search);
  if (!primary) {
    const proof = await captureManufacturerProof(
      line,
      {
        ...search,
        confidence: Math.min(search.confidence, 0.5),
        rejectionReason: "No official manufacturer product or spec URL.",
      },
      site,
      proofOpts
    );
    return applyManufacturerEnrichmentToLine(line, proof);
  }

  const proof = await captureManufacturerProof(line, search, site, proofOpts);
  return applyManufacturerEnrichmentToLine(line, proof);
}

export type ReprocessFixtureManufacturerResult =
  | { ok: true; line: FixtureScheduleLineDraft }
  | { ok: false; error: string };

export type ReprocessPhaseContext = {
  site?: OfficialManufacturerSite;
  search?: OpenAiFixtureManufacturerSearch;
  organizationId?: string | null;
};

export type ReprocessPhaseResult =
  | {
      ok: true;
      line: FixtureScheduleLineDraft;
      site?: OfficialManufacturerSite;
      search?: OpenAiFixtureManufacturerSearch;
    }
  | { ok: false; error: string };

function reprocessConfigError(): ReprocessPhaseResult {
  return {
    ok: false,
    error: "Manufacturer web enrichment requires OPENAI_API_KEY to be configured.",
  };
}

function reprocessEligibilityError(): ReprocessPhaseResult {
  return {
    ok: false,
    error:
      "Manufacturer and either Model # or Catalog # are required before re-running lookup.",
  };
}

/** One step of HITL manufacturer reprocess (client orchestrates order). */
export async function runManufacturerReprocessPhase(
  phase: ManufacturerReprocessPhase,
  line: FixtureScheduleLineDraft,
  hints: FixtureManufacturerReprocessHints,
  ctx: ReprocessPhaseContext = {}
): Promise<ReprocessPhaseResult> {
  if (isLeanFixturePipelineEnabled()) {
    return { ok: false, error: LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE };
  }
  if (!isOpenAiConfigured()) return reprocessConfigError();

  if (phase === "prepare") {
    const merged = coalesceScheduleModelFields(mergeHintsIntoLine(line, hints));
    if (!lineEligibleForManufacturerEnrich(merged)) {
      return reprocessEligibilityError();
    }
    return { ok: true, line: withSanitizedFixtureIdentifiers(merged) };
  }

  const merged = coalesceScheduleModelFields(mergeHintsIntoLine(line, hints));
  if (!lineEligibleForManufacturerEnrich(merged)) {
    return reprocessEligibilityError();
  }

  try {
    if (phase === "resolve_site") {
      const site = await resolveSiteForReprocess(merged, hints, ctx.organizationId);
      return { ok: true, line: merged, site };
    }

    if (phase === "search") {
      const site = ctx.site;
      if (!site) {
        return { ok: true, line: lineNotFoundWithoutSite(merged), site: undefined };
      }
      const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys([merged]);
      const agent = await runManufacturerLookupAgent({
        line: merged,
        site,
        scheduleExtraFieldKeys,
        organizationId: ctx.organizationId,
      });
      return { ok: true, line: agent.line, site };
    }

    if (phase === "capture_urls") {
      const site = await resolveSiteForReprocess(merged, hints, ctx.organizationId);
      let search = syntheticSearchFromHints(hints, site);
      const sanitized = await sanitizeReachableSearchUrls(search, {
        preserveBlockedUrls: true,
        scheduleModel: scheduleModelNumber(merged) ?? null,
        productName: scheduleProductName(merged) ?? null,
        manufacturer: merged.manufacturer?.trim() ?? null,
      });
      search = sanitized.search;
      if (!site) {
        const proof = await captureManufacturerProof(merged, search, undefined);
        return {
          ok: true,
          line: applyManufacturerEnrichmentToLine(merged, proof),
          search,
        };
      }
      const proof = await captureManufacturerProof(merged, search, site);
      return {
        ok: true,
        line: applyManufacturerEnrichmentToLine(merged, proof),
        site,
        search,
      };
    }

    if (phase === "capture_proof") {
      const site = ctx.site;
      const search = ctx.search;
      if (!site || !search) {
        return {
          ok: false,
          error: "Manufacturer search must complete before capturing proof.",
        };
      }
      const enriched = await applySearchEnrichment(merged, site, search);
      return { ok: true, line: enriched, site, search };
    }

    if (phase === "finalize") {
      return { ok: true, line: merged };
    }

    return { ok: false, error: `Unknown reprocess phase: ${phase}` };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Manufacturer reprocess failed.",
    };
  }
}

/**
 * Re-run manufacturer enrichment for one row using optional human hints (last resort).
 */
export async function reprocessFixtureManufacturerEnrichment(
  line: FixtureScheduleLineDraft,
  hints: FixtureManufacturerReprocessHints,
  options?: { organizationId?: string | null }
): Promise<ReprocessFixtureManufacturerResult> {
  if (isLeanFixturePipelineEnabled()) {
    return { ok: false, error: LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE };
  }
  const orgCtx = { organizationId: options?.organizationId };
  const prepare = await runManufacturerReprocessPhase("prepare", line, hints);
  if (!prepare.ok) return prepare;

  try {
    if (hasUserProvidedUrls(hints)) {
      const siteRes = await runManufacturerReprocessPhase(
        "resolve_site",
        prepare.line,
        hints,
        orgCtx
      );
      if (!siteRes.ok) return siteRes;
      const capture = await runManufacturerReprocessPhase(
        "capture_urls",
        siteRes.line,
        hints,
        { site: siteRes.site, ...orgCtx }
      );
      if (!capture.ok) return capture;
      return { ok: true, line: capture.line };
    }

    const siteRes = await runManufacturerReprocessPhase(
      "resolve_site",
      prepare.line,
      hints,
      orgCtx
    );
    if (!siteRes.ok) return siteRes;

    if (!siteRes.site) {
      return { ok: true, line: lineNotFoundWithoutSite(siteRes.line) };
    }

    const searchRes = await runManufacturerReprocessPhase(
      "search",
      siteRes.line,
      hints,
      { site: siteRes.site, ...orgCtx }
    );
    if (!searchRes.ok) return searchRes;

    if (searchRes.search) {
      const capture = await runManufacturerReprocessPhase(
        "capture_proof",
        searchRes.line,
        hints,
        { site: searchRes.site, search: searchRes.search, ...orgCtx }
      );
      if (!capture.ok) return capture;
      return { ok: true, line: capture.line };
    }

    return { ok: true, line: searchRes.line };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Manufacturer reprocess failed.",
    };
  }
}
