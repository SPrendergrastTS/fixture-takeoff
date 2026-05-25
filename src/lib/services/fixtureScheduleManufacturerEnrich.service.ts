import { isOpenAiConfigured } from "@/lib/env";
import {
  isLeanFixturePipelineEnabled,
  LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE,
} from "@/lib/services/fixturePipelineMode.service";
import { ExtractionCancelledError } from "@/lib/services/fixtureScheduleExtractionCancel.service";
import {
  resolveOfficialManufacturerSite,
  type BrandSearchAnchor,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { runManufacturerLookupAgent } from "@/lib/services/fixtureScheduleExtractionAgent.service";
import {
  BrandScratchpadPool,
} from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import { runBrandCrossFixturePhases } from "@/lib/services/fixtureManufacturerCrossFixtureOrchestrator.service";
import {
  BrandBatchLineTracker,
  prepareBrandBatchContext,
  startBrandSitemapBuild,
} from "@/lib/services/procurementAgent/batchSetup";
import {
  manufacturerProgressSlug,
  normalizeManufacturerKey,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  collectScheduleExtraFieldKeys,
  hasFilledFieldValues,
  listScheduleSpecGaps,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import { enrichmentWithOemFieldProvenance } from "@/lib/services/fixtureScheduleFieldProvenance.service";
import {
  type FixtureManufacturerEnrichment,
  type OfficialManufacturerSite,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  looksLikeScheduleNoteNotModel,
  scheduleModelNumber,
  scheduleProductName,
  withSanitizedFixtureIdentifiers,
  type FixtureScheduleLineDraft,
  type FixtureScheduleMfrEnrichProgress,
  type MfrEnrichPhase,
} from "@/schemas/fixtureSchedule";

export type MfrEnrichProgressCallback = (
  step: string,
  snapshot: FixtureScheduleMfrEnrichProgress
) => Promise<void>;

type MfrProgressPatch = {
  fixturePhases?: Record<string, MfrEnrichPhase>;
  activeTag?: string | null;
  activeKind?: string | null;
  brands?: FixtureScheduleMfrEnrichProgress["brands"];
};

function createMfrProgressEmitter(
  initial: FixtureScheduleMfrEnrichProgress,
  onProgress?: MfrEnrichProgressCallback
) {
  let state = initial;
  let chain: Promise<void> = Promise.resolve();

  const emit = (step: string, patch?: MfrProgressPatch): Promise<void> => {
    chain = chain.then(async () => {
      if (patch) {
        state = {
          ...state,
          brands: patch.brands ?? state.brands,
          activeTag:
            patch.activeTag === null
              ? undefined
              : patch.activeTag !== undefined
                ? patch.activeTag
                : state.activeTag,
          activeKind:
            patch.activeKind === null
              ? undefined
              : patch.activeKind !== undefined
                ? patch.activeKind
                : state.activeKind,
          fixturePhases: patch.fixturePhases
            ? { ...state.fixturePhases, ...patch.fixturePhases }
            : state.fixturePhases,
        };
      }
      await onProgress?.(step, state);
    });
    return chain;
  };

  return { emit, getState: () => state };
}

/** Max rows per extraction run (cost control). Rows beyond this are skipped with a warning. */
export const MAX_MANUFACTURER_ENRICH_LINES = 50;

/** Parallel fixture lookups within one manufacturer (same official site). */
export const MANUFACTURER_ENRICH_CONCURRENCY = 5;

/** Parallel brand batches (independent scratchpads); fixtures within a brand stay at MANUFACTURER_ENRICH_CONCURRENCY. */
export const MANUFACTURER_BRAND_BATCH_CONCURRENCY = 2;

/** Parallel manufacturer site resolutions (one web search per brand). */
export const MANUFACTURER_SITE_RESOLVE_CONCURRENCY = 4;

export function lineEligibleForManufacturerEnrich(line: FixtureScheduleLineDraft): boolean {
  if (!line.manufacturer?.trim()) return false;
  if (scheduleModelNumber(line) || scheduleProductName(line)) return true;
  const rawModel = line.model?.trim();
  if (rawModel && !looksLikeScheduleNoteNotModel(rawModel)) return true;
  const scheduleDesc = line.scheduleDescription?.trim() ?? "";
  if (scheduleDesc.length >= 12) return true;
  const executiveDesc = line.description?.trim() ?? "";
  if (executiveDesc.length >= 12) return true;
  return false;
}

/** Progress + batch metrics: failed only when lookup found nothing usable. */
export function manufacturerEnrichmentLookupFailed(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  if (!enrichment) return true;
  const hasUrl = Boolean(
    enrichment.primaryDocumentUrl?.trim() ||
      enrichment.productPageUrl?.trim() ||
      enrichment.specSheetUrl?.trim()
  );
  if (enrichment.status === "verified") return false;
  if (enrichment.status === "incomplete") return false;
  if (enrichment.status === "low_confidence") return !hasUrl;
  if (enrichment.status === "reseller_blocked") return true;
  return enrichment.status === "not_found" || enrichment.status === "error";
}

/** True when OEM proof supports filling an empty schedule product name. */
export function enrichmentAllowsProductNameFill(
  enrichment: FixtureManufacturerEnrichment
): boolean {
  if (!enrichment.filledFields?.productName?.trim()) return false;
  if (enrichment.status === "error" || enrichment.status === "reseller_blocked") return false;
  if (!enrichment.modelMatchOnPage) return false;
  if (
    !enrichment.primaryDocumentUrl?.trim() &&
    !enrichment.productPageUrl?.trim() &&
    !enrichment.specSheetUrl?.trim()
  ) {
    return false;
  }
  if (enrichment.status === "verified") return true;
  if (enrichment.status === "incomplete") return true;
  return enrichment.confidence >= 0.72;
}

/** True when manufacturer URLs or proof exist and we may merge gap fields. */
export function enrichmentAllowsGapFill(enrichment: FixtureManufacturerEnrichment): boolean {
  if (enrichment.status === "error" || enrichment.status === "reseller_blocked") return false;
  if (!enrichment.modelMatchOnPage) return false;
  if (!hasFilledFieldValues(enrichment.filledFields, enrichment.filledExtraFields)) {
    return false;
  }
  if (
    !enrichment.primaryDocumentUrl?.trim() &&
    !enrichment.officialManufacturerDomain?.trim()
  ) {
    return false;
  }

  if (enrichment.status === "verified") return true;
  if (enrichment.status === "incomplete") return true;

  // Near-match on spec sheet: accept OEM-filled gaps with human-review flags.
  if (
    enrichment.status === "low_confidence" &&
    enrichment.specSheetUrl?.trim() &&
    enrichment.confidence >= 0.72
  ) {
    return true;
  }

  return false;
}

export function applyManufacturerEnrichmentToLine(
  line: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment
): FixtureScheduleLineDraft {
  const canFillSpecs = enrichmentAllowsGapFill(enrichment);
  const canFillProductName = enrichmentAllowsProductNameFill(enrichment);
  if (!canFillSpecs && !canFillProductName) {
    return {
      ...line,
      manufacturerEnrichment: enrichmentWithOemFieldProvenance(line, enrichment),
    };
  }

  const filled = enrichment.filledFields ?? {};
  const filledExtra = enrichment.filledExtraFields ?? {};
  const pick = <T extends string | null | undefined>(current: T, next: T | undefined): T =>
    (current?.trim() ? current : next ?? current) as T;

  const extras = { ...(line.extraFields ?? {}) };
  for (const [key, value] of Object.entries(filledExtra)) {
    if (!value?.trim()) continue;
    if (!extras[key]?.trim()) extras[key] = value.trim();
  }
  for (const [key, value] of Object.entries(enrichment.oemAdditionalFields ?? {})) {
    if (!value?.trim()) continue;
    if (!extras[key]?.trim()) extras[key] = value.trim();
  }
  const extraFields = Object.keys(extras).length > 0 ? extras : undefined;

  const scheduleIds = [
    ...(line.scheduleImageStoredFileIds ?? []),
    ...(enrichment.scheduleImageStoredFileIds ?? []),
  ];
  const seen = new Set<string>();
  const scheduleImageStoredFileIds = scheduleIds.filter((id) => {
    const t = id?.trim();
    if (!t || seen.has(t)) return false;
    seen.add(t);
    return true;
  });
  const scheduleImageStoredFileId =
    line.scheduleImageStoredFileId ??
    enrichment.scheduleImageStoredFileId ??
    scheduleImageStoredFileIds[0] ??
    null;

  return {
    ...line,
    scheduleImageStoredFileId,
    scheduleImageStoredFileIds: scheduleImageStoredFileIds.length
      ? scheduleImageStoredFileIds
      : undefined,
    productName: pick(line.productName, filled.productName),
    lampType: pick(line.lampType, filled.lampType),
    wattage: pick(line.wattage, filled.wattage),
    load: pick(line.load, filled.load),
    wattsPerFoot: pick(line.wattsPerFoot, filled.wattsPerFoot),
    voltage: pick(line.voltage, filled.voltage),
    mounting: pick(line.mounting, filled.mounting),
    dimming: pick(line.dimming, filled.dimming),
    colorTemp: pick(line.colorTemp, filled.colorTemp),
    lumens: pick(line.lumens, filled.lumens),
    driver: pick(line.driver, filled.driver),
    extraFields,
    manufacturerEnrichment: enrichmentWithOemFieldProvenance(line, {
      ...enrichment,
      scheduleImageStoredFileId,
      scheduleImageStoredFileIds: scheduleImageStoredFileIds.length
        ? scheduleImageStoredFileIds
        : undefined,
    }),
  };
}

type EligibleFixture = { line: FixtureScheduleLineDraft; index: number };

function groupEligibleByBrandOrder(
  eligible: EligibleFixture[]
): { brandKey: string; fixtures: EligibleFixture[] }[] {
  const byBrand = new Map<string, EligibleFixture[]>();
  const brandOrder: string[] = [];

  for (const item of eligible) {
    const brandKey = normalizeManufacturerKey(item.line.manufacturer!.trim());
    if (!byBrand.has(brandKey)) {
      brandOrder.push(brandKey);
      byBrand.set(brandKey, []);
    }
    byBrand.get(brandKey)!.push(item);
  }

  return brandOrder.map((brandKey) => ({
    brandKey,
    fixtures: byBrand.get(brandKey) ?? [],
  }));
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const i = nextIndex++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]!, i);
    }
  }

  const workers = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

