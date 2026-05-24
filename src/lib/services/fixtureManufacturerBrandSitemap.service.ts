/**
 * Phase B — brand sitemap / product index.
 *
 * Once per brand per run, fetch the official site's sitemap(s) and build a
 * lightweight product index keyed by URL path tokens. When a fixture failed
 * earlier phases, look it up in the index by token-shingle overlap with its
 * product name and model.
 *
 * Best-effort: cap fetch size + URL count; skip gracefully on missing/broken
 * sitemaps; respect robots.txt's `Sitemap:` directive when present.
 */

import {
  assertUrlSafeForFetch,
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  modelSearchTokens,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  attachPeerTemplateNote,
  type CrossFixtureRetryReason,
  type BrandRescueSummary,
} from "@/lib/services/fixtureManufacturerCrossFixture.service";
import {
  type BrandScratchpad,
  type BrandSitemap,
  type BrandSitemapEntry,
} from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import { fetchedDocumentGroundsLine } from "@/lib/services/fixtureManufacturerCatalogGroundingFetch.service";
import { needsManufacturerDocumentCompletion } from "@/lib/services/fixtureManufacturerCompletion.service";
import { applyManufacturerEnrichmentToLine } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { collectScheduleExtraFieldKeys } from "@/lib/services/fixtureScheduleManufacturerGaps";
import { openAiFixtureManufacturerSearchSchema } from "@/schemas/fixtureManufacturerEnrichment";
import {
  type OfficialManufacturerSite,
  type OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const SITEMAP_FETCH_TIMEOUT_MS = 10_000;
const MAX_SITEMAP_BYTES = 2_000_000;
const MAX_SITEMAP_URLS = 2000;
const MAX_NESTED_SITEMAP_FETCHES = 4;
const PRODUCT_PATH_HINT = /\/(?:product|products|range|ranges|catalog|catalogue|collection|fixture|luminaire|item|lamp|fitting|model)s?\//i;
const NON_PRODUCT_PATH_HINT = /\/(?:blog|news|press|about|contact|career|jobs|legal|privacy|terms|sitemap|search|tag|category|account|login|register|cart|checkout|gallery|reference|case|project)s?\//i;
const MIN_MATCH_SCORE = 2;

/**
 * Tokenize a URL path: split on /, -, _, ., then lowercase. Used both for
 * indexing and for query matching.
 */
export function tokenizeSitemapPath(url: string): string[] {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\.(html?|aspx?|php|pdf)$/i, "");
    return path
      .split(/[\\/\-_.]+/)
      .map((t) => t.toLowerCase().trim())
      .filter((t) => t.length >= 2 && t.length <= 40);
  } catch {
    return [];
  }
}

/** Build query tokens from a fixture's product name + model. */
export function buildFixtureQueryTokens(input: {
  productName?: string | null;
  model?: string | null;
}): string[] {
  const out = new Set<string>();
  for (const raw of [input.productName, input.model]) {
    if (!raw?.trim()) continue;
    for (const t of raw.toLowerCase().split(/[\s\-_./\\]+/)) {
      if (t.length >= 3 && t.length <= 40) out.add(t);
    }
    if (raw === input.model) {
      for (const t of modelSearchTokens(raw)) {
        if (t.length >= 3) out.add(t.toLowerCase());
      }
    }
  }
  return [...out];
}

/** Token-shingle overlap score. Higher = better match. */
export function scoreEntryAgainstFixture(
  entry: BrandSitemapEntry,
  fixtureTokens: readonly string[]
): number {
  if (fixtureTokens.length === 0) return 0;
  const entrySet = new Set(entry.tokens);
  let hits = 0;
  for (const ft of fixtureTokens) {
    if (entrySet.has(ft)) {
      hits += ft.length >= 5 ? 2 : 1;
    }
  }
  // Penalize obviously non-product paths slightly.
  if (NON_PRODUCT_PATH_HINT.test(entry.url)) hits -= 2;
  // Bonus when path contains a product-like segment.
  if (PRODUCT_PATH_HINT.test(entry.url)) hits += 1;
  return hits;
}

async function fetchTextWithCap(url: string): Promise<{ text: string; finalUrl: string } | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  try {
    assertUrlSafeForFetch(parsed);
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SITEMAP_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(parsed.href, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        Accept: "application/xml,text/xml,text/plain,*/*;q=0.8",
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_SITEMAP_BYTES) return null;
    return { text: buf.toString("utf8"), finalUrl: res.url };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Extract `<loc>...</loc>` URLs from a sitemap XML body (cheap regex parse). */
export function parseSitemapXml(xml: string): string[] {
  const out: string[] = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const url = m[1]?.trim();
    if (url) out.push(url);
    if (out.length >= MAX_SITEMAP_URLS * 4) break;
  }
  return out;
}

