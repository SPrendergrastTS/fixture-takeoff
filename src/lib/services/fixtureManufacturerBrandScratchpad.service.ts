/**
 * Per-brand-per-run working memory used by the cross-fixture reasoning steps
 * (Phase A peer templates, Phase B sitemap index, Phase C reflection, Phase D
 * verification). Lives only for the duration of one extraction run.
 *
 * Pure data + helpers — no I/O.
 */

import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { scheduleModelNumber, scheduleProductName } from "@/schemas/fixtureSchedule";
import {
  inferUrlTemplate,
  type UrlTemplate,
} from "@/lib/services/fixtureManufacturerUrlTemplate.service";
import { normalizeManufacturerKey } from "@/lib/services/fixtureManufacturerWeb.service";
import type { ProcurementAction } from "@/schemas/procurementAgent";

export type BrandPeer = {
  tag: string;
  productName: string | null;
  model: string | null;
  productPageUrl: string | null;
  specSheetUrl: string | null;
  status: "verified" | "low_confidence";
};

export type BrandSitemapEntry = {
  url: string;
  /** Lowercased path segments split on `/` and `-` for token-shingle matching. */
  tokens: string[];
};

export type BrandSitemap = {
  fetchedAt: number;
  entries: BrandSitemapEntry[];
  source: "sitemap.xml" | "sitemap_index" | "robots" | "none";
};

export class BrandScratchpad {
  readonly brandKey: string;
  readonly officialDomain: string | null;
  readonly displayName: string;

  private peers: BrandPeer[] = [];
  private attemptedUrls = new Set<string>();
  private attemptedProcurementActions = new Set<string>();
  private cachedProductTemplate: UrlTemplate | null | undefined;
  private cachedSpecTemplate: UrlTemplate | null | undefined;
  sitemap: BrandSitemap | null = null;

  constructor(input: {
    brandKey: string;
    officialDomain: string | null;
    displayName: string;
  }) {
    this.brandKey = input.brandKey;
    this.officialDomain = input.officialDomain;
    this.displayName = input.displayName;
  }

  /** Capture every URL we've tried so retries don't loop on duds. */
  markAttempted(url: string | null | undefined): void {
    const u = url?.trim();
    if (!u) return;
    this.attemptedUrls.add(u);
  }

  wasAttempted(url: string): boolean {
    return this.attemptedUrls.has(url.trim());
  }

  /** Record a procurement/rescue strategy so later tiers skip duplicate work. */
  markProcurementActionAttempted(action: string | ProcurementAction): void {
    const key = action.trim();
    if (!key) return;
    this.attemptedProcurementActions.add(key);
  }

  wasProcurementActionAttempted(action: string | ProcurementAction): boolean {
    return this.attemptedProcurementActions.has(action.trim());
  }

  getAttemptedProcurementActions(): readonly string[] {
    return [...this.attemptedProcurementActions];
  }

  /** Record a successful or near-success enrichment as a peer. */
  recordPeer(line: FixtureScheduleLineDraft): void {
    const e = line.manufacturerEnrichment;
    if (!e) return;
    if (e.status !== "verified" && e.status !== "low_confidence") return;

    const hasUrl = Boolean(e.productPageUrl?.trim() || e.specSheetUrl?.trim());
    if (!hasUrl) return;

    const tag = line.tag.trim().toUpperCase();
    // Replace if we already had this peer (later attempts may be richer).
    this.peers = this.peers.filter((p) => p.tag !== tag);
    this.peers.push({
      tag,
      productName: scheduleProductName(line),
      model: scheduleModelNumber(line),
      productPageUrl: e.productPageUrl ?? null,
      specSheetUrl: e.specSheetUrl ?? null,
      status: e.status,
    });

    // Bust cached templates — fresh peer can refine the inference.
    this.cachedProductTemplate = undefined;
    this.cachedSpecTemplate = undefined;
  }

  getPeers(): readonly BrandPeer[] {
    return this.peers;
  }

  /** Verified peers preferred; falls back to low_confidence with URLs. */
  getPeersForTemplate(min = 2): BrandPeer[] {
    const verified = this.peers.filter((p) => p.status === "verified");
    if (verified.length >= min) return verified;
    return this.peers;
  }

  getProductPageTemplate(): UrlTemplate | null {
    if (this.cachedProductTemplate !== undefined) return this.cachedProductTemplate;
    const peers = this.getPeersForTemplate();
    const urls = peers.map((p) => p.productPageUrl).filter((u): u is string => Boolean(u?.trim()));
    this.cachedProductTemplate = inferUrlTemplate(urls);
    return this.cachedProductTemplate;
  }

  getSpecSheetTemplate(): UrlTemplate | null {
    if (this.cachedSpecTemplate !== undefined) return this.cachedSpecTemplate;
    const peers = this.getPeersForTemplate();
    const urls = peers.map((p) => p.specSheetUrl).filter((u): u is string => Boolean(u?.trim()));
    this.cachedSpecTemplate = inferUrlTemplate(urls);
    return this.cachedSpecTemplate;
  }
}

/**
 * Per-run pool. Brand key matches `normalizeManufacturerKey(line.manufacturer)`.
 */
export class BrandScratchpadPool {
  private byBrand = new Map<string, BrandScratchpad>();

  getOrCreate(input: {
    manufacturer: string;
    officialDomain: string | null;
  }): BrandScratchpad {
    const brandKey = normalizeManufacturerKey(input.manufacturer.trim());
    const existing = this.byBrand.get(brandKey);
    if (existing) return existing;
    const created = new BrandScratchpad({
      brandKey,
      officialDomain: input.officialDomain,
      displayName: input.manufacturer.trim(),
    });
    this.byBrand.set(brandKey, created);
    return created;
  }

  get(brandKey: string): BrandScratchpad | undefined {
    return this.byBrand.get(brandKey);
  }
}