type EnrichOneResult = {
  index: number;
  line: FixtureScheduleLineDraft;
  verified: boolean;
  failed: boolean;
};

function enrichmentToBrandAnchor(
  enrichment: FixtureManufacturerEnrichment,
  site: OfficialManufacturerSite
): BrandSearchAnchor | null {
  if (
    !enrichment.primaryDocumentUrl?.trim() &&
    !enrichment.productPageUrl?.trim() &&
    !enrichment.specSheetUrl?.trim()
  ) {
    return null;
  }
  return {
    productPageUrl: enrichment.productPageUrl ?? null,
    specSheetUrl: enrichment.specSheetUrl ?? null,
    productImageUrl: enrichment.productImageUrl ?? null,
    notes: enrichment.notes ?? null,
  };
}

function pickBrandAnchorFromResults(
  results: EnrichOneResult[],
  site: OfficialManufacturerSite
): BrandSearchAnchor | null {
  for (const result of results) {
    const enrichment = result.line.manufacturerEnrichment;
    if (!enrichment) continue;
    const anchor = enrichmentToBrandAnchor(enrichment, site);
    if (anchor) return anchor;
  }
  return null;
}

function modelLookupFailedOnResolvedSite(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  if (!enrichment?.officialManufacturerDomain?.trim()) return false;
  if (enrichment.primaryDocumentUrl?.trim()) return false;
  if (enrichment.productPageUrl?.trim() || enrichment.specSheetUrl?.trim()) return false;
  return enrichment.status === "error" || enrichment.status === "not_found";
}