/** Extract `Sitemap:` directives from robots.txt. */
export function parseRobotsSitemaps(robotsTxt: string): string[] {
  const out: string[] = [];
  for (const line of robotsTxt.split(/\r?\n/)) {
    const m = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    if (m?.[1]) out.push(m[1]);
  }
  return out;
}

function classifyEntries(
  urls: string[],
  allowedDomains: readonly string[]
): { products: BrandSitemapEntry[]; nestedSitemaps: string[] } {
  const products: BrandSitemapEntry[] = [];
  const nestedSitemaps: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const safe = safeHttpsUrl(raw);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    const host = hostnameFromUrl(safe);
    if (!host) continue;
    if (allowedDomains.length > 0 && !isAllowedManufacturerHost(host, allowedDomains)) continue;

    if (/\.xml(?:\.gz)?(?:\?|#|$)/i.test(safe)) {
      nestedSitemaps.push(safe);
      continue;
    }
    if (NON_PRODUCT_PATH_HINT.test(safe)) continue;

    const tokens = tokenizeSitemapPath(safe);
    if (tokens.length === 0) continue;
    products.push({ url: safe, tokens });
    if (products.length >= MAX_SITEMAP_URLS) break;
  }
  return { products, nestedSitemaps };
}

/** Fetch and parse a brand's sitemap. Returns an empty BrandSitemap on failure. */
export async function buildBrandSitemap(
  officialDomain: string,
  allowedDomains: readonly string[]
): Promise<BrandSitemap> {
  const candidates = new Set<string>();
  candidates.add(`https://${officialDomain}/sitemap.xml`);
  candidates.add(`https://${officialDomain}/sitemap_index.xml`);
  candidates.add(`https://${officialDomain}/sitemap-index.xml`);

  let source: BrandSitemap["source"] = "none";
  const allEntries: BrandSitemapEntry[] = [];
  const seenSitemapUrls = new Set<string>();
  let nestedFetches = 0;

  // 1. Discover additional sitemaps via robots.txt.
  const robots = await fetchTextWithCap(`https://${officialDomain}/robots.txt`);
  if (robots) {
    for (const s of parseRobotsSitemaps(robots.text)) candidates.add(s);
    if (parseRobotsSitemaps(robots.text).length > 0) source = "robots";
  }

  const queue = [...candidates];
  while (queue.length > 0 && allEntries.length < MAX_SITEMAP_URLS) {
    const url = queue.shift()!;
    if (seenSitemapUrls.has(url)) continue;
    seenSitemapUrls.add(url);

    const fetched = await fetchTextWithCap(url);
    if (!fetched) continue;
    if (source === "none") {
      source = url.includes("sitemap_index") || url.includes("sitemap-index")
        ? "sitemap_index"
        : "sitemap.xml";
    }

    const urls = parseSitemapXml(fetched.text);
    const { products, nestedSitemaps } = classifyEntries(urls, allowedDomains);
    allEntries.push(...products);

    for (const nested of nestedSitemaps) {
      if (nestedFetches >= MAX_NESTED_SITEMAP_FETCHES) break;
      if (!seenSitemapUrls.has(nested)) {
        queue.push(nested);
        nestedFetches++;
      }
    }
  }

  return {
    fetchedAt: Date.now(),
    entries: allEntries.slice(0, MAX_SITEMAP_URLS),
    source,
  };
}

/** Best-match a single fixture against the sitemap. Returns null if none score high enough. */
export function bestSitemapMatch(
  sitemap: BrandSitemap,
  fixture: { productName?: string | null; model?: string | null }
): { entry: BrandSitemapEntry; score: number } | null {
  if (sitemap.entries.length === 0) return null;
  const tokens = buildFixtureQueryTokens(fixture);
  if (tokens.length === 0) return null;

  let best: { entry: BrandSitemapEntry; score: number } | null = null;
  for (const entry of sitemap.entries) {
    const score = scoreEntryAgainstFixture(entry, tokens);
    if (score < MIN_MATCH_SCORE) continue;
    if (!best || score > best.score) best = { entry, score };
  }
  return best;
}

function syntheticSearchForUrl(
  productPageUrl: string | null,
  specSheetUrl: string | null,
  officialDomain: string | null
): OpenAiFixtureManufacturerSearch {
  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: officialDomain ?? null,
    productPageUrl: safeHttpsUrl(productPageUrl),
    specSheetUrl: safeHttpsUrl(specSheetUrl),
    productImageUrl: null,
    confidence: 0.9,
    modelMatchOnPage: false,
    filledFields: {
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
    },
    notes: "Cross-fixture sitemap match.",
    rejectionReason: null,
  });
}

