/**
 * Pre-batch setup — sitemap index + URL templates before first fixture lookup.
 */

import { buildBrandSitemap } from "@/lib/services/fixtureManufacturerBrandSitemap.service";
import { modelFamilyFromSchedule } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  inferUrlTemplate,
  type UrlTemplate,
} from "@/lib/services/fixtureManufacturerUrlTemplate.service";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

export type BrandBatchContext = {
  scratchpad: BrandScratchpad;
  productUrlTemplate: UrlTemplate | null;
  specUrlTemplate: UrlTemplate | null;
  sitemapReady: boolean;
  /** Overlapped sitemap build — await only when sitemap_lookup runs. */
  sitemapPromise?: Promise<void>;
  lineTracker?: BrandBatchLineTracker;
};

/** Shared mutable batch state for inline peer cascade during parallel enrich. */
export class BrandBatchLineTracker {
  private readonly linesByTag = new Map<
    string,
    { index: number; line: FixtureScheduleLineDraft }
  >();
  private readonly pendingTags = new Set<string>();
  private readonly upgradedByIndex = new Map<number, FixtureScheduleLineDraft>();
  private inlinePeerAttempts = 0;
  private readonly maxInlinePeerAttempts: number;

  constructor(
    fixtures: { index: number; line: FixtureScheduleLineDraft }[],
    maxInlinePeerAttempts = 8
  ) {
    this.maxInlinePeerAttempts = maxInlinePeerAttempts;
    for (const fixture of fixtures) {
      const tag = fixture.line.tag.trim().toUpperCase();
      this.linesByTag.set(tag, fixture);
      this.pendingTags.add(tag);
    }
  }

  getUpgradedLine(index: number): FixtureScheduleLineDraft | undefined {
    return this.upgradedByIndex.get(index);
  }

  markComplete(line: FixtureScheduleLineDraft): void {
    const tag = line.tag.trim().toUpperCase();
    const entry = this.linesByTag.get(tag);
    if (entry) {
      this.linesByTag.set(tag, { index: entry.index, line });
    }
    this.pendingTags.delete(tag);
  }

  markUpgraded(index: number, line: FixtureScheduleLineDraft): void {
    this.upgradedByIndex.set(index, line);
    this.markComplete(line);
  }

  canRunInlinePeer(): boolean {
    return this.inlinePeerAttempts < this.maxInlinePeerAttempts;
  }

  recordInlinePeerAttempt(): void {
    this.inlinePeerAttempts++;
  }

  getPendingSameFamily(
    successLine: FixtureScheduleLineDraft
  ): { index: number; line: FixtureScheduleLineDraft }[] {
    const successTag = successLine.tag.trim().toUpperCase();
    const family = modelFamilyFromSchedule(scheduleModelNumber(successLine));
    if (!family) return [];

    const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
    for (const tag of this.pendingTags) {
      if (tag === successTag) continue;
      const entry = this.linesByTag.get(tag);
      if (!entry) continue;
      const siblingFamily = modelFamilyFromSchedule(scheduleModelNumber(entry.line));
      if (siblingFamily !== family) continue;
      out.push(entry);
    }
    return out;
  }
}

/** Start sitemap fetch without blocking the brand batch (overlap with first lookups). */
export function startBrandSitemapBuild(input: {
  scratchpad: BrandScratchpad;
  site: OfficialManufacturerSite;
}): Promise<void> {
  if (input.scratchpad.sitemap?.entries.length) {
    return Promise.resolve();
  }
  if (!input.site.officialDomain?.trim()) {
    return Promise.resolve();
  }

  return (async () => {
    try {
      input.scratchpad.sitemap = await buildBrandSitemap(
        input.site.officialDomain,
        input.site.allowedDomains
      );
    } catch {
      /* best-effort */
    }
  })();
}

/** Build URL templates from peers; sitemap may still be in flight. */
export async function prepareBrandBatchContext(input: {
  scratchpad: BrandScratchpad;
  site: OfficialManufacturerSite | undefined;
  seedLines?: readonly FixtureScheduleLineDraft[];
  sitemapPromise?: Promise<void>;
  lineTracker?: BrandBatchLineTracker;
}): Promise<BrandBatchContext> {
  const { scratchpad, site } = input;

  for (const line of input.seedLines ?? []) {
    scratchpad.recordPeer(line);
  }

  const sitemapReady = Boolean(scratchpad.sitemap?.entries.length);

  const peers = scratchpad.getPeers();
  const productUrls = peers.map((p) => p.productPageUrl).filter(Boolean) as string[];
  const specUrls = peers.map((p) => p.specSheetUrl).filter(Boolean) as string[];

  const productUrlTemplate = inferUrlTemplate(productUrls);
  const specUrlTemplate = inferUrlTemplate(specUrls);

  return {
    scratchpad,
    productUrlTemplate,
    specUrlTemplate,
    sitemapReady,
    sitemapPromise: input.sitemapPromise,
    lineTracker: input.lineTracker,
  };
}

/** Refresh sitemapReady after the overlapped promise settles. */
export async function awaitBrandSitemap(batchContext: BrandBatchContext): Promise<boolean> {
  if (batchContext.sitemapReady) return true;
  if (batchContext.sitemapPromise) {
    await batchContext.sitemapPromise.catch(() => {});
  }
  const ready = Boolean(batchContext.scratchpad.sitemap?.entries.length);
  batchContext.sitemapReady = ready;
  return ready;
}
