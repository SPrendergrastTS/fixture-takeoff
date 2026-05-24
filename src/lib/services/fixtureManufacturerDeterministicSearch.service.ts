/**
 * Rule-based OEM product discovery — no OpenAI web_search required.
 * Uses sitemap URLs, common site-search URL patterns, and product-path slugs.
 */

import {
  coerceManufacturerSearchDocumentUrls,
  discoverSpecSheetPdfUrlFromHtml,
  fetchDocumentWithCap,
  fetchHtmlWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  modelSearchTokens,
  oemSiteSearchQueries,
  normalizeManufacturerCatalogUrl,
  normalizeManufacturerKey,
  oemProductUrlPlausible,
  scheduleModelConfigTokens,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  openAiFixtureManufacturerSearchSchema,
  type OfficialManufacturerSite,
  type OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const MAX_FETCH_ATTEMPTS = 14;
const MAX_SITEMAP_URLS = 400;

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

type SearchTemplate = (host: string, query: string) => string;

/** Generalized OEM site search URL patterns (WordPress, Shopify-style, custom). */
const OEM_SITE_SEARCH_TEMPLATES: SearchTemplate[] = [
  (host, q) => `https://www.${host}/search?q=${encodeURIComponent(q)}`,
  (host, q) => `https://${host}/search?q=${encodeURIComponent(q)}`,
  (host, q) => `https://www.${host}/en/search?query=${encodeURIComponent(q)}`,
  (host, q) => `https://www.${host}/?s=${encodeURIComponent(q)}`,
  (host, q) => `https://${host}/?s=${encodeURIComponent(q)}`,
  (host, q) => `https://www.${host}/products?search=${encodeURIComponent(q)}`,
];

function normalizeHost(domain: string): string {
  return domain.replace(/^www\./, "").toLowerCase();
}

/** Parse sitemap XML loc entries (handles nested sitemap indexes one level). */
export function parseSitemapLocUrls(xml: string): string[] {
  const urls: string[] = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const url = match[1]?.trim();
    if (url?.startsWith("http")) urls.push(url);
  }
  return urls;
}