/** Hydrate scratchpad's sitemap (once per brand) and try to rescue failures. */
export async function runBrandSitemapRescue(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandRescueSummary | null;
}> {
  const { scratchpad, site, shouldAbort } = input;
  const officialDomain = site?.officialDomain ?? scratchpad.officialDomain;
  if (!officialDomain) {
    return { fixtures: input.fixtures, summary: null };
  }

  // Hydrate sitemap once per brand when not pre-seeded by batch setup.
  if (!scratchpad.sitemap) {
    if (await shouldAbort?.()) {
      return { fixtures: input.fixtures, summary: null };
    }
    try {
      scratchpad.sitemap = await buildBrandSitemap(
        officialDomain,
        site?.allowedDomains ?? [officialDomain]
      );
    } catch {
      scratchpad.sitemap = {
        fetchedAt: Date.now(),
        entries: [],
        source: "none",
      };
    }
  }

  if (!scratchpad.sitemap || scratchpad.sitemap.entries.length === 0) {
    return { fixtures: input.fixtures, summary: null };
  }

  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys(
    input.fixtures.map((f) => f.line)
  );
  const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
  const attempted: CrossFixtureRetryReason[] = [];
  let upgraded = 0;

  for (const { index, line } of input.fixtures) {
    if (await shouldAbort?.()) {
      out.push({ index, line });
      continue;
    }
    if (!needsSitemapRescue(line)) {
      out.push({ index, line });
      continue;
    }

    const tag = line.tag.trim();
    const fixture = {
      productName: scheduleProductName(line),
      model: scheduleModelNumber(line),
    };
    const match = bestSitemapMatch(scratchpad.sitemap, fixture);
    if (!match || scratchpad.wasAttempted(match.entry.url)) {
      attempted.push({
        tag,
        strategy: "sitemap",
        candidatesTried: match ? [match.entry.url] : [],
        outcome: match ? "no_hit" : "no_candidates",
      });
      out.push({ index, line });
      continue;
    }

    scratchpad.markAttempted(match.entry.url);
    const fetched = await fetchDocumentWithCap(match.entry.url);
    if (fetched.kind === "error" || fetched.kind === "blocked") {
      attempted.push({
        tag,
        strategy: "sitemap",
        candidatesTried: [match.entry.url],
        outcome: "no_hit",
      });
      out.push({ index, line });
      continue;
    }

    const grounded = await fetchedDocumentGroundsLine({
      line,
      resolvedModel: line.manufacturerEnrichment?.resolvedModel,
      fetched,
    });
    if (!grounded) {
      attempted.push({
        tag,
        strategy: "sitemap",
        candidatesTried: [match.entry.url],
        outcome: "no_hit",
      });
      out.push({ index, line });
      continue;
    }

    const isPdf = fetched.kind === "pdf";
    const search = syntheticSearchForUrl(
      isPdf ? null : fetched.finalUrl,
      isPdf ? fetched.finalUrl : null,
      officialDomain
    );

    try {
      const proof = await captureManufacturerProof(line, search, site, {
        scheduleExtraFieldKeys,
      });
      const upgradedLine = applyManufacturerEnrichmentToLine(line, proof);
      scratchpad.recordPeer(upgradedLine);
      const reason: CrossFixtureRetryReason = {
        tag,
        strategy: "sitemap",
        candidatesTried: [match.entry.url],
        hit: fetched.finalUrl,
        templateUsed: `sitemap (${match.score} tok)`,
        outcome: upgradedLine.manufacturerEnrichment?.specSheetUrl
          ? "saved_spec_sheet"
          : "saved_product_page",
      };
      attempted.push(reason);
      upgraded++;
      out.push({
        index,
        line: {
          ...upgradedLine,
          manufacturerEnrichment: attachPeerTemplateNote(
            upgradedLine.manufacturerEnrichment,
            reason
          ),
        },
      });
    } catch {
      attempted.push({
        tag,
        strategy: "sitemap",
        candidatesTried: [match.entry.url],
        outcome: "no_hit",
      });
      out.push({ index, line });
    }
  }

  return {
    fixtures: out,
    summary: {
      brandKey: scratchpad.brandKey,
      attempted,
      upgraded,
    },
  };
}

function needsSitemapRescue(line: FixtureScheduleLineDraft): boolean {
  return needsManufacturerDocumentCompletion(line);
}
