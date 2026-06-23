/**
 * Rule-based OEM product discovery — no OpenAI web_search required.
 * Uses sitemap URLs, common site-search URL patterns, and product-path slugs.
 */

import {
  coerceManufacturerSearchDocumentUrls,
  catalogCompactKey,
  discoverSpecSheetPdfUrlFromHtml,
  fetchDocumentWithCap,
  fetchHtmlWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isManufacturerHtmlErrorPage,
  oemSiteSearchQueries,
  peerlessScheduleFamilyTokens,
  normalizeManufacturerCatalogUrl,
  normalizeManufacturerKey,
  isManufacturerSearchResultsUrl,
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
const MAX_PRODUCT_PAGE_CANDIDATES = 5;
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
    const compact = t.replace(/[^a-z0-9]+/gi, "");
    if (compact.length >= 4 && lower.includes(compact.toLowerCase())) score += 2;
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
  if (/\/product-ranges\//i.test(lower)) score += 4;
  if (/\/downloads\/specs\//i.test(lower)) score += 6;
  if (/\/configure(?:\/|$)/i.test(lower)) score += 2;
  if (/\.pdf(?:\?|#|$)/i.test(lower)) score += 8;
  if (isManufacturerSearchResultsUrl(url)) score -= 40;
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
    if (!/\/products?\/|\/product-ranges\/|\/downloads\/|\/configure|\.pdf/i.test(resolved)) {
      continue;
    }
    out.add(resolved);
  }
  return [...out];
}

/**
 * Schedule short codes (BPR04 / BPRO4 / BPRO5) map to OEM catalog families.
 * Exported for tests.
 */
export function prudentialScheduleFamilyTokens(model: string): string[] {
  const upper = model.trim().toUpperCase();
  const out: string[] = [];

  const bpro = /^BPRO(\d{1,2})\b/.exec(upper);
  if (bpro) {
    const num = Number.parseInt(bpro[1]!, 10);
    const padded = String(num).padStart(2, "0");
    out.push(`BPRO${num}`, `BPR${padded}`, "BionicPro4", "biopro4", `bpro${num}`);
  }

  const bpr = /^BPR(\d{1,2})\b/.exec(upper);
  if (bpr) {
    const num = Number.parseInt(bpr[1]!, 10);
    const padded = String(num).padStart(2, "0");
    out.push(`BPRO${num}`, `BPR${padded}`, "BionicPro4", "biopro4", "bpro4");
  }

  const pSeries = /^P(\d{1,3})\b/.exec(upper);
  if (pSeries) {
    out.push(`P${pSeries[1]}`, `p${pSeries[1]}`);
  }

  return [...new Set(out)];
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
  if (/^BPR05|^BPRO5/.test(upper)) {
    if (/\bLIN\b/.test(upper) || /\bFLSH\b/.test(upper)) {
      slugs.push("bpro5-linear", "bpro5");
    }
    if (slugs.length === 0) slugs.push("bpro5");
  }
  if (/^P43\b/.test(upper)) slugs.push("p43-d1w", "p43");
  if (/^BPR02|^BPRO2/.test(upper)) slugs.push("bpro2");
  if (/^MWR\b/.test(upper)) slugs.push("mwr");
  if (/^BIO-LIN\b/.test(upper)) slugs.push("bio-lin");
  return [...new Set(slugs)];
}

/** Known prulite.com spec PDFs — not /downloads/specs/{compact-model}.pdf guesses. */
export function prudentialDirectSpecUrlGuesses(model?: string | null): string[] {
  const upper = (model ?? "").trim().toUpperCase();
  if (!upper) return [];
  const origin = "https://www.prulite.com";
  const out: string[] = [];

  if (/^P43\b/.test(upper) || /\bP43[-\s]/.test(upper)) {
    if (
      /\bPSTD\b/.test(upper) ||
      /\bWTW\b/.test(upper) ||
      /\bAWL\b/.test(upper) ||
      /\bD1R\b/.test(upper) ||
      /\bPER\b/.test(upper) ||
      /PERIMETER/i.test(upper)
    ) {
      out.push(`${origin}/wp-content/uploads/2015/12/P43_Perimeter_LED_Spec.pdf`);
    }
    if (/\bX3B\b/.test(upper)) {
      out.push(
        `${origin}/wp-content/uploads/2015/12/P43-%E2%80%94-4%CB%9D-Slot-Hard-Ceiling-X3B.pdf`
      );
    }
    if (/\bAWL\b/.test(upper) || /\bD1W\b/.test(upper) || /\bD1G\b/.test(upper)) {
      out.push(
        `${origin}/wp-content/uploads/2021/10/P43-%E2%80%94-4%CB%9D-Recessed-Wall-Wash-LED-Spec.pdf`
      );
    }
  }

  if (/^BPR04|^BPRO4/.test(upper)) {
    out.push(`${origin}/prod/f/3393/Bionic_Perim_STD_spec.pdf`);
  }

  return [...new Set(out)];
}

function isLightProjectsHost(host: string): boolean {
  const normalized = normalizeHost(host);
  return normalized === "lightprojects.co.uk" || normalized === "designlightprojects.co.uk";
}

function isLedLinearHost(host: string): boolean {
  const normalized = normalizeHost(host);
  return normalized === "led-linear.com" || normalized.endsWith(".led-linear.com");
}

/** Known lightprojects.co.uk product-range slugs from schedule text. */
export function lightProjectsProductSlugsFromContext(
  productName?: string | null,
  model?: string | null
): string[] {
  const context = `${productName ?? ""} ${model ?? ""}`.toLowerCase();
  const compactModel = catalogCompactKey(model ?? "").toLowerCase();
  const slugs: string[] = [];
  if (/mini\s*spot|minispot|led\s*star\s*mini/i.test(context) || compactModel.startsWith("4531")) {
    slugs.push("ledstar-ultimate-mini-spotlight");
  }
  if (/midi\s*spot|led\s*star\s*midi/i.test(context) || compactModel.startsWith("4532")) {
    slugs.push("ledstar-ultimate-midi-standard-spotlight");
  }
  if (/flood/i.test(context)) {
    slugs.push("light-projects-floodlight");
  }
  if (/led\s*star/i.test(context) && slugs.length === 0) {
    slugs.push("ledstar-ultimate-mini-spotlight", "ledstar-ultimate-midi-standard-spotlight");
  }
  return [...new Set(slugs)];
}

function lightProjectsProductPath(slug: string): string {
  const base =
    "/product-ranges/light-projects/light-projects-interior_exterior/ledstar_ultimate";
  if (slug.startsWith("ledstar-ultimate-mini")) {
    return `${base}/ledstar_ultimate_mini/${slug}/`;
  }
  if (slug.startsWith("ledstar-ultimate-midi")) {
    return `${base}/ledstar_ultimate_midi/${slug}/`;
  }
  return `/product-ranges/light-projects/${slug}/`;
}

/** Direct lightprojects.co.uk URLs, including current LEDStar Ultimate spec sheets. */
export function lightProjectsDirectUrlGuesses(
  productName?: string | null,
  model?: string | null
): string[] {
  const origin = "https://lightprojects.co.uk";
  const out = new Set<string>();
  for (const slug of lightProjectsProductSlugsFromContext(productName, model)) {
    out.add(`${origin}${lightProjectsProductPath(slug)}`);
  }
  if (model?.trim()) {
    const compact = catalogCompactKey(model).toLowerCase();
    if (compact.startsWith("4531")) {
      out.add(
        `${origin}/wp-content/uploads/2025/06/453100000-LEDStar-Mini-Standard-Spotlight-Specsheet-12.2.26.pdf`
      );
    }
    if (compact.startsWith("4532")) {
      out.add(
        `${origin}/wp-content/uploads/2024/11/453200000-LEDStar-Midi-Standard-Spotlight-Specsheet-26.2.26.pdf`
      );
    }
  }
  const context = `${productName ?? ""} ${model ?? ""}`.toLowerCase();
  if (/mini\s*spot|minispot|led\s*star\s*mini/i.test(context)) {
    out.add(
      `${origin}/wp-content/uploads/2025/06/453100000-LEDStar-Mini-Standard-Spotlight-Specsheet-12.2.26.pdf`
    );
  }
  if (/midi\s*spot|led\s*star\s*midi/i.test(context)) {
    out.add(
      `${origin}/wp-content/uploads/2024/11/453200000-LEDStar-Midi-Standard-Spotlight-Specsheet-26.2.26.pdf`
    );
  }
  return [...out];
}

function genericSpecPdfGuesses(host: string, model: string): string[] {
  const compact = catalogCompactKey(model).toLowerCase();
  if (compact.length < 8) return [];
  const origin = `https://${normalizeHost(host)}`;
  return [
    `${origin}/downloads/specs/${compact}.pdf`,
    `${origin}/specs/${compact}.pdf`,
    `${origin}/downloads/${compact}.pdf`,
  ];
}

function slugProbePaths(host: string, slug: string): string[] {
  if (isLightProjectsHost(host)) {
    return [lightProjectsProductPath(slug), `/product-ranges/light-projects/${slug}/`];
  }
  if (host === "santacole.com" || host.endsWith(".santacole.com")) {
    return [
      `/en/lighting/wall-lamps/${slug}/`,
      `/en/lighting/outdoor/${slug}/`,
      `/en/lighting/floor-lamps/${slug}/`,
      `/en/lighting/pendant-lamps/${slug}/`,
      `/en/lighting/ceiling-lamps/${slug}/`,
    ];
  }
  if (host === "zerolighting.com" || host.endsWith(".zerolighting.com")) {
    return [
      `/${slug}-utompe`,
      `/${slug}-inompe`,
      `/${slug}800-inompe`,
      `/${slug}`,
      `/products/${slug}/`,
    ];
  }
  if (host === "linealight.com" || host.endsWith(".linealight.com")) {
    const groupSlug = slug.split("-")[0] ?? slug;
    return [
      `/en/group_${groupSlug}/${slug}/`,
      `/en/group_${slug}/${slug}/`,
      `/en/products/${slug}`,
    ];
  }
  if (host === "led-linear.com" || host.endsWith(".led-linear.com")) {
    return [`/products/${slug}`, `/products/${slug}/`];
  }
  return [`/products/${slug}`, `/product/${slug}/`, `/product/${slug}`];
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
  for (const t of model ? peerlessScheduleFamilyTokens(model) : []) add(t);

  return ordered.slice(0, 14);
}

/** Known Acuity catalog URLs for common Peerless order-code families (drawing typos included). */
function peerlessAcuityCatalogUrlGuesses(
  line: Pick<
    FixtureScheduleLineDraft,
    "model" | "catalogNumber" | "productName" | "scheduleDescription"
  >
): string[] {
  const model = scheduleModelNumber(line) ?? "";
  if (!model.trim()) return [];
  const upper = model.toUpperCase();
  const context = `${upper} ${scheduleProductName(line) ?? ""} ${line.scheduleDescription ?? ""}`.toUpperCase();
  const openFamily =
    peerlessScheduleFamilyTokens(model).some((t) => /OPM4|OPM|OPEN LED/i.test(t)) ||
    /^OFM\b|^OFM-/.test(upper);
  const linearPendant =
    /\bLLP\b|LINEAR.*PEND|PENDANT|\b22FT\b|\bMSL\d?\b/i.test(context);

  if (openFamily && linearPendant) {
    return [
      "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
    ];
  }
  return [];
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

  for (const url of peerlessAcuityCatalogUrlGuesses(line)) {
    ranked.set(
      url,
      Math.max(
        ranked.get(url) ?? 0,
        scoreProductUrlForTokens(url, tokens, productName) + 14
      )
    );
  }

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
 * Rank likely OEM product/spec URLs from sitemap + site search + slug paths — no LLM.
 */
export async function rankManufacturerProductUrlCandidates(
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
): Promise<string[]> {
  const tokens = collectSearchTokens(line);
  if (tokens.length === 0) return [];
  const model = scheduleModelNumber(line) ?? "";
  const productName = scheduleProductName(line);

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

  if (isLightProjectsHost(site.officialDomain)) {
    for (const url of lightProjectsDirectUrlGuesses(productName, model)) {
      rank(url, scoreProductUrlForTokens(url, tokens, productName) + 22);
    }
  }
  if (normalizeHost(site.officialDomain) === "prulite.com") {
    for (const url of prudentialDirectSpecUrlGuesses(model)) {
      rank(url, scoreProductUrlForTokens(url, tokens, productName) + 28);
    }
  }
  if (normalizeHost(site.officialDomain) === "santacole.com") {
    const { santaColeProductPageUrlGuesses } = await import(
      "@/lib/services/spec-searcher/fixture-intake-context"
    );
    for (const url of santaColeProductPageUrlGuesses(productName)) {
      rank(url, scoreProductUrlForTokens(url, tokens, productName) + 22);
    }
  }
  if (normalizeHost(site.officialDomain) === "zerolighting.com") {
    const { zeroLightingProductPageUrlGuesses } = await import(
      "@/lib/services/spec-searcher/fixture-intake-context"
    );
    for (const url of zeroLightingProductPageUrlGuesses(productName, model)) {
      rank(url, scoreProductUrlForTokens(url, tokens, productName) + 22);
    }
  }
  if (isLedLinearHost(site.officialDomain)) {
    const { ledLinearConfiguratorPageUrlGuesses, ledLinearProductPageUrlGuesses } = await import(
      "@/lib/services/spec-searcher/fixture-intake-context"
    );
    for (const url of ledLinearConfiguratorPageUrlGuesses(productName, model)) {
      rank(url, scoreProductUrlForTokens(url, tokens, productName) + 34);
    }
    for (const url of ledLinearProductPageUrlGuesses(productName, model)) {
      rank(url, scoreProductUrlForTokens(url, tokens, productName) + 26);
    }
  }
  if (model.trim()) {
    for (const domain of allowed) {
      const host = normalizeHost(domain);
      if (isLightProjectsHost(host) || isLedLinearHost(host)) continue;
      for (const url of genericSpecPdfGuesses(host, model)) {
        rank(url, scoreProductUrlForTokens(url, tokens, productName) + 10);
      }
    }
  }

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
    if (host === "led-linear.com") {
      const { ledLinearProductFamilySlug } = await import(
        "@/lib/services/spec-searcher/fixture-intake-context"
      );
      const family = ledLinearProductFamilySlug(productName, model);
      if (family) slugCandidates.add(family);
    } else if (productName) {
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
    if (isLightProjectsHost(host)) {
      for (const slug of lightProjectsProductSlugsFromContext(productName, model)) {
        slugCandidates.add(slug);
      }
    }
    for (const slug of slugCandidates) {
      const knownLightProjectsSlug =
        isLightProjectsHost(host) &&
        lightProjectsProductSlugsFromContext(productName, model).includes(slug);
      for (const path of slugProbePaths(host, slug)) {
        for (const baseHost of [...new Set([host, `www.${host}`])]) {
          const guessed = `https://${baseHost}${path}`;
          if (knownLightProjectsSlug) {
            rank(guessed, scoreProductUrlForTokens(guessed, tokens, productName) + 18);
          }
        }
        if (fetches >= MAX_FETCH_ATTEMPTS) break;
        fetches++;
        try {
          let rankedFromFetch = false;
          for (const baseHost of [host, `www.${host}`]) {
            const url = `https://${baseHost}${path}`;
            try {
              const { html, finalUrl } = await fetchHtmlWithCap(url);
              if (html.length > 400 && !isManufacturerHtmlErrorPage(html)) {
                rank(finalUrl, scoreProductUrlForTokens(finalUrl, tokens, productName) + 5);
                rankedFromFetch = true;
                break;
              }
            } catch {
              continue;
            }
          }
          if (!rankedFromFetch && knownLightProjectsSlug) {
            rank(
              `https://${host}${path}`,
              scoreProductUrlForTokens(`https://${host}${path}`, tokens, productName) + 12
            );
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
    const aSearch = isManufacturerSearchResultsUrl(a[0]);
    const bSearch = isManufacturerSearchResultsUrl(b[0]);
    if (aSearch !== bSearch) return aSearch ? 1 : -1;
    return b[1] - a[1];
  });

  return sorted.map(([url]) => url).filter((url) => !isManufacturerSearchResultsUrl(url));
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
  const allowed = site.allowedDomains;
  const sorted = await rankManufacturerProductUrlCandidates(line, site);
  if (sorted.length === 0) return null;

  let specSheetUrl: string | null = null;
  let productPageUrl: string | null = null;
  const productCandidates: string[] = [];
  let fetches = 0;

  for (const url of sorted) {
    if (fetches >= MAX_FETCH_ATTEMPTS) break;
    const normalized = normalizeManufacturerCatalogUrl(url);
    if (!normalized) continue;
    if (!oemProductUrlPlausible(normalized, urlContext)) continue;

    fetches++;
    const fetched = await fetchDocumentWithCap(normalized);
    if (fetched.kind === "error") continue;
    const finalUrl = normalizeManufacturerCatalogUrl(fetched.finalUrl || normalized) ?? normalized;
    if (fetched.kind === "pdf") {
      if (!specSheetUrl) specSheetUrl = finalUrl;
      continue;
    }
    if (fetched.kind === "html") {
      if (isManufacturerSearchResultsUrl(finalUrl)) {
        const links = extractProductLinksFromHtml(fetched.html, finalUrl, allowed).sort(
          (a, b) =>
            scoreProductUrlForTokens(b, tokens, productName) -
            scoreProductUrlForTokens(a, tokens, productName)
        );
        for (const link of links.slice(0, 3)) {
          productCandidates.push(link);
        }
        continue;
      }
      productCandidates.push(finalUrl);
      if (productCandidates.length >= MAX_PRODUCT_PAGE_CANDIDATES) break;
    }
  }

  for (const page of productCandidates) {
    if (specSheetUrl) break;
    if (fetches >= MAX_FETCH_ATTEMPTS) break;
    fetches++;
    try {
      const { html, finalUrl } = await fetchHtmlWithCap(page);
      const spec = discoverSpecSheetPdfUrlFromHtml(html, finalUrl, allowed);
      if (spec) {
        specSheetUrl = spec;
        productPageUrl = normalizeManufacturerCatalogUrl(finalUrl) ?? finalUrl;
        break;
      }
      if (!productPageUrl) {
        productPageUrl = normalizeManufacturerCatalogUrl(finalUrl) ?? finalUrl;
      }
    } catch {
      continue;
    }
  }

  if (!productPageUrl && productCandidates[0]) {
    productPageUrl = normalizeManufacturerCatalogUrl(productCandidates[0]) ?? productCandidates[0];
  }

  if (!productPageUrl && specSheetUrl) {
    productPageUrl = specSheetUrl;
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