export function scoreProductUrlForTokens(
  url: string,
  tokens: readonly string[],
  productName?: string | null
): number {
  const lower = url.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    const t = token.trim();
    if (t.length < 3) continue;
    const slug = t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (slug.length >= 3 && lower.includes(slug)) score += 3;
    else if (lower.includes(t.toLowerCase())) score += 2;
  }
  if (productName?.trim()) {
    const nameLower = productName.trim().toLowerCase();
    const genMatch = nameLower.match(/\bgen(?:eration)?\s*(\d+)\b/);
    if (genMatch?.[1]) {
      const g = genMatch[1];
      if (lower.includes(`gen-${g}`) || lower.includes(`gen${g}`)) score += 15;
      else score -= 25;
    }
    for (const word of nameLower.split(/\s+/)) {
      const w = word.replace(/[^a-z0-9]+/g, "");
      if (w.length >= 4 && !/^(space|linear|pendant|lighting)$/i.test(w) && lower.includes(w)) {
        score += 4;
      }
    }
  }
  if (/\/products?\//i.test(lower)) score += 2;
  if (/\/configure(?:\/|$)/i.test(lower)) score += 2;
  if (/\.pdf(?:\?|#|$)/i.test(lower)) score += 8;
  return score;
}

export function extractProductLinksFromHtml(
  html: string,
  pageUrl: string,
  allowedDomains: readonly string[]
): string[] {
  const out = new Set<string>();
  const hrefRe = /href\s*=\s*["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw || raw.startsWith("mailto:") || raw.startsWith("javascript:")) continue;
    let resolved: string | null;
    try {
      resolved = safeHttpsUrl(new URL(raw, pageUrl).href);
    } catch {
      continue;
    }
    if (!resolved) continue;
    const host = hostnameFromUrl(resolved);
    if (!host || !isAllowedManufacturerHost(host, allowedDomains)) continue;
    if (!/\/products?\/|\/configure|\.pdf/i.test(resolved)) continue;
    out.add(resolved);
  }
  return [...out];
}

/**
 * Schedule short codes (BPR04) map to OEM catalog families (BPRO4 / BionicPro4).
 * Exported for tests.
 */
export function prudentialScheduleFamilyTokens(model: string): string[] {
  const lead = /^([A-Z]{2,4}\d{1,2})/i.exec(model.trim());
  if (!lead) return [];
  const code = lead[1]!.toUpperCase();
  const out: string[] = [];
  const bpr = /^BPR(\d{1,2})$/.exec(code);
  if (bpr) {
    const num = Number.parseInt(bpr[1]!, 10);
    out.push(`BPRO${num}`, "BPRO4", "BionicPro4", "biopro4", "bpro4");
  }
  const pSeries = /^P(\d{1,3})$/.exec(code);
  if (pSeries) {
    out.push(`P${pSeries[1]}`, `p${pSeries[1]}`);
  }
  return out;
}

/** Known prulite.com product slugs for Prudential schedule families. */
export function pruliteProductSlugsFromModel(model: string): string[] {
  const upper = model.trim().toUpperCase();
  const slugs: string[] = [];
  if (/^BPR04|^BPRO4/.test(upper)) {
    if (/\bPER\b/.test(upper)) slugs.push("bpro4-per");
    if (/\bREC\b/.test(upper) || /\bFLSH\b/.test(upper) || /\bSLOT\b/.test(upper)) {
      slugs.push("biopro4");
    }
    if (slugs.length === 0) slugs.push("biopro4", "bpro4-per");
  }
  if (/^P43\b/.test(upper)) slugs.push("p43-d1w", "p43");
  return [...new Set(slugs)];
}

function collectSearchTokens(
  line: Pick<
    FixtureScheduleLineDraft,
    "model" | "catalogNumber" | "productName" | "description" | "scheduleDescription"
  >
): string[] {
  const model = scheduleModelNumber(line);
  const productName = scheduleProductName(line);
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const s = t.trim();
    if (s.length < 3) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(s);
  };

  for (const t of oemSiteSearchQueries(model ?? "", productName)) add(t);
  for (const t of model ? scheduleModelConfigTokens(model) : []) add(t);
  for (const t of model ? prudentialScheduleFamilyTokens(model) : []) add(t);

  const desc = line.scheduleDescription?.trim();
  if (desc) {
    for (const word of desc.split(/\s+/)) {
      const w = word.replace(/[^A-Za-z0-9-]/g, "");
      if (w.length >= 4 && !/^(with|from|that|this|and|the|for)$/i.test(w)) {
        add(w);
      }
    }
  }
  return ordered.slice(0, 10);
}

async function fetchSitemapUrls(domain: string): Promise<string[]> {
  const host = normalizeHost(domain);
  const candidates = [
    `https://www.${host}/sitemap.xml`,
    `https://${host}/sitemap.xml`,
    `https://www.${host}/sitemap_index.xml`,
  ];
  const urls: string[] = [];
  for (const sitemapUrl of candidates) {
    try {
      const { html } = await fetchHtmlWithCap(sitemapUrl);
      const locs = parseSitemapLocUrls(html);
      for (const loc of locs) {
        if (loc.toLowerCase().endsWith(".xml") && locs.length < 30) {
          try {
            const nested = await fetchHtmlWithCap(loc);
            urls.push(...parseSitemapLocUrls(nested.html));
          } catch {
            /* nested sitemap optional */
          }
        } else {
          urls.push(loc);
        }
      }
      if (urls.length > 0) break;
    } catch {
      continue;
    }
  }
  return urls.slice(0, MAX_SITEMAP_URLS);
}

function extractAcuityDetailLinks(html: string, brandSlug?: string): string[] {
  const out = new Set<string>();
  const re =
    /https:\/\/(?:[\w-]+\.)?acuitybrands\.com\/products\/detail\/[^"'\s<>]+/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const url = normalizeManufacturerCatalogUrl(match[0]);
    if (!url) continue;
    if (brandSlug && !url.toLowerCase().includes(brandSlug.toLowerCase())) continue;
    out.add(url);
  }
  return [...out];
}

async function rankAcuityBrandsCatalog(
  ranked: Map<string, number>,
  site: OfficialManufacturerSite,
  line: Pick<
    FixtureScheduleLineDraft,
    "model" | "catalogNumber" | "productName" | "scheduleDescription"
  >,
  tokens: readonly string[],
  fetches: { count: number }
): Promise<void> {
  if (
    !site.allowedDomains.some((d) =>
      d.replace(/^www\./, "").toLowerCase().includes("acuitybrands.com")
    )
  ) {
    return;
  }

  const brandSlug = normalizeManufacturerKey(site.manufacturer)
    .replace(/\blighting\b/g, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const model = scheduleModelNumber(line);
  const productName = scheduleProductName(line);
  const queries = [
    model ? `${site.manufacturer} ${model}` : null,
    productName ? `${site.manufacturer} ${productName}` : null,
    tokens.slice(0, 4).join(" "),
    line.scheduleDescription?.trim().slice(0, 96) ?? null,
  ].filter(Boolean) as string[];

  for (const q of queries.slice(0, 4)) {
    if (fetches.count >= MAX_FETCH_ATTEMPTS) break;
    fetches.count++;
    const searchUrl = `https://www.acuitybrands.com/search#q=${encodeURIComponent(q)}`;
    try {
      const { html } = await fetchHtmlWithCap(searchUrl);
      for (const link of extractAcuityDetailLinks(html, brandSlug || undefined)) {
        ranked.set(
          link,
          Math.max(
            ranked.get(link) ?? 0,
            scoreProductUrlForTokens(link, tokens, productName) + 6
          )
        );
      }
    } catch {
      continue;
    }
  }
}

/**
 * Discover product/spec URLs using sitemap + site search + slug paths — no LLM.
 */
export async function deterministicManufacturerProductSearch(
  line: Pick<
    FixtureScheduleLineDraft,
    | "tag"
    | "manufacturer"
    | "model"
    | "catalogNumber"
    | "productName"
    | "description"
    | "scheduleDescription"
  >,
  site: OfficialManufacturerSite
): Promise<OpenAiFixtureManufacturerSearch | null> {
  const tokens = collectSearchTokens(line);
  if (tokens.length === 0) return null;
  const model = scheduleModelNumber(line) ?? "";
  const productName = scheduleProductName(line);
  const urlContext = { productName, scheduleModel: model };

  const primaryHost = normalizeHost(site.officialDomain);
  const allowed = [...site.allowedDomains].sort((a, b) => {
    const ah = normalizeHost(a);
    const bh = normalizeHost(b);
    if (ah === primaryHost && bh !== primaryHost) return -1;
    if (bh === primaryHost && ah !== primaryHost) return 1;
    const aAcuity = ah.includes("acuitybrands.com") ? 1 : 0;
    const bAcuity = bh.includes("acuitybrands.com") ? 1 : 0;
    return aAcuity - bAcuity;
  });
  const ranked = new Map<string, number>();
  const fetchBudget = { count: 0 };

  await rankAcuityBrandsCatalog(ranked, site, line, tokens, fetchBudget);
  let fetches = fetchBudget.count;

  const rank = (url: string, score: number) => {
    if (score < 2) return;
    ranked.set(url, Math.max(ranked.get(url) ?? 0, score));
  };

  for (const domain of allowed) {
    const host = normalizeHost(domain);
    if (fetches < MAX_FETCH_ATTEMPTS) {
      fetches++;
      const sitemapUrls = await fetchSitemapUrls(host);
      for (const url of sitemapUrls) {
        rank(url, scoreProductUrlForTokens(url, tokens, productName));
      }
    }

    for (const token of tokens.slice(0, 4)) {
      for (const template of OEM_SITE_SEARCH_TEMPLATES) {
        if (fetches >= MAX_FETCH_ATTEMPTS) break;
        fetches++;
        try {
          const searchUrl = template(host, token);
          const { html, finalUrl } = await fetchHtmlWithCap(searchUrl);
          for (const link of extractProductLinksFromHtml(html, finalUrl, allowed)) {
            rank(link, scoreProductUrlForTokens(link, tokens, productName) + 1);
          }
        } catch {
          continue;
        }
      }
    }

    const slugCandidates = new Set<string>();
    if (productName) {
      const slug = productName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (slug.length >= 3) slugCandidates.add(slug);
    }
    if (host === "prulite.com" && model) {
      for (const slug of pruliteProductSlugsFromModel(model)) {
        slugCandidates.add(slug);
      }
    }
    for (const slug of slugCandidates) {
      for (const path of [`/products/${slug}`, `/product/${slug}/`, `/product/${slug}`]) {
        if (fetches >= MAX_FETCH_ATTEMPTS) break;
        fetches++;
        try {
          const url = `https://www.${host}${path}`;
          const { html, finalUrl } = await fetchHtmlWithCap(url);
          if (html.length > 400 && !/\b404\b|not found/i.test(html.slice(0, 2000))) {
            rank(finalUrl, scoreProductUrlForTokens(finalUrl, tokens, productName) + 5);
          }
        } catch {
          continue;
        }
      }
    }
  }

  const sorted = [...ranked.entries()].sort((a, b) => {
    const pruliteSlugs = pruliteProductSlugsFromModel(model);
    if (pruliteSlugs.length > 0) {
      const aFamily = pruliteSlugs.some((s) =>
        a[0].toLowerCase().includes(`/product/${s.toLowerCase()}`)
      );
      const bFamily = pruliteSlugs.some((s) =>
        b[0].toLowerCase().includes(`/product/${s.toLowerCase()}`)
      );
      if (aFamily !== bFamily) return aFamily ? -1 : 1;
    }
    return b[1] - a[1];
  });
  if (sorted.length === 0) return null;

  let specSheetUrl: string | null = null;
  let productPageUrl: string | null = null;

  for (const [url] of sorted) {
    if (fetches >= MAX_FETCH_ATTEMPTS) break;
    const normalized = normalizeManufacturerCatalogUrl(url);
    if (!normalized) continue;
    if (!oemProductUrlPlausible(normalized, urlContext)) continue;
    const isPdf = normalized.toLowerCase().includes(".pdf");
    if (isPdf && specSheetUrl) continue;
    if (!isPdf && productPageUrl) continue;

    fetches++;
    const fetched = await fetchDocumentWithCap(normalized);
    if (fetched.kind === "error") continue;
    const finalUrl = normalizeManufacturerCatalogUrl(fetched.finalUrl || normalized) ?? normalized;
    if (fetched.kind === "pdf") {
      specSheetUrl = finalUrl;
    } else if (fetched.kind === "html") {
      productPageUrl = finalUrl;
    }
    if (productPageUrl && specSheetUrl) break;
    if (productPageUrl && !isPdf) break;
  }

  if (!productPageUrl && specSheetUrl) {
    productPageUrl = specSheetUrl;
  }

  if (
    productPageUrl &&
    !specSheetUrl &&
    !productPageUrl.toLowerCase().endsWith(".pdf") &&
    fetches < MAX_FETCH_ATTEMPTS
  ) {
    try {
      const { html, finalUrl } = await fetchHtmlWithCap(productPageUrl);
      specSheetUrl = discoverSpecSheetPdfUrlFromHtml(html, finalUrl, allowed);
    } catch {
      /* spec discovery optional */
    }
  }

  if (!productPageUrl && !specSheetUrl) return null;

  productPageUrl = normalizeManufacturerCatalogUrl(productPageUrl);
  specSheetUrl = normalizeManufacturerCatalogUrl(specSheetUrl);

  const parsed = openAiFixtureManufacturerSearchSchema.safeParse({
    officialManufacturerDomain: site.officialDomain,
    productPageUrl: productPageUrl ?? specSheetUrl,
    specSheetUrl,
    productImageUrl: null,
    confidence: 0.68,
    modelMatchOnPage: false,
    filledFields: emptyFilledFields(),
    notes: "Rule-based OEM search (sitemap / site search / product slug).",
    rejectionReason: null,
  });

  return parsed.success ? coerceManufacturerSearchDocumentUrls(parsed.data) : null;
}