/** Re-run manufacturer web enrichment for a single schedule row (no batch progress). */
export async function enrichSingleFixtureLine(
  line: FixtureScheduleLineDraft,
  site: OfficialManufacturerSite | undefined
): Promise<FixtureScheduleLineDraft> {
  line = withSanitizedFixtureIdentifiers(line);
  const progress = createMfrProgressEmitter({
    tags: [line.tag],
    total: 1,
    fixturePhases: { [line.tag]: "pending" },
  });
  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys([line]);
  const result = await enrichOneFixtureLine(line, 0, 0, 1, site, progress, scheduleExtraFieldKeys);
  return result.line;
}

async function enrichOneFixtureLine(
  line: FixtureScheduleLineDraft,
  index: number,
  position: number,
  total: number,
  site: OfficialManufacturerSite | undefined,
  progress: ReturnType<typeof createMfrProgressEmitter>,
  scheduleExtraFieldKeys: readonly string[],
  brandAnchor?: BrandSearchAnchor | null,
  organizationId?: string | null,
  batchContext?: Awaited<ReturnType<typeof prepareBrandBatchContext>> | null,
  scratchpad?: import("@/lib/services/fixtureManufacturerBrandScratchpad.service").BrandScratchpad | null
): Promise<EnrichOneResult> {
  line = withSanitizedFixtureIdentifiers(line);
  const n = String(position + 1);
  const totalStr = String(total);
  const tag = line.tag;

  const fixtureStep = async (
    kind: MfrEnrichPhase,
    stepKey: string
  ): Promise<void> => {
    await progress.emit(`mfr:${stepKey}:${tag}:${n}:${totalStr}`, {
      fixturePhases: { [tag]: kind },
      activeTag: tag,
      activeKind: stepKey,
    });
  };

  const finish = async (result: EnrichOneResult): Promise<EnrichOneResult> => {
    const suffix = `${tag}:${n}:${totalStr}`;
    const phase: MfrEnrichPhase = result.failed ? "error" : "done";
    await progress.emit(result.failed ? `mfr:error:${suffix}` : `mfr:done:${suffix}`, {
      fixturePhases: { [tag]: phase },
      activeTag: null,
      activeKind: null,
    });
    return result;
  };

  if (!site) {
    return finish({
      index,
      line: {
        ...line,
        manufacturerEnrichment: {
          status: "not_found",
          confidence: 0,
          notes: "Could not resolve official manufacturer website for this brand.",
          searchedAt: new Date().toISOString(),
        },
      },
      verified: false,
      failed: true,
    });
  }

  try {
    await fixtureStep("web_search", "web_search");
    await fixtureStep("download_proof", "download_proof");
    const agent = await runManufacturerLookupAgent({
      line,
      site,
      scheduleExtraFieldKeys,
      brandAnchor,
      organizationId,
      batchContext,
      scratchpad,
    });
    await fixtureStep("fill_fields", "fill_fields");
    return finish({
      index,
      line: agent.line,
      verified: agent.verified,
      failed: agent.failed,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Enrichment failed";
    return finish({
      index,
      line: {
        ...line,
        manufacturerEnrichment: {
          status: "error",
          confidence: 0,
          officialManufacturerDomain: site.officialDomain,
          notes: msg.slice(0, 300),
          searchedAt: new Date().toISOString(),
        },
      },
      verified: false,
      failed: true,
    });
  }
}

/**
 * Re-run OEM lookup only for eligible rows that did not reach verified/incomplete.
 * Merges results back into the full line list by tag.
 */
export async function reEnrichUnconfirmedOemLines(
  lines: FixtureScheduleLineDraft[],
  options?: {
    organizationId?: string | null;
    onProgress?: MfrEnrichProgressCallback;
    shouldAbort?: () => boolean | Promise<boolean>;
    onRowCheckpoint?: (tag: string) => Promise<void>;
    onPreviewLines?: (lines: FixtureScheduleLineDraft[]) => Promise<void>;
  }
): Promise<{ lines: FixtureScheduleLineDraft[]; warnings: string[] }> {
  const pending = lines.filter((line) => {
    if (!lineEligibleForManufacturerEnrich(line)) return false;
    const status = line.manufacturerEnrichment?.status;
    return status !== "verified" && status !== "incomplete";
  });
  if (pending.length === 0) {
    return { lines, warnings: [] };
  }
  const previewOptions = options?.onPreviewLines
    ? {
        ...options,
        onPreviewLines: async (partialLines: FixtureScheduleLineDraft[]) => {
          const byTag = new Map(
            partialLines.map((line) => [line.tag.trim().toUpperCase(), line] as const)
          );
          const merged = lines.map(
            (line) => byTag.get(line.tag.trim().toUpperCase()) ?? line
          );
          await options.onPreviewLines!(merged);
        },
      }
    : options;
  const result = await enrichFixtureLinesFromManufacturerWeb(pending, previewOptions);
  const byTag = new Map(
    result.lines.map((line) => [line.tag.trim().toUpperCase(), line] as const)
  );
  const merged = lines.map(
    (line) => byTag.get(line.tag.trim().toUpperCase()) ?? line
  );
  return { lines: merged, warnings: result.warnings };
}

/**
 * Enrich schedule lines: resolve each manufacturer's official site once, then look up fixtures on that domain.
 */
export async function enrichFixtureLinesFromManufacturerWeb(
  lines: FixtureScheduleLineDraft[],
  options?: {
    organizationId?: string | null;
    onProgress?: MfrEnrichProgressCallback;
    shouldAbort?: () => boolean | Promise<boolean>;
    /** Persist per-row enrich checkpoint (e.g. traceJson tag list). */
    onRowCheckpoint?: (tag: string) => Promise<void>;
    /** Partial preview snapshot while manufacturer lookup is still running. */
    onPreviewLines?: (lines: FixtureScheduleLineDraft[]) => Promise<void>;
  }
): Promise<{ lines: FixtureScheduleLineDraft[]; warnings: string[] }> {
  if (isLeanFixturePipelineEnabled()) {
    return { lines, warnings: [LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE] };
  }

  const checkAbort = async () => {
    if (options?.shouldAbort && (await options.shouldAbort())) {
      throw new ExtractionCancelledError();
    }
  };
  const warnings: string[] = [];
  if (!isOpenAiConfigured()) {
    warnings.push(
      "Manufacturer web enrichment skipped: OPENAI_API_KEY is required for web search."
    );
    return { lines, warnings };
  }

  const eligibleAll = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => lineEligibleForManufacturerEnrich(line));

  if (eligibleAll.length > MAX_MANUFACTURER_ENRICH_LINES) {
    warnings.push(
      `Manufacturer enrichment capped at ${MAX_MANUFACTURER_ENRICH_LINES} of ${eligibleAll.length} eligible fixture(s). Re-run enrichment on remaining rows after commit.`
    );
  }

  const eligible = eligibleAll.slice(0, MAX_MANUFACTURER_ENRICH_LINES);

  if (eligible.length === 0) {
    return { lines, warnings };
  }

  const gapCount = eligible.reduce(
    (sum, { line }) => sum + listScheduleSpecGaps(line).length,
    0
  );
  if (gapCount > 0) {
    warnings.push(
      `Manufacturer web enrichment will try to fill ${gapCount} empty spec field(s) across ${eligible.length} fixture(s).`
    );
  }

  const out = [...lines];
  const total = eligible.length;
  const tagList = eligible.map(({ line }) => line.tag);
  const initTags = tagList.join(",");

  const brandEntries = [
    ...new Map(
      eligible.map(({ line }) => {
        const name = line.manufacturer!.trim();
        return [normalizeManufacturerKey(name), name] as const;
      })
    ).entries(),
  ];
  const brandTotal = brandEntries.length;

  const tagsByBrandSlug: Record<string, string[]> = {};
  for (const { line } of eligible) {
    const slug = manufacturerProgressSlug(line.manufacturer!.trim());
    (tagsByBrandSlug[slug] ??= []).push(line.tag);
  }

  const progress = createMfrProgressEmitter(
    {
      tags: tagList,
      total,
      fixturePhases: Object.fromEntries(tagList.map((t) => [t, "pending" as MfrEnrichPhase])),
      brands: brandEntries.map(([, name]) => ({
        slug: manufacturerProgressSlug(name),
        name,
        phase: "pending" as const,
      })),
      tagsByBrandSlug,
    },
    options?.onProgress
  );

  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys(eligible.map((e) => e.line));

  await checkAbort();
  await progress.emit(`mfr:init:${initTags}:${total}`);
  await progress.emit(`mfr:brands:${brandTotal}`);

  const siteByBrandKey = new Map<string, OfficialManufacturerSite>();
  const scratchpadPool = new BrandScratchpadPool();
  const sitemapPromiseByBrand = new Map<string, Promise<void>>();

  await mapWithConcurrency(
    brandEntries,
    MANUFACTURER_SITE_RESOLVE_CONCURRENCY,
    async ([key, displayName], i) => {
      await checkAbort();
      const slug = manufacturerProgressSlug(displayName);
      const brands = progress.getState().brands?.map((b) =>
        b.slug === slug ? { ...b, phase: "resolving" as const } : b
      );
      await progress.emit(`mfr:brand_site:${slug}:${i + 1}:${brandTotal}`, { brands });

      const site = await resolveOfficialManufacturerSite(
        displayName,
        options?.organizationId
      );
      if (site) {
        siteByBrandKey.set(key, site);
        const scratchpad = scratchpadPool.getOrCreate({
          manufacturer: displayName,
          officialDomain: site.officialDomain ?? null,
        });
        sitemapPromiseByBrand.set(
          key,
          startBrandSitemapBuild({ scratchpad, site })
        );
      }

      const brandsAfter = progress.getState().brands?.map((b) =>
        b.slug === slug
          ? {
              ...b,
              phase: site ? ("done" as const) : ("failed" as const),
              domain: site?.officialDomain,
            }
          : b
      );
      await progress.emit(`mfr:brand_site:${slug}:${i + 1}:${brandTotal}`, {
        brands: brandsAfter,
      });
    }
  );

  const resolvedBrands = siteByBrandKey.size;
  if (resolvedBrands > 0) {
    warnings.push(
      `Resolved official websites for ${resolvedBrands} of ${brandTotal} manufacturer brand(s).`
    );
  }
  if (resolvedBrands < brandTotal) {
    warnings.push(
      `${brandTotal - resolvedBrands} manufacturer brand(s) could not be matched to an official site.`
    );
  }

  const enrichFixture = async (
    { line, index }: EligibleFixture,
    position: number,
    brandAnchor?: BrandSearchAnchor | null,
    batchContext?: Awaited<ReturnType<typeof prepareBrandBatchContext>> | null,
    scratchpad?: import("@/lib/services/fixtureManufacturerBrandScratchpad.service").BrandScratchpad | null,
    onRowComplete?: (tag: string) => Promise<void>
  ): Promise<EnrichOneResult> => {
    const brandKey = normalizeManufacturerKey(line.manufacturer!.trim());
    const site = siteByBrandKey.get(brandKey);
    const result = await enrichOneFixtureLine(
      line,
      index,
      position,
      total,
      site,
      progress,
      scheduleExtraFieldKeys,
      brandAnchor,
      options?.organizationId,
      batchContext,
      scratchpad
    );
    await onRowComplete?.(line.tag);
    return result;
  };

  let results: EnrichOneResult[];

  const brandBatches = groupEligibleByBrandOrder(eligible);
  let positionOffset = 0;
  const batchesWithOffset = brandBatches.map((batch) => {
    const offset = positionOffset;
    positionOffset += batch.fixtures.length;
    return { ...batch, positionOffset: offset };
  });

  const batchResultGroups = await mapWithConcurrency(
    batchesWithOffset,
    MANUFACTURER_BRAND_BATCH_CONCURRENCY,
    async ({ brandKey, fixtures, positionOffset: batchPosition }) => {
      await checkAbort();
      const displayName = fixtures[0]?.line.manufacturer?.trim() ?? brandKey;
      const slug = manufacturerProgressSlug(displayName);
      const batchSize = fixtures.length;

      await progress.emit(`mfr:brand_enrich:${slug}:1:1`, {
        activeTag: fixtures[0]?.line.tag ?? null,
        activeKind: "brand_batch",
      });

      const site = siteByBrandKey.get(brandKey);
      const scratchpad = scratchpadPool.getOrCreate({
        manufacturer: displayName,
        officialDomain: site?.officialDomain ?? null,
      });
      const lineTracker = new BrandBatchLineTracker(
        fixtures.map((f) => ({ index: f.index, line: f.line }))
      );
      const batchContext = site
        ? await prepareBrandBatchContext({
            scratchpad,
            site,
            sitemapPromise: sitemapPromiseByBrand.get(brandKey),
            lineTracker,
          })
        : null;

      let batchResults = await mapWithConcurrency(
        fixtures,
        MANUFACTURER_ENRICH_CONCURRENCY,
        async (item, i) => {
          await checkAbort();
          const upgraded = lineTracker.getUpgradedLine(item.index);
          if (upgraded) {
            const enrichment = upgraded.manufacturerEnrichment;
            return {
              index: item.index,
              line: upgraded,
              verified: enrichment?.status === "verified",
              failed: manufacturerEnrichmentLookupFailed(enrichment),
            } satisfies EnrichOneResult;
          }
          const result = await enrichFixture(
            item,
            batchPosition + i,
            undefined,
            batchContext,
            scratchpad,
            options?.onRowCheckpoint
          );
          lineTracker.markComplete(result.line);
          return result;
        }
      );

      if (site) {
        const brandAnchor = pickBrandAnchorFromResults(batchResults, site);
        if (brandAnchor) {
          const failedIndices = batchResults
            .map((result, i) =>
              modelLookupFailedOnResolvedSite(result.line.manufacturerEnrichment) ? i : -1
            )
            .filter((i) => i >= 0);

          const retried = [...batchResults];
          await mapWithConcurrency(failedIndices, MANUFACTURER_ENRICH_CONCURRENCY, async (i) => {
            const result = batchResults[i]!;
            await checkAbort();
            await progress.emit(
              `mfr:web_search:${result.line.tag}:${batchPosition + i + 1}:${total}`,
              {
                fixturePhases: { [result.line.tag]: "web_search" },
                activeTag: result.line.tag,
                activeKind: "web_search_retry",
              }
            );
            retried[i] = await enrichFixture(
              fixtures[i]!,
              batchPosition + i,
              brandAnchor,
              batchContext,
              scratchpad,
              options?.onRowCheckpoint
            );
          });
          batchResults = retried;
        }
      }

      for (let i = 0; i < batchResults.length; i++) {
        const upgraded = lineTracker.getUpgradedLine(batchResults[i]!.index);
        if (upgraded) {
          const enrichment = upgraded.manufacturerEnrichment;
          batchResults[i] = {
            index: batchResults[i]!.index,
            line: upgraded,
            verified: enrichment?.status === "verified",
            failed: manufacturerEnrichmentLookupFailed(enrichment),
          };
        }
      }

      try {
        const crossInput = batchResults.map((r) => ({ index: r.index, line: r.line }));
        const cross = await runBrandCrossFixturePhases({
          scratchpad,
          fixtures: crossInput,
          site,
          organizationId: options?.organizationId,
          shouldAbort: options?.shouldAbort,
        });
        const newLineByIndex = new Map(cross.fixtures.map((f) => [f.index, f.line] as const));
        batchResults = batchResults.map((r) => {
          const next = newLineByIndex.get(r.index);
          if (!next || next === r.line) return r;
          const ne = next.manufacturerEnrichment;
          const upgraded =
            ne?.status === "verified" ||
            Boolean(ne?.specSheetUrl?.trim()) ||
            Boolean(ne?.productPageUrl?.trim());
          return upgraded
            ? { ...r, line: next, verified: ne?.status === "verified", failed: false }
            : { ...r, line: next };
        });
        if (cross.summary.totalUpgraded > 0) {
          warnings.push(
            `Cross-fixture rescue upgraded ${cross.summary.totalUpgraded} fixture(s) for ${displayName}.`
          );
        }
      } catch (e) {
        if (e instanceof ExtractionCancelledError) throw e;
      }

      await progress.emit(`mfr:brand_enrich:${slug}:${batchSize}:${batchSize}`, {
        activeTag: null,
        activeKind: null,
      });

      for (const result of batchResults) {
        out[result.index] = result.line;
      }
      if (options?.onPreviewLines) {
        await options.onPreviewLines([...out]);
      }

      return batchResults;
    }
  );

  results = batchResultGroups.flat();

  let verified = 0;
  let failed = 0;
  let gapFilled = 0;

  for (const result of results) {
    out[result.index] = result.line;
    if (result.verified) verified++;
    else if (result.failed) failed++;

    const before = eligible.find((e) => e.index === result.index)?.line;
    if (before) {
      const gapsBefore = listScheduleSpecGaps(before).length;
      const gapsAfter = listScheduleSpecGaps(result.line).length;
      if (gapsAfter < gapsBefore) gapFilled += gapsBefore - gapsAfter;
    }
  }

  if (verified > 0) {
    warnings.push(
      `Manufacturer web enrichment verified ${verified} of ${eligible.length} fixture(s) on official sites (with proof).`
    );
  }
  if (gapFilled > 0) {
    warnings.push(
      `Filled ${gapFilled} empty spec field(s) from manufacturer pages (schedule values were not overwritten).`
    );
  }
  if (failed > 0 && verified === 0) {
    warnings.push(
      `Manufacturer web enrichment could not verify ${failed} fixture(s) on official manufacturer sites.`
    );
  }

  return { lines: out, warnings };
}
