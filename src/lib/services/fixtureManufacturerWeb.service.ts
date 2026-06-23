/**
 * Manufacturer-site fetch helpers (no resellers). Kept small to avoid importing supplier.service.
 */

import type { OpenAiFixtureManufacturerSearch } from "@/schemas/fixtureManufacturerEnrichment";
import { sanitizeFixtureIdentifier } from "@/schemas/fixtureSchedule";

const FETCH_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 800_000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_SPEC_PDF_BYTES = 8 * 1024 * 1024;

const RESELLER_HOST_SUFFIXES = [
  "amazon.com",
  "amazon.co.uk",
  "ebay.com",
  "grainger.com",
  "graybar.com",
  "cooper-electric.com",
  "cedge.com",
  "wesco.com",
  "rexel.com",
  "fastenal.com",
  "homedepot.com",
  "lowes.com",
  "build.com",
  "lightingdirect.com",
  "1000bulbs.com",
  "bulbs.com",
  "zoro.com",
  "supplyhouse.com",
  "ferguson.com",
  "cityelectricsupply.com",
  "platt.com",
];

export function hostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

export function isResellerHostname(host: string): boolean {
  const h = host.replace(/^www\./, "").toLowerCase();
  return RESELLER_HOST_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}

/** Host must be on manufacturer domain (exact or subdomain). */
export function isOfficialManufacturerHost(host: string, officialDomain: string): boolean {
  return isAllowedManufacturerHost(host, [officialDomain]);
}

/** True when host matches any allowed manufacturer domain (brand site + corporate parent). */
export function isAllowedManufacturerHost(
  host: string,
  allowedDomains: readonly string[]
): boolean {
  const h = host.replace(/^www\./, "").toLowerCase();
  if (!h || isResellerHostname(h)) return false;
  return allowedDomains.some((raw) => {
    const d = raw.replace(/^www\./, "").toLowerCase();
    return h === d || h.endsWith(`.${d}`);
  });
}

/** Extra official hosts (e.g. Acuity corporate catalog for Peerless/Gotham/Lithonia). */
const EXTRA_OFFICIAL_DOMAINS: Record<string, string[]> = {
  peerless: ["acuitybrands.com"],
  "peerless lighting": ["acuitybrands.com"],
  gotham: ["acuitybrands.com"],
  "gotham lighting": ["acuitybrands.com"],
  lithonia: ["acuitybrands.com"],
  "lithonia lighting": ["acuitybrands.com"],
  holophane: ["acuitybrands.com"],
  "mark architectural": ["acuitybrands.com"],
  mark: ["acuitybrands.com"],
  "we-ef": ["api.we-ef.com"],
  "we ef": ["api.we-ef.com"],
  prudential: ["prudentiallighting.com"],
  "prudential lighting": ["prudentiallighting.com"],
  "light projects": ["lightprojects.co.uk"],
  lightprojects: ["lightprojects.co.uk"],
  "linea light": ["static.linealight.com"],
  "linea light group": ["static.linealight.com"],
  lumenpulse: ["storage.googleapis.com"],
  "lumen pulse": ["storage.googleapis.com"],
};

export function allowedDomainsForBrand(manufacturer: string, primaryDomain: string): string[] {
  const primary = primaryDomain.replace(/^www\./, "").toLowerCase();
  const out = new Set<string>([primary]);
  const key = normalizeManufacturerKey(manufacturer);
  for (const d of EXTRA_OFFICIAL_DOMAINS[key] ?? []) out.add(d);
  const short = key.replace(/\blighting\b/g, "").trim();
  for (const d of EXTRA_OFFICIAL_DOMAINS[short] ?? []) out.add(d);
  const known = lookupKnownManufacturerDomain(manufacturer);
  if (known) out.add(known.replace(/^www\./, "").toLowerCase());
  return [...out];
}

/** Search tokens for long schedule model strings (OPM4 LLP 22FT MS… → OPM4, LLP, …). */
export function modelSearchTokens(model: string): string[] {
  const raw = sanitizeFixtureIdentifier(model) ?? model.trim();
  if (!raw) return [];
  const tokens: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const s = t.trim();
    if (s.length < 3) return;
    if (SCHEDULE_MODEL_PLACEHOLDER_RE.test(s)) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    tokens.push(s);
  };

  if (scheduleModelHasPlaceholder(raw)) {
    for (const t of scheduleModelConfigTokens(raw)) add(t);
  } else {
    add(raw);
    for (const part of raw.split(/[\s,/|;+-]+/)) {
      if (/^[A-Za-z0-9][A-Za-z0-9.-]{2,}$/.test(part)) add(part);
    }
    const compact = raw.replace(/\s+/g, "");
    const lead = /^([A-Z]{1,4}\d{0,3}[A-Z]{0,4})/i.exec(compact);
    if (lead?.[1]) add(lead[1]);
  }
  return tokens.slice(0, 6);
}

/** Product family / series strings for OEM site search boxes. */
export function productNameSearchQueries(productName: string): string[] {
  const name = productName.trim();
  if (!name) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string | null | undefined) => {
    const s = (t ?? "").trim();
    if (s.length < 3) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  add(name);

  const words = name
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9-]/g, ""))
    .filter((w) => w.length >= 3 && !/^(led|with|and|the|for|gen)$/i.test(w));

  if (words.length >= 2) add(words.slice(0, 2).join(" "));
  if (words.length >= 3) add(words.slice(0, 3).join(" "));

  for (const t of modelSearchTokens(name)) add(t);

  const slug = slugifyProductLabel(name);
  if (slug.length >= 4) {
    add(slug.replace(/-/g, " "));
    add(slug);
  }

  return out.slice(0, 6);
}

/**
 * Catalog # formatting variants for OEM site search (139-2512, 1392512, 139 2512, …).
 * Used for search queries — post-fetch matching uses {@link catalogMatchVariants}.
 */
export function catalogSearchQueryVariants(model: string): string[] {
  const raw = sanitizeFixtureIdentifier(model) ?? model.trim();
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string | null | undefined) => {
    const s = (t ?? "").trim();
    if (s.length < 3) return;
    if (SCHEDULE_MODEL_PLACEHOLDER_RE.test(s)) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  for (const v of catalogMatchVariants(raw)) add(v);

  add(raw.replace(/[\s_./|\\]+/g, ""));
  add(raw.replace(/[\s\-_./|\\]+/g, ""));

  if (raw.includes("-")) add(raw.replace(/-/g, " "));
  if (/\s/.test(raw)) add(raw.replace(/\s+/g, "-"));

  const compactKey = catalogCompactKey(raw);
  if (compactKey.length >= 6) {
    add(compactKey);
    if (compactKey.length >= 8) {
      add(compactKey.slice(0, 6));
      add(compactKey.slice(0, 8));
    }
  }

  const parts = raw.split(/[\s,/|;]+/).filter((p) =>
    /^[A-Za-z0-9][A-Za-z0-9.-]{2,}$/.test(p)
  );
  if (parts.length >= 2) {
    add(parts.slice(0, 2).join(" "));
    add(parts.slice(0, 2).join("-"));
    add(parts.slice(0, 2).join(""));
  }

  return out.slice(0, 10);
}

/** Split dash/space delimited order codes into segments (OFM-LLP-22FT → OFM, LLP, 22FT). */
export function scheduleOrderCodeSegments(model: string): string[] {
  const raw = sanitizeFixtureIdentifier(model) ?? model.trim();
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const s = t.trim();
    if (s.length < 2) return;
    if (SCHEDULE_MODEL_PLACEHOLDER_RE.test(s)) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };
  for (const part of raw.split(/[-\s,/|;]+/)) {
    if (/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(part)) add(part);
  }
  return out;
}

/**
 * Peerless / Acuity catalog code synonyms (OFM on drawings → OPM4).
 * Search-only phrases live in {@link peerlessScheduleFamilyTokens}.
 */
export function peerlessScheduleCatalogSynonyms(model: string): string[] {
  const upper = model.trim().toUpperCase();
  const first = scheduleOrderCodeSegments(model)[0]?.toUpperCase() ?? upper.split(/[-\s]+/)[0] ?? "";
  const out: string[] = [];

  if (/^OFM\d?$/.test(first) || upper.startsWith("OFM-") || upper.startsWith("OFM ")) {
    out.push("OPM4", "OPM");
  }
  if (/^OPM4?\d?$/.test(first) || /\bOPM4\b/.test(upper)) {
    out.push("OPM4", "OPM");
  }
  return [...new Set(out)];
}

/**
 * Peerless / Acuity schedule family codes and common drawing typos.
 * OFM on schedules is often OCR for OPM4 (Open LED Suspended).
 */
export function peerlessScheduleFamilyTokens(model: string): string[] {
  const upper = model.trim().toUpperCase();
  const out = [...peerlessScheduleCatalogSynonyms(model)];

  if (out.length > 0) {
    out.push("Open LED Suspended", "Open LED", "One Space");
  }
  if (/\bLLP\b/.test(upper)) {
    out.push("Linear Pendant", "linear pendant");
  }
  return [...new Set(out)];
}

/** Tokens that count as a family match in an OEM product URL (includes typo synonyms). */
export function scheduleFamilyUrlMatchTokens(
  scheduleModel: string | null | undefined
): string[] {
  if (!scheduleModel?.trim()) return [];
  const out = new Set<string>();
  const add = (t: string) => {
    const s = t.trim().toLowerCase();
    if (s.length < 3) return;
    out.add(s);
    const slug = s.replace(/[^a-z0-9]+/g, "");
    if (slug.length >= 3) out.add(slug);
  };
  const family = modelFamilyFromSchedule(scheduleModel);
  if (family) add(family);
  for (const seg of scheduleOrderCodeSegments(scheduleModel)) {
    if (/^[A-Za-z]+\d*$/i.test(seg)) add(seg);
  }
  for (const syn of peerlessScheduleCatalogSynonyms(scheduleModel)) add(syn);
  return [...out];
}

function urlMatchesScheduleFamily(
  urlLower: string,
  scheduleModel: string | null | undefined
): boolean {
  if (!scheduleModel?.trim()) return false;
  return scheduleFamilyUrlMatchTokens(scheduleModel).some((t) => urlLower.includes(t));
}

/**
 * Query strings for OEM site search — family prefix first (OPM4), full order code last.
 * Many manufacturer search boxes fail on long config strings but match the series code.
 */
export function oemSiteSearchQueries(
  model: string,
  productName?: string | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string | null | undefined) => {
    const s = (t ?? "").trim();
    if (s.length < 3) return;
    if (SCHEDULE_MODEL_PLACEHOLDER_RE.test(s)) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  const raw = sanitizeFixtureIdentifier(model) ?? model.trim();
  if (raw) {
    const dashParts = scheduleOrderCodeSegments(raw);
    if (dashParts[0]) add(dashParts[0]);
    for (const syn of peerlessScheduleFamilyTokens(raw)) add(syn);

    const compact = raw.replace(/[\s-]+/g, "");
    const lead = /^([A-Z]{1,4}\d{0,3})/i.exec(compact);
    if (lead?.[1]) add(lead[1]);

    if (productName?.trim()) {
      for (const q of productNameSearchQueries(productName).slice(0, 4)) add(q);
    }

    for (const part of dashParts.slice(1)) {
      if (part.length <= 16) add(part);
    }

    const spaceParts = raw.split(/[\s,/|;]+/).filter((p) =>
      /^[A-Za-z0-9][A-Za-z0-9.-]{2,}$/.test(p)
    );
    for (const part of spaceParts.slice(1)) {
      if (part.length <= 16) add(part);
    }

    for (const v of catalogSearchQueryVariants(raw)) add(v);

    add(raw);
  } else if (productName?.trim()) {
    for (const q of productNameSearchQueries(productName)) add(q);
  }

  return out.slice(0, 14);
}

/** Schedule order-code family token (OPM4 LLP 16FT → OPM4; OFM-LLP-22FT → OFM). */
export function modelFamilyFromSchedule(model: string | null | undefined): string | null {
  const raw = model?.trim();
  if (!raw) return null;
  const firstSeg = scheduleOrderCodeSegments(raw)[0];
  if (firstSeg && /^[A-Za-z]+\d*$/i.test(firstSeg)) {
    return firstSeg.toUpperCase();
  }
  const compact = raw.replace(/[\s-]+/g, "");
  const lead = /^([A-Z]{1,4}\d{0,3})/i.exec(compact);
  return lead?.[1]?.toUpperCase() ?? null;
}

function slugifyProductLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Reject OEM product URLs whose path clearly belongs to a different product family
 * (e.g. "One Space Gen 2" must not keep a URL ending in /one-space-linear-pendant/).
 */
/** True when URL is a site search results page, not a product detail page. */
export function isManufacturerSearchResultsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (/\bsearch\b/i.test(parsed.pathname)) return true;
    const params = parsed.searchParams;
    if (params.has("search") || params.has("s") || params.has("q") || params.has("query")) {
      return true;
    }
    return false;
  } catch {
    return /[?&](?:search|s|q|query)=/i.test(url);
  }
}

export function oemProductUrlPlausible(
  url: string,
  context: {
    productName?: string | null;
    scheduleModel?: string | null;
  }
): boolean {
  const urlLower = url.toLowerCase();
  const scheduleModel = context.scheduleModel?.trim();

  const family = modelFamilyFromSchedule(scheduleModel);
  if (family) {
    if (urlMatchesScheduleFamily(urlLower, scheduleModel)) return true;
    if (
      urlLower.includes("acuitybrands.com/products/detail/") &&
      !urlMatchesScheduleFamily(urlLower, scheduleModel)
    ) {
      return false;
    }
  }

  const productName = context.productName?.trim();
  if (!productName) return true;

  const nameLower = productName.toLowerCase();

  const genMatch = nameLower.match(/\bgen(?:eration)?\s*(\d+)\b/);
  if (genMatch?.[1]) {
    const genToken = genMatch[1];
    const hasGen = urlLower.includes(`gen-${genToken}`) || urlLower.includes(`gen${genToken}`);
    if (!hasGen) return false;
  }

  const sigTokens = nameLower
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]+/g, ""))
    .filter((t) => t.length >= 4 && !/^(space|linear|pendant|lighting|fixture|series)$/i.test(t));

  if (sigTokens.length === 0) {
    const slug = slugifyProductLabel(productName);
    return slug.length < 6 || urlLower.includes(slug.slice(0, Math.min(slug.length, 16)));
  }

  const hits = sigTokens.filter((t) => urlLower.includes(t));
  const required = Math.max(1, Math.ceil(sigTokens.length * 0.5));
  return hits.length >= required;
}

/** Normalize catalog / order code for exact document matching. */
export function normalizeCatalogForMatch(model: string): string {
  return (sanitizeFixtureIdentifier(model) ?? model)
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}

/** Variants to find exact catalog text (139-2512 vs 1392512). */
export function catalogMatchVariants(model: string): string[] {
  const norm = normalizeCatalogForMatch(model);
  if (!norm) return [];
  const variants = new Set<string>([norm]);
  const compact = norm.replace(/-/g, "");
  if (compact.length >= 4) variants.add(compact);
  const dashed = norm.replace(/([A-Z]+)(\d+)/g, "$1-$2").replace(/-+/g, "-");
  if (dashed.length >= 4) variants.add(dashed);
  return [...variants];
}

/**
 * Exact catalog presence on OEM page/spec text. Family names alone (FLC220) do NOT match order code 139-2512.
 */
export function isExactCatalogOnManufacturerDocument(
  model: string,
  ...textSources: Array<string | null | undefined>
): boolean {
  const hay = textSources
    .filter(Boolean)
    .join("\n")
    .toUpperCase();
  if (!hay) return false;

  const variants = catalogMatchVariants(model);
  if (variants.length === 0) return false;

  for (const variant of variants) {
    if (variant.length < 4) continue;
    if (hay.includes(variant)) return true;
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|[^A-Z0-9])${escaped}(?:[^A-Z0-9]|$)`, "i");
    if (re.test(hay)) return true;
  }
  return false;
}

/** Compact alphanumeric key for fuzzy catalog comparison. */
export function catalogCompactKey(model: string): string {
  return normalizeCatalogForMatch(model).replace(/[^A-Z0-9]/g, "");
}

function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const matrix: number[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => 0)
  );
  for (let i = 0; i < rows; i++) matrix[i]![0] = i;
  for (let j = 0; j < cols; j++) matrix[0]![j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i]![j] = Math.min(
        matrix[i - 1]![j]! + 1,
        matrix[i]![j - 1]! + 1,
        matrix[i - 1]![j - 1]! + cost
      );
    }
  }
  const dist = matrix[a.length]![b.length]!;
  return 1 - dist / Math.max(a.length, b.length);
}

/**
 * True when schedule and OEM models are the same code with minor formatting /
 * transcription differences (spacing, dashes, single-char typos).
 */
export function catalogModelsFuzzyEquivalent(a: string, b: string): boolean {
  const ka = catalogCompactKey(a);
  const kb = catalogCompactKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;

  const minLen = Math.min(ka.length, kb.length);
  const maxLen = Math.max(ka.length, kb.length);
  if (minLen >= 6 && maxLen > 0 && minLen / maxLen >= 0.82) {
    if (ka.includes(kb) || kb.includes(ka)) return true;
  }

  if (maxLen <= 32) {
    return levenshteinRatio(ka, kb) >= 0.88;
  }

  return false;
}

/** Placeholder tokens in schedule model strings (XXX, TBD, etc.). */
export const SCHEDULE_MODEL_PLACEHOLDER_RE =
  /\b(?:X{2,}|XXX+|TBD|TB[DS]|N\/A|NA|UNKNOWN|\?{2,})\b/i;

export function scheduleModelHasPlaceholder(model: string): boolean {
  return SCHEDULE_MODEL_PLACEHOLDER_RE.test(model.trim());
}

/** OEM product configurator URLs (order code assembled interactively). */
export function isManufacturerConfiguratorUrl(url: string | null | undefined): boolean {
  if (!url?.trim()) return false;
  try {
    const href = url.trim().startsWith("http") ? url.trim() : `https://${url.trim()}`;
    const path = new URL(href).pathname.toLowerCase();
    return (
      /\/configure(?:\/|$)/.test(path) ||
      /\/configurator(?:\/|$)/.test(path) ||
      path.includes("/configure/") ||
      /\/lighting-source\/[^/]+\/category\/\d+(?:\/|$)/.test(path)
    );
  } catch {
    return false;
  }
}

function orderingGuideTokenAliases(token: string): string[] {
  const aliases = new Set<string>([token.trim()]);
  const t = token.trim().toUpperCase();

  const cct = /^(\d{2})K$/.exec(t);
  if (cct) {
    aliases.add(`${cct[1]}00K`);
    aliases.add(`${cct[1]}00`);
    aliases.add(`${cct[1]} K`);
  }

  const cri = /^(\d{2,3})CRI$/.exec(t);
  if (cri) {
    aliases.add(cri[1]!);
    aliases.add(`CRI ${cri[1]}`);
    aliases.add(`CRI${cri[1]}`);
  }

  const ft = /^(\d+(?:\.\d+)?)FT$/i.exec(token.trim());
  if (ft) {
    aliases.add(ft[1]!);
    aliases.add(`${ft[1]}'`);
    aliases.add(`${ft[1]} FT`);
    aliases.add(`${ft[1]}-FT`);
  }

  if (/^\d{3}$/.test(t)) {
    aliases.add(`${t}V`);
    aliases.add(`${t} V`);
  }

  if (/^I\d+LMF$/i.test(t)) {
    aliases.add(t.replace(/^I/, ""));
    aliases.add(t.replace(/LMF$/i, ""));
  }

  if (/^\d+LMF$/i.test(t)) {
    aliases.add(t.replace(/LMF$/i, ""));
  }

  return [...aliases];
}

function tokenMatchesHaystack(token: string, hayUpper: string): boolean {
  for (const alias of orderingGuideTokenAliases(token)) {
    const t = alias.trim().toUpperCase();
    if (t.length < 2) continue;
    if (hayUpper.includes(t)) return true;
    const compact = t.replace(/[^A-Z0-9]/g, "");
    const hayCompact = hayUpper.replace(/[^A-Z0-9]/g, "");
    if (compact.length >= 2 && hayCompact.includes(compact)) return true;
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^A-Z0-9])${escaped}(?:[^A-Z0-9]|$)`, "i").test(hayUpper)) {
      return true;
    }
  }
  return false;
}

/** Path segments from OEM URLs (venus-white-side-view-ip67 → venus, white, side, …). */
export function urlPathSearchTokens(url: string): string[] {
  try {
    const href = url.trim().startsWith("http") ? url.trim() : `https://${url.trim()}`;
    const parts = new URL(href).pathname.split("/").filter(Boolean);
    const tokens: string[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
      if (/^\d+$/.test(part)) continue;
      for (const piece of part.split("-").filter((p) => p.length >= 2)) {
        const key = piece.toUpperCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tokens.push(piece);
      }
    }
    return tokens;
  } catch {
    return [];
  }
}

/** Non-placeholder option codes from a configured schedule model string. */
export function extractWeEfCatalogCodes(
  ...sources: Array<string | null | undefined>
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (!source?.trim()) continue;
    for (const match of source.matchAll(/\b(\d{3}-\d{4})\b/g)) {
      const code = match[1]!;
      const key = code.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(code);
    }
  }
  return out;
}

export function weEfCatalogBase(partId: string): string {
  return partId.trim().replace(/_us$|_max$/i, "").toLowerCase();
}

export function weEfCatalogMatchesPartId(catalog: string, partId: string): boolean {
  return weEfCatalogBase(catalog) === weEfCatalogBase(partId);
}

export function weEfCatalogInSpecText(catalog: string, specText: string): boolean {
  if (isExactCatalogOnManufacturerDocument(catalog, specText)) return true;
  return extractWeEfCatalogCodes(specText).some((partId) =>
    weEfCatalogMatchesPartId(catalog, partId)
  );
}

/** Hyphen-split pieces of WE-EF catalogs — excluded from loose segment token matching. */
export function scheduleCatalogFragmentTokens(model: string): Set<string> {
  const fragments = new Set<string>();
  for (const catalog of extractWeEfCatalogCodes(model)) {
    for (const part of catalog.split("-")) {
      if (part.length >= 2) fragments.add(part.toUpperCase());
    }
  }
  return fragments;
}

export function isCatalogOrderCodeSegment(segmentName: string): boolean {
  const name = segmentName.trim().toLowerCase();
  return name.includes("catalog") || name.includes("part id");
}

export function scheduleModelConfigTokens(model: string): string[] {
  const raw = sanitizeFixtureIdentifier(model) ?? model.trim();
  if (!raw) return [];
  const tokens: string[] = [];
  const seen = new Set<string>();
  const catalogFragments = scheduleCatalogFragmentTokens(raw);
  let remainder = raw;

  const add = (token: string) => {
    const t = token.trim();
    if (t.length < 2) return;
    if (SCHEDULE_MODEL_PLACEHOLDER_RE.test(t)) return;
    const key = t.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    tokens.push(t);
  };

  for (const catalog of extractWeEfCatalogCodes(raw)) {
    add(catalog);
    remainder = remainder.replace(catalog, " ");
  }

  for (const part of remainder.split(/[\s,|;+\-_]+/)) {
    const t = part.trim();
    if (catalogFragments.has(t.toUpperCase())) continue;
    add(t);
  }

  return tokens;
}

export type ConfigTokenMatchResult = {
  matched: boolean;
  matchedCount: number;
  totalCount: number;
};

export function matchScheduleConfigTokensOnDocument(
  model: string,
  urls: Array<string | null | undefined>,
  ...textSources: Array<string | null | undefined>
): ConfigTokenMatchResult {
  const tokens = scheduleModelConfigTokens(model);
  if (tokens.length === 0) {
    return { matched: false, matchedCount: 0, totalCount: 0 };
  }

  const urlHay = urls
    .filter(Boolean)
    .flatMap((u) => urlPathSearchTokens(u!))
    .join(" ")
    .toUpperCase();
  const hay = [urlHay, ...textSources.filter(Boolean)].join("\n").toUpperCase();

  let matchedCount = 0;
  for (const token of tokens) {
    if (tokenMatchesHaystack(token, hay)) matchedCount++;
  }

  const significant = tokens.filter((t) => t.replace(/[^A-Za-z0-9]/g, "").length >= 3);
  const significantMatched = significant.filter((t) => tokenMatchesHaystack(t, hay)).length;

  const matched =
    matchedCount >= Math.max(3, Math.ceil(tokens.length * 0.55)) ||
    (significant.length >= 2 && significantMatched === significant.length);

  return { matched, matchedCount, totalCount: tokens.length };
}

function isConfiguratorFamilyMatch(
  model: string,
  urls: Array<string | null | undefined>
): boolean {
  if (!urls.some((u) => isManufacturerConfiguratorUrl(u))) return false;
  const lead = scheduleModelConfigTokens(model)[0];
  if (!lead) return false;
  const urlHay = urls
    .filter(Boolean)
    .flatMap((u) => urlPathSearchTokens(u!))
    .join(" ")
    .toUpperCase();
  return tokenMatchesHaystack(lead, urlHay);
}

/**
 * Exact catalog match OR configurator/placeholder decode when schedule option codes
 * align with an official OEM configure page (LED Linear Venus, etc.).
 */
export function isConfiguredCatalogOnManufacturerDocument(
  model: string,
  urls: Array<string | null | undefined>,
  ...textSources: Array<string | null | undefined>
): boolean {
  if (isExactCatalogOnManufacturerDocument(model, ...textSources, ...urls)) return true;

  const hay = [...textSources.filter(Boolean), ...urls.filter(Boolean)].join("\n");
  for (const variant of catalogMatchVariants(model)) {
    if (variant.length >= 6 && isExactCatalogOnManufacturerDocument(variant, hay)) {
      return true;
    }
  }

  const configuratorUrl = urls.some((u) => isManufacturerConfiguratorUrl(u));
  const placeholder = scheduleModelHasPlaceholder(model);
  if (!configuratorUrl && !placeholder) return false;

  const result = matchScheduleConfigTokensOnDocument(model, urls, ...textSources);
  if (result.matched) return true;

  if (configuratorUrl && isConfiguratorFamilyMatch(model, urls) && result.matchedCount >= 2) {
    return true;
  }

  return false;
}

export type CatalogMatchTier = "exact" | "near" | "configurable" | "none";

export type CatalogMatchEvaluation = {
  tier: CatalogMatchTier;
  /** True when the OEM document likely describes this fixture (exact or minor-gap match). */
  acceptForEnrichment: boolean;
  /** Schedule config segments not found on the OEM document — flag for human review. */
  gapTokens: string[];
  /** Close OEM catalog string found on the document when schedule code differs slightly. */
  oemCandidate: string | null;
};

/** Config tokens from the schedule model that do not appear on the OEM document. */
export function unmatchedScheduleConfigTokens(
  model: string,
  urls: Array<string | null | undefined>,
  ...textSources: Array<string | null | undefined>
): string[] {
  const tokens = scheduleModelConfigTokens(model);
  if (tokens.length === 0) return [];

  const urlHay = urls
    .filter(Boolean)
    .flatMap((u) => urlPathSearchTokens(u!))
    .join(" ")
    .toUpperCase();
  const hay = [urlHay, ...textSources.filter(Boolean)].join("\n").toUpperCase();

  return tokens.filter((token) => !tokenMatchesHaystack(token, hay));
}

/** Scan OEM document text for a catalog code that fuzzy-matches the schedule model. */
export function findFuzzyCatalogCandidateInDocument(
  scheduleModel: string,
  ...textSources: Array<string | null | undefined>
): string | null {
  const scheduleKey = catalogCompactKey(scheduleModel);
  if (scheduleKey.length < 6) return null;

  const hay = textSources.filter(Boolean).join("\n");
  if (!hay.trim()) return null;

  const candidates = new Set<string>();
  const re = /\b[A-Z0-9][A-Z0-9\-/\s]{4,48}[A-Z0-9]\b/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(hay)) !== null) {
    const raw = match[0]?.trim();
    if (!raw) continue;
    const compact = catalogCompactKey(raw);
    if (compact.length < 6) continue;
    candidates.add(raw.replace(/\s+/g, " ").trim());
  }

  for (const candidate of candidates) {
    if (catalogModelsFuzzyEquivalent(scheduleModel, candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Evaluate how well the schedule catalog / order code matches OEM proof.
 * Near matches (≤2 unconfirmed segments or minor formatting drift) still accept enrichment.
 */
export function evaluateCatalogOnManufacturerDocument(
  model: string,
  urls: Array<string | null | undefined>,
  ...textSources: Array<string | null | undefined>
): CatalogMatchEvaluation {
  const none: CatalogMatchEvaluation = {
    tier: "none",
    acceptForEnrichment: false,
    gapTokens: [],
    oemCandidate: null,
  };

  if (!model.trim()) return none;

  if (isConfiguredCatalogOnManufacturerDocument(model, urls, ...textSources)) {
    return {
      tier: "exact",
      acceptForEnrichment: true,
      gapTokens: [],
      oemCandidate: null,
    };
  }

  const tokens = scheduleModelConfigTokens(model);
  if (tokens.length >= 3) {
    const tokenMatch = matchScheduleConfigTokensOnDocument(model, urls, ...textSources);
    const gapTokens = unmatchedScheduleConfigTokens(model, urls, ...textSources);
    const gapCount = gapTokens.length;
    const matchedCount = tokenMatch.matchedCount;

    if (
      matchedCount >= 3 &&
      gapCount <= 2 &&
      (gapCount === 0 || matchedCount / tokens.length >= 0.55)
    ) {
      return {
        tier: gapCount === 0 ? "exact" : "near",
        acceptForEnrichment: true,
        gapTokens,
        oemCandidate: findFuzzyCatalogCandidateInDocument(model, ...textSources),
      };
    }
  }

  const fuzzyCandidate = findFuzzyCatalogCandidateInDocument(model, ...textSources);
  if (fuzzyCandidate && catalogModelsFuzzyEquivalent(model, fuzzyCandidate)) {
    const exactOnCandidate = isExactCatalogOnManufacturerDocument(
      fuzzyCandidate,
      ...textSources,
      ...urls.filter(Boolean)
    );
    return {
      tier: exactOnCandidate ? "exact" : "near",
      acceptForEnrichment: true,
      gapTokens: exactOnCandidate
        ? []
        : [`Schedule vs OEM catalog formatting (${fuzzyCandidate.slice(0, 48)})`],
      oemCandidate: fuzzyCandidate,
    };
  }

  // Configurable order codes (OPM4 LLP 16FT …): the full string is built from
  // spec sheet ordering tables — not printed verbatim on the product page.
  const combinedText = textSources.filter(Boolean).join("\n");
  const isSpecDocument = combinedText.length >= 800;
  const family = modelFamilyFromSchedule(model);
  if (isSpecDocument && family && tokens.length >= 4) {
    const familyPresent =
      combinedText.toUpperCase().includes(family) ||
      urls.some((u) => (u ?? "").toUpperCase().includes(family));
    if (familyPresent) {
      const tokenMatch = matchScheduleConfigTokensOnDocument(model, urls, ...textSources);
      const gapTokens = unmatchedScheduleConfigTokens(model, urls, ...textSources);
      const minMatched = Math.min(4, Math.max(3, Math.ceil(tokens.length * 0.3)));
      if (tokenMatch.matchedCount >= minMatched) {
        return {
          tier: "configurable",
          acceptForEnrichment: true,
          gapTokens,
          oemCandidate: findFuzzyCatalogCandidateInDocument(model, ...textSources),
        };
      }
    }
  }

  return none;
}

/** Fuzzy family/partial token match — search hint only; never sufficient for verified status. */
export function inferModelMatchFromText(
  model: string,
  ...textSources: Array<string | null | undefined>
): boolean {
  const hay = textSources
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  if (!hay) return false;
  return modelSearchTokens(model).some((t) => t.length >= 4 && hay.includes(t.toLowerCase()));
}

function isBlockedIpv4Host(host: string): boolean {
  const re = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const m = re.exec(host);
  if (!m) return false;
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (!o.every((n) => n >= 0 && n <= 255)) return false;
  const [a, b] = o;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && o[1] === 254) return true;
  if (a === 192 && o[1] === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function assertUrlSafeForFetch(u: URL): void {
  const host = u.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) {
    throw new Error("Blocked host");
  }
  if (isBlockedIpv4Host(host)) throw new Error("Blocked host");
}

export function safeHttpsUrl(s: string | null | undefined): string | null {
  if (!s?.trim()) return null;
  const t = s.trim();
  const withProto =
    t.startsWith("https://") || t.startsWith("http://") ? t : `https://${t.replace(/^\/+/, "")}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.href.slice(0, 2048);
  } catch {
    return null;
  }
}

function chromeHeaders(): HeadersInit {
  return {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  };
}

export async function fetchHtmlWithCap(url: string): Promise<{ html: string; finalUrl: string }> {
  const parsed = new URL(url);
  assertUrlSafeForFetch(parsed);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(parsed.href, {
      redirect: "follow",
      signal: controller.signal,
      headers: chromeHeaders(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const clipped = buf.length > MAX_HTML_BYTES ? buf.subarray(0, MAX_HTML_BYTES) : buf;
    return { html: clipped.toString("utf8"), finalUrl: res.url };
  } finally {
    clearTimeout(timeout);
  }
}

export function extractOgImageFromHtml(html: string, pageUrl: string): string | null {
  const patterns = [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m?.[1]) {
      const abs = resolveMaybeRelativeUrl(m[1], pageUrl);
      if (abs) return abs;
    }
  }
  return null;
}

export function extractPageTitleFromHtml(html: string): string | null {
  const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html);
  return m?.[1]?.replace(/\s+/g, " ").trim() ?? null;
}

/**
 * Detect manufacturer HTML that is a 404 / not-found page even when the server
 * returns HTTP 200 (common on Acuity Brands / Peerless and similar CMS sites).
 */
export function isManufacturerHtmlErrorPage(
  html: string,
  options?: { status?: number }
): boolean {
  if (options?.status === 404 || options?.status === 410) return true;
  if (!html.trim()) return false;

  const title = extractPageTitleFromHtml(html)?.toLowerCase() ?? "";
  if (title.includes("page not found") || /\b404\b/.test(title)) return true;

  const head = html.slice(0, 16_000).replace(/<script[\s\S]*?<\/script>/gi, " ");
  const plain = head.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").toLowerCase();
  const early = plain.slice(0, 1200);

  if (early.includes("page not found") && /\b404\b/.test(early)) return true;
  if (
    early.includes("whoops") &&
    early.includes("something is wrong") &&
    /\b404\b/.test(early)
  ) {
    return true;
  }
  if (early.includes("page not found") && early.includes("back on track")) return true;

  if (
    title.includes("something went wrong") ||
    (title.includes("oops") && /not found|can't be found|can t be found/i.test(title))
  ) {
    return true;
  }
  if (
    early.includes("oops") &&
    (early.includes("something went wrong") ||
      early.includes("something is wrong") ||
      early.includes("something's wrong"))
  ) {
    return true;
  }
  if (
    /(?:can\s*t be found|can't be found|cannot be found)/i.test(early) &&
    (early.includes("page you are looking for") ||
      early.includes("go back") ||
      early.includes("homepage"))
  ) {
    return true;
  }
  if (
    early.includes("oops") &&
    (early.includes("who turned the light off") ||
      early.includes("requested page cannot be found"))
  ) {
    return true;
  }
  if (early.includes("requested page cannot be found") && /\b404\b/.test(early)) {
    return true;
  }

  return false;
}

/** True when fetchDocumentWithCap confirms the URL resolves to real OEM content. */
export async function manufacturerUrlIsReachable(url: string): Promise<boolean> {
  const safe = safeHttpsUrl(url);
  if (!safe) return false;
  const fetched = await fetchDocumentWithCap(safe);
  return fetched.kind === "pdf" || fetched.kind === "html";
}

/** Derive OEM product family name from a manufacturer page title. */
export function productFamilyNameFromPageTitle(
  title: string | null | undefined,
  manufacturer: string | null | undefined
): string | null {
  const raw = title?.replace(/\s+/g, " ").trim();
  if (!raw) return null;

  const mfr = manufacturer?.trim();
  let name = raw;
  const pipeParts = raw.split(/\s*[|–—-]\s*/).map((p) => p.trim()).filter(Boolean);
  if (pipeParts.length >= 2) {
    const mfrLower = mfr?.toLowerCase() ?? "";
    const withoutMfr = pipeParts.filter(
      (part) => !mfrLower || !part.toLowerCase().includes(mfrLower)
    );
    name = (withoutMfr[0] ?? pipeParts[0] ?? raw).trim();
  }

  name = name
    .replace(/\b(spec(?:ification)? sheet|cut sheet|datasheet|product page)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!name || name.length < 2 || name.length > 120) return null;
  if (
    /^(home|products|lighting|fixtures|literature library|page not found|404 not found|not found|error|access denied|resources|downloads|support|contact us)$/i.test(
      name
    )
  ) {
    return null;
  }
  return name;
}

export function pageSnippetForModel(html: string, model: string): string | null {
  const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const idx = plain.toLowerCase().indexOf(model.toLowerCase());
  if (idx < 0) return null;
  return plain.slice(Math.max(0, idx - 120), idx + model.length + 120).trim().slice(0, 400);
}

function resolveMaybeRelativeUrl(raw: string, base: string): string | null {
  try {
    return new URL(raw, base).href;
  } catch {
    return safeHttpsUrl(raw);
  }
}

/** Detect real raster image bytes (reject HTML/XML masquerading as images). */
export function sniffImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  const head = buf.subarray(0, 32).toString("utf8", 0, Math.min(32, buf.length)).trimStart();
  if (head.startsWith("<") || head.startsWith("{")) return null;

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "image/gif";
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = buf.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return null;
}

export function extensionForImageMime(mimeType: string): string {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("gif")) return "gif";
  if (mimeType.includes("avif")) return "avif";
  return "jpg";
}

function sniffPdfMime(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-";
}

export function isPdfBuffer(buf: Buffer): boolean {
  return sniffPdfMime(buf);
}

/**
 * Detect bot-protection / WAF interstitial pages so we can stop pretending the
 * response is a legit product page. These pages typically masquerade as 200 OK
 * HTML and contain only challenge / "you have been blocked" markup.
 *
 * Returns the detected vendor (e.g. "cloudflare") or null when the body looks
 * like a normal HTML page.
 */
export function detectBotBlockProvider(input: {
  status: number;
  html: string;
  byteLen: number;
  url: string;
}): string | null {
  const { status, html, byteLen, url } = input;
  const lower = html.toLowerCase();
  // Cloudflare's "Sorry, you have been blocked" page is ~5KB with these markers.
  if (
    lower.includes("/cdn-cgi/") &&
    (lower.includes("sorry, you have been blocked") ||
      lower.includes("attention required! | cloudflare") ||
      lower.includes("cloudflare ray id"))
  ) {
    return "cloudflare";
  }
  if (lower.includes("__cf_chl") || lower.includes("cf-challenge")) return "cloudflare";
  if (lower.includes("captcha-delivery.com") || lower.includes("datado.me")) {
    return "datadome";
  }
  if (lower.includes("imperva") && lower.includes("incident id")) return "imperva";
  if (lower.includes("_incapsula_resource") || lower.includes("incap_ses_")) {
    return "imperva";
  }
  if (lower.includes("akamai") && lower.includes("reference") && status >= 400) {
    return "akamai";
  }
  // Heuristic: very short HTML responses that include both 'blocked' and 'human'
  // verification copy.
  if (
    byteLen < 30_000 &&
    /\b(blocked|access denied|verifying you are human)\b/.test(lower) &&
    !/<(form|article|product|nav)/i.test(lower)
  ) {
    return "unknown_waf";
  }
  void url;
  return null;
}

/** Fetch a URL once, sniff content type, and return either PDF bytes or HTML text. */
export type FetchedDocument =
  | { kind: "pdf"; bytes: Buffer; finalUrl: string }
  | { kind: "html"; html: string; finalUrl: string }
  | { kind: "blocked"; provider: string; finalUrl: string; status: number }
  | { kind: "error"; reason: string };

export async function fetchDocumentWithCap(url: string): Promise<FetchedDocument> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "error", reason: "invalid url" };
  }
  assertUrlSafeForFetch(parsed);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(parsed.href, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        ...chromeHeaders(),
        // Accept either HTML or PDF — manufacturer spec sheets often live at
        // extensionless paths that serve application/pdf.
        Accept:
          "application/pdf,application/xhtml+xml,application/octet-stream,text/html,*/*;q=0.8",
      },
    });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return { kind: "error", reason: "empty body" };

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const looksLikePdfByMime = contentType.includes("application/pdf");
    const looksLikePdfByBytes = sniffPdfMime(buf);

    if (looksLikePdfByMime || looksLikePdfByBytes) {
      if (buf.length > MAX_SPEC_PDF_BYTES) {
        return { kind: "error", reason: "pdf too large" };
      }
      return { kind: "pdf", bytes: buf, finalUrl: res.url };
    }

    // For HTML responses (even 4xx/5xx that return HTML bodies), check for
    // bot-protection interstitials BEFORE returning. Many WAFs return a 200
    // OK with a challenge page that, if treated as normal HTML, would silently
    // poison discovery / extraction with zero useful content.
    const html = (buf.length > MAX_HTML_BYTES ? buf.subarray(0, MAX_HTML_BYTES) : buf).toString("utf8");
    const block = detectBotBlockProvider({
      status: res.status,
      html,
      byteLen: buf.length,
      url: res.url,
    });
    if (block) {
      return { kind: "blocked", provider: block, finalUrl: res.url, status: res.status };
    }
    if (isManufacturerHtmlErrorPage(html, { status: res.status })) {
      return { kind: "error", reason: "page not found (404)" };
    }
    if (!res.ok) return { kind: "error", reason: `HTTP ${res.status}` };
    return { kind: "html", html, finalUrl: res.url };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "fetch failed";
    return { kind: "error", reason: msg };
  } finally {
    clearTimeout(timeout);
  }
}

export async function downloadPdfBytes(url: string): Promise<Buffer | null> {
  const href = safeHttpsUrl(url);
  if (!href) return null;
  const u = new URL(href);
  assertUrlSafeForFetch(u);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(u.href, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        ...chromeHeaders(),
        Accept: "application/pdf,application/octet-stream,*/*;q=0.8",
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_SPEC_PDF_BYTES) return null;
    if (!sniffPdfMime(buf)) return null;
    return buf;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function downloadImageBytes(
  url: string,
  options?: { referer?: string | null }
): Promise<{
  bytes: Buffer;
  mimeType: string;
} | null> {
  const href = safeHttpsUrl(url);
  if (!href) return null;
  const u = new URL(href);
  assertUrlSafeForFetch(u);
  const referer = safeHttpsUrl(options?.referer ?? null);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(u.href, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        ...chromeHeaders(),
        Accept: "image/*,image/webp,image/apng,*/*;q=0.8",
        ...(referer ? { Referer: referer } : {}),
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return null;
    const sniffed = sniffImageMime(buf);
    if (!sniffed) return null;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (ct.startsWith("image/") && !ct.includes("svg")) {
      return { bytes: buf, mimeType: ct.split(";")[0] || sniffed };
    }
    return { bytes: buf, mimeType: sniffed };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Stable key for grouping schedule rows by manufacturer name. */
export function normalizeManufacturerKey(manufacturer: string): string {
  return manufacturer
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function manufacturerProgressSlug(manufacturer: string): string {
  const key = normalizeManufacturerKey(manufacturer);
  return key.replace(/\s+/g, "_").slice(0, 48) || "unknown";
}

/** Curated official domains for common lighting brands (schedule text variants). */
const KNOWN_MANUFACTURER_DOMAINS: Record<string, string> = {
  peerless: "peerlesslighting.com",
  "peerless lighting": "peerlesslighting.com",
  gotham: "gothamlighting.com",
  "gotham lighting": "gothamlighting.com",
  prudential: "prulite.com",
  "prudential lighting": "prulite.com",
  "mark architectural": "marklighting.com",
  mark: "marklighting.com",
  lithonia: "lithonia.com",
  "lithonia lighting": "lithonia.com",
  acuity: "acuitybrands.com",
  "acuity brands": "acuitybrands.com",
  acolyte: "genledbrands.com",
  "acolyte led": "genledbrands.com",
  amerlux: "amerlux.com",
  eureka: "eurekalighting.com",
  "eureka lighting": "eurekalighting.com",
  finelite: "finelite.com",
  genled: "genledbrands.com",
  "genled brands": "genledbrands.com",
  kuzco: "kuzcolighting.com",
  "kuzco lighting": "kuzcolighting.com",
  muuto: "muuto.com",
  "muuto lighting": "muuto.com",
  "visa lighting": "visalighting.com",
  visa: "visalighting.com",
  "we-ef": "we-ef.com",
  "we ef": "we-ef.com",
  "led linear": "led-linear.com",
  "linea light": "linealight.com",
  "linea light group": "linealight.com",
  "zero lighting": "zerolighting.com",
  "zero lighting via inform": "zerolighting.com",
  "light projects": "lightprojects.co.uk",
  lightprojects: "lightprojects.co.uk",
  focal: "focalpoint.com",
  "focal point": "focalpoint.com",
  lumenpulse: "lumenpulse.com",
  "lumen pulse": "lumenpulse.com",
  "traxon e cue": "traxon-ecue.com",
  "traxon ecue": "traxon-ecue.com",
  xal: "xal.com",
  fluxwerx: "fluxwerx.com",
  "fluxwerx lighting": "fluxwerx.com",
  "santa cole": "santacole.com",
  "santa and cole": "santacole.com",
  "santa & cole": "santacole.com",
  xtralight: "xtralight.com",
  "xtra light": "xtralight.com",
};

export function lookupKnownManufacturerDomain(manufacturer: string): string | null {
  const key = normalizeManufacturerKey(manufacturer);
  if (!key) return null;
  if (KNOWN_MANUFACTURER_DOMAINS[key]) return KNOWN_MANUFACTURER_DOMAINS[key]!;
  const withoutLighting = key.replace(/\blighting\b/g, "").trim();
  if (withoutLighting && KNOWN_MANUFACTURER_DOMAINS[withoutLighting]) {
    return KNOWN_MANUFACTURER_DOMAINS[withoutLighting]!;
  }
  return null;
}

export function manufacturerDomainGuess(manufacturer: string): string | null {
  const known = lookupKnownManufacturerDomain(manufacturer);
  if (known) return known;
  const name = manufacturer.trim().toLowerCase();
  if (!name) return null;
  const slug = name
    .replace(/\b(lighting|electric|inc|llc|corp|corporation|co)\b/gi, "")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 48);
  if (slug.length < 3) return null;
  return `${slug}.com`;
}

/** Prefer registrable domain from manufacturer URLs when AI domain field is wrong. */
export function deriveOfficialDomainFromSearchUrls(search: {
  productPageUrl?: string | null;
  specSheetUrl?: string | null;
  productImageUrl?: string | null;
}): string | null {
  for (const raw of [search.specSheetUrl, search.productPageUrl, search.productImageUrl]) {
    const url = safeHttpsUrl(raw);
    if (!url) continue;
    const host = hostnameFromUrl(url);
    if (host && !isResellerHostname(host)) {
      return registrableDomain(host);
    }
  }
  return null;
}

/** Multi-part public suffixes (longest first) — e.g. co.uk needs three labels, not two. */
const MULTI_PART_PUBLIC_SUFFIXES = [
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "co.nz",
  "co.jp",
  "co.kr",
  "co.za",
  "co.in",
  "com.br",
  "com.mx",
  "com.sg",
  "com.hk",
  "com.tw",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "co.uk",
] as const;

const PUBLIC_SUFFIX_ONLY = new Set<string>([
  ...MULTI_PART_PUBLIC_SUFFIXES,
  "com",
  "net",
  "org",
  "edu",
  "gov",
]);

/** True when a stored domain is only a TLD/public suffix (e.g. co.uk) with no brand label. */
export function isInvalidOfficialDomainHint(domain: string): boolean {
  const d = domain.trim().toLowerCase().replace(/^www\./, "");
  if (!d || !d.includes(".")) return true;
  return PUBLIC_SUFFIX_ONLY.has(d);
}

/**
 * Registrable domain (eTLD+1) from a hostname — handles co.uk, com.au, etc.
 * peerlesslighting.com → peerlesslighting.com; www.lightprojects.co.uk → lightprojects.co.uk
 */
export function registrableDomain(host: string): string {
  const h = host.replace(/^www\./, "").toLowerCase();
  const parts = h.split(".").filter(Boolean);
  if (parts.length < 2) return h;

  for (const suffix of MULTI_PART_PUBLIC_SUFFIXES) {
    const suffixParts = suffix.split(".");
    if (parts.length <= suffixParts.length) continue;
    const tail = parts.slice(-suffixParts.length).join(".");
    if (tail === suffix) {
      const labelCount = suffixParts.length + 1;
      return parts.slice(-labelCount).join(".");
    }
  }

  return parts.slice(-2).join(".");
}

/** Normalize user-entered domain or URL for official manufacturer site hints. */
export function normalizeOfficialManufacturerDomainInput(input: string): string {
  const raw = input.trim();
  if (!raw) return "";

  let host = raw.replace(/^www\./i, "");
  if (/^https?:\/\//i.test(raw) || (raw.includes("/") && raw.includes("."))) {
    const href = safeHttpsUrl(raw.includes("://") ? raw : `https://${raw.replace(/^\/+/, "")}`);
    const fromUrl = href ? hostnameFromUrl(href) : null;
    if (fromUrl) host = fromUrl;
  } else {
    host = host.split("/")[0] ?? host;
  }

  if (isInvalidOfficialDomainHint(host)) return host.toLowerCase();
  return registrableDomain(host);
}

/** Best official domain for display/HITL when enrichment stored a truncated suffix. */
export function resolveOfficialManufacturerDomainHint(
  enrichment: {
    officialManufacturerDomain?: string | null;
    productPageUrl?: string | null;
    specSheetUrl?: string | null;
    productImageUrl?: string | null;
  } | null
  | undefined
): string {
  const stored = enrichment?.officialManufacturerDomain?.trim().replace(/^www\./, "") ?? "";
  if (stored && !isInvalidOfficialDomainHint(stored)) {
    return registrableDomain(stored);
  }
  const fromUrls = enrichment ? deriveOfficialDomainFromSearchUrls(enrichment) : null;
  if (fromUrls) return registrableDomain(fromUrls);
  return stored;
}

const SPEC_PDF_PATH_HINT =
  /spec(?:ification)?|cut[\s-]?sheet|datasheet|technical|literature|download|resource|submittal|pdf/i;

const SPEC_PDF_URL_HINT =
  /\.pdf(?:\?|#|$)|\/pdf(?:\/|\?|$)|api\.we-ef\.com\/v\d+\/[^\s"'<>\\]*\/pdf|acuitybrands\.com\/api\/products\/getasset\/[^"'<>]+\.pdf/i;

const LED_LINEAR_DATASHEET_EMBED =
  /\/products\?(?:[^"'<>&]|&amp;)*%5Bactions%5D%5B0%5D=datasheet(?:[^"'<>&]|&amp;)*/gi;

/**
 * Strong path-word hints that the URL is a spec / cut sheet even when the
 * URL has no .pdf extension. Many manufacturer CDNs serve spec PDFs at
 * extensionless paths like /attachment/datasheet/<sku> or /downloads/spec-sheet/<sku>.
 * fetchDocumentWithCap will sniff the response Content-Type / magic bytes at
 * fetch time, so a false positive (HTML page) is rejected by the proof
 * capture flow without surfacing in the UI.
 */
const SPEC_DOC_PATH_HINT =
  /\/(?:datasheet|data-sheet|spec[-_]?sheet|cut[-_]?sheet|tech[-_]?sheet|technical(?:[-_]?sheet)?|product[-_]?sheet|submittal|variant\/report|attachment(?:s)?\/(?:datasheet|spec|cut[-_]?sheet|tech|product|literature)|downloads?\/(?:datasheet|spec|cut[-_]?sheet|tech|product|literature)|literature|brochure|product-data)\b/i;

const NON_SPEC_PDF_HINT =
  /install(?:ation)?[\s_-]?instruction|instruction[\s_-]?sheet|spectral(?:[\s_-]?data)?(?:[\s_-]?sheet|[\s_-]?report)?|spectraldatasheet|doc_type=spectral|lm[\s-]?79(?:[\s-]?08)?|ies[\s_-]?file|photometric(?:[\s_-]?report)?|test[\s_-]?report|technical_bulletin|accessories(?:[\s_-]?spec)?|247-2000|cowl|mount[\s_-]?tube|eyelid[\s_-]?cowl/i;

/** Rewrite brand subdomains (peerlesslighting.acuitybrands.com) to www.acuitybrands.com. */
export function normalizeAcuityBrandsCatalogUrl(url: string): string | null {
  const safe = safeHttpsUrl(url);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "acuitybrands.com") return safe;
    if (host.endsWith(".acuitybrands.com")) {
      parsed.hostname = "www.acuitybrands.com";
      return parsed.href;
    }
  } catch {
    return safe;
  }
  return safe;
}

/** Normalize OEM catalog URLs (Acuity brand subdomains, etc.). */
export function normalizeManufacturerCatalogUrl(url: string | null | undefined): string | null {
  const safe = safeHttpsUrl(url ?? "");
  if (!safe) return null;
  return normalizeWeEfSpecSheetPdfUrl(normalizeAcuityBrandsCatalogUrl(safe) ?? safe) ?? safe;
}

/**
 * WE-EF product pages sometimes embed locale-only PDF paths
 * (/v3/public/luminaires/{slug}/pdf/en) that 404. Rewrite to the downloadable
 * family spec PDF (/.../pdf/{slug}.pdf?locale=en-US).
 */
export function normalizeWeEfSpecSheetPdfUrl(url: string): string | null {
  const safe = safeHttpsUrl(url);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    if (parsed.hostname.replace(/^www\./, "").toLowerCase() !== "api.we-ef.com") {
      return safe;
    }

    const match = parsed.pathname.match(
      /^\/v(\d+)\/public\/luminaires\/([^/]+)\/pdf\/([^/]+)\/?$/i
    );
    if (!match) return safe;

    const [, version, slug, tail] = match;
    const pdfSlug = encodeWeEfPathToken(slug);
    if (!/\.pdf$/i.test(tail)) {
      const locale = /^en$/i.test(tail) ? "en-US" : tail;
      parsed.pathname = `/v${version}/public/luminaires/${pdfSlug}/pdf/${pdfSlug}.pdf`;
      parsed.search = `?locale=${encodeURIComponent(locale)}`;
      return parsed.href;
    }

    parsed.pathname = `/v${version}/public/luminaires/${pdfSlug}/pdf/${encodeWeEfPathToken(tail)}`;
    if (!parsed.searchParams.get("locale")) {
      parsed.searchParams.set("locale", "en-US");
      return parsed.href;
    }

    return parsed.href;
  } catch {
    return safe;
  }
}

function encodeWeEfPathToken(token: string): string {
  return token
    .replace(/%5b/gi, "[")
    .replace(/%5d/gi, "]")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D");
}

export function isLikelySpecDocumentUrl(url: string): boolean {
  return looksLikeSpecDocumentUrl(url);
}

/**
 * Product HTML pages must not occupy specSheetUrl — demote to productPageUrl
 * so ensureManufacturerSearchHasSpecSheet can scrape for a linked PDF.
 */
export function coerceManufacturerSearchDocumentUrls(
  search: OpenAiFixtureManufacturerSearch
): OpenAiFixtureManufacturerSearch {
  let productPageUrl = normalizeManufacturerCatalogUrl(search.productPageUrl);
  let specSheetUrl = normalizeManufacturerCatalogUrl(search.specSheetUrl);
  const productImageUrl = normalizeManufacturerCatalogUrl(search.productImageUrl);

  if (specSheetUrl && !looksLikeSpecDocumentUrl(specSheetUrl)) {
    if (!productPageUrl) {
      productPageUrl = specSheetUrl;
    }
    specSheetUrl = null;
  }

  if (
    productPageUrl &&
    specSheetUrl &&
    productPageUrl.replace(/\/+$/, "").toLowerCase() ===
      specSheetUrl.replace(/\/+$/, "").toLowerCase() &&
    !looksLikeSpecDocumentUrl(specSheetUrl)
  ) {
    specSheetUrl = null;
  }

  return { ...search, productPageUrl, specSheetUrl, productImageUrl };
}

export function isLedLinearConfiguratorSpecUrl(url: string): boolean {
  const host = hostnameFromUrl(url);
  if (host !== "led-linear.com" && !host?.endsWith(".led-linear.com")) return false;
  const lower = url.toLowerCase();
  return (
    /tx_led_product/.test(lower) &&
    /%5bactions%5d%5b0%5d=datasheet|\[actions\]\[0\]=datasheet/.test(lower)
  );
}

function looksLikeSpecDocumentUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (NON_SPEC_PDF_HINT.test(lower)) return false;
  if (isLedLinearConfiguratorSpecUrl(url)) return true;
  if (/acuitybrands\.com\/api\/products\/getasset/i.test(lower)) {
    if (/doc_type=(?:spec_sheet|specsheet)/i.test(lower)) return true;
    if (/doc_type=/i.test(lower)) return false;
  }
  if (SPEC_PDF_URL_HINT.test(lower)) return true;
  // Extensionless spec/cut-sheet URLs (e.g. /attachment/datasheet/<sku>) —
  // accept only when the path has a strong word that says "this is a spec".
  if (SPEC_DOC_PATH_HINT.test(lower)) return true;
  return false;
}

/** True when a saved OEM PDF URL is spectral data, LM-79, install sheet, etc. */
export function isRejectedNonSpecDocumentUrl(url: string | null | undefined): boolean {
  const safe = safeHttpsUrl(url?.trim() ?? "");
  if (!safe) return false;
  return !looksLikeSpecDocumentUrl(safe);
}

function resolveManufacturerAssetUrl(raw: string, pageUrl: string): string | null {
  const trimmed = raw.trim().replace(/\\+$/, "");
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return safeHttpsUrl(trimmed);
  if (trimmed.startsWith("//")) return safeHttpsUrl(`https:${trimmed}`);
  if (/^v\d+\//i.test(trimmed)) {
    return safeHttpsUrl(`https://api.we-ef.com/${trimmed.replace(/^\/+/, "")}`);
  }
  if (/^(?:api\.)?we-ef\.com\//i.test(trimmed)) {
    return safeHttpsUrl(`https://${trimmed.replace(/^\/+/, "")}`);
  }
  try {
    return safeHttpsUrl(new URL(trimmed, pageUrl).href);
  } catch {
    return null;
  }
}

function pushSpecCandidate(
  candidates: Array<{ url: string; textHint: number }>,
  raw: string,
  pageUrl: string,
  allowedDomains: readonly string[],
  anchorTextHint = 0
): void {
  const resolved = resolveManufacturerAssetUrl(raw, pageUrl);
  if (!resolved) return;
  const host = hostnameFromUrl(resolved);
  if (!host || !isAllowedManufacturerHost(host, allowedDomains)) return;
  // Accept the URL if it either looks spec-y on its own OR has strong anchor
  // text proof (e.g. anchor text "Download datasheet" pointing at an opaque
  // CDN URL with no spec word in the path). fetchDocumentWithCap sniffs the
  // response content-type at fetch time so this can't surface false positives.
  if (looksLikeSpecDocumentUrl(resolved) || anchorTextHint >= 8) {
    candidates.push({ url: resolved, textHint: anchorTextHint });
  }
}

/** Extract LED Linear TYPO3 configurator datasheet URLs embedded in product HTML. */
export function extractLedLinearDatasheetUrlsFromHtml(
  html: string,
  pageUrl: string
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  LED_LINEAR_DATASHEET_EMBED.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LED_LINEAR_DATASHEET_EMBED.exec(html)) !== null) {
    const raw = match[0]?.replace(/&amp;/gi, "&").trim();
    if (!raw) continue;
    const resolved = resolveManufacturerAssetUrl(raw, pageUrl);
    if (!resolved || seen.has(resolved)) continue;
    if (!isLedLinearConfiguratorSpecUrl(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

/** Find an official spec/cut-sheet PDF linked from a manufacturer product HTML page. */
export function discoverSpecSheetPdfUrlFromHtml(
  html: string,
  pageUrl: string,
  allowedDomains: readonly string[]
): string | null {
  const candidates: Array<{ url: string; textHint: number }> = [];

  for (const url of extractLedLinearDatasheetUrlsFromHtml(html, pageUrl)) {
    pushSpecCandidate(candidates, url, pageUrl, allowedDomains, 24);
  }

  // 1. Anchors with link text — read both href AND the visible text. When the
  //    text says "Download datasheet" / "Spec sheet" / etc., trust the href
  //    even if the URL path itself has no spec keywords. Manufacturers often
  //    use opaque CDN URLs (/files/abc123) but label them clearly in the UI.
  const anchorRe = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    const innerText = stripHtmlTags(match[2] ?? "").toLowerCase();
    const textBonus = scoreSpecAnchorText(innerText);
    pushSpecCandidate(candidates, raw, pageUrl, allowedDomains, textBonus);
  }

  // 2. Fallback: any href on the page (catches non-<a> attributes too).
  const hrefRe = /(?:href|data-href|data-url|data-pdf)\s*=\s*["']([^"']+)["']/gi;
  while ((match = hrefRe.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (raw) pushSpecCandidate(candidates, raw, pageUrl, allowedDomains, 0);
  }

  // 3. Embedded URL patterns (literal URLs in JSON / scripts).
  const embeddedPatterns = [
    /https?:\/\/[^\s"'<>\\]+\.pdf(?:\?[^\s"'<>\\]*)?/gi,
    /https?:\\\/\\\/[^&"'<>\s]+\.pdf(?:\?[^&"'<>\s]*)?/gi,
    /https?:\/\/(?:www\.)?acuitybrands\.com\/api\/products\/getasset\/[^\s"'<>\\]+\.pdf(?:\?[^\s"'<>\\]*)?/gi,
    /https?:\/\/api\.we-ef\.com\/[^\s"'<>\\]+/gi,
    /\/v\d+\/public\/luminaires\/[^\s"'<>\\]+\/pdf\/[^\s"'<>\\]+/gi,
    /"((?:https?:\/\/)?api\.we-ef\.com\/[^"]+)"/gi,
  ];

  for (const pattern of embeddedPatterns) {
    pattern.lastIndex = 0;
    while ((match = pattern.exec(html)) !== null) {
      const raw = (match[1] ?? match[0])?.trim().replace(/\\\//g, "/");
      if (raw) pushSpecCandidate(candidates, raw, pageUrl, allowedDomains, 0);
    }
  }

  if (candidates.length === 0) return null;

  // Dedupe by URL, keep the max textHint.
  const byUrl = new Map<string, number>();
  for (const c of candidates) {
    const prev = byUrl.get(c.url) ?? 0;
    if (c.textHint > prev) byUrl.set(c.url, c.textHint);
    else if (!byUrl.has(c.url)) byUrl.set(c.url, c.textHint);
  }
  const unique = [...byUrl.entries()].map(([url, textHint]) => ({ url, textHint }));
  unique.sort((a, b) => scoreSpecPdfUrl(b.url, b.textHint) - scoreSpecPdfUrl(a.url, a.textHint));
  const best = unique[0]?.url ?? null;
  return best ? normalizeWeEfSpecSheetPdfUrl(best) : null;
}

function stripHtmlTags(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Score anchor text for spec-sheet hint strength (0 = no signal). */
function scoreSpecAnchorText(text: string): number {
  if (!text) return 0;
  let score = 0;
  if (/\bdatasheet\b|\bdata\s*sheet\b/.test(text)) score += 12;
  if (/\bspec(?:ification)?\s*sheet\b/.test(text)) score += 12;
  if (/\bcut\s*sheet\b/.test(text)) score += 12;
  if (/\btech(?:nical)?\s*(?:data|sheet)\b/.test(text)) score += 10;
  if (/\bproduct\s*(?:data|sheet)\b/.test(text)) score += 8;
  if (/\bsubmittal\b/.test(text)) score += 8;
  if (/\bdownload\s+pdf\b/.test(text)) score += 6;
  if (/\b(?:specifications?|data|brochure|literature)\b/.test(text)) score += 3;
  if (/\binstall(?:ation)?\b/.test(text)) score -= 6;
  if (/\buser\s+manual\b|\bmanual\b/.test(text)) score -= 2;
  return score;
}

function scoreSpecPdfUrl(url: string, anchorTextHint = 0): number {
  const path = url.toLowerCase();
  let score = anchorTextHint;
  if (path.includes("spec")) score += 4;
  if (/family|luminaire_families|luminaires/.test(path)) score += 3;
  if (/cut[\s-]?sheet|datasheet/.test(path)) score += 4;
  if (path.includes("api.we-ef.com")) score += 2;
  if (NON_SPEC_PDF_HINT.test(path)) score -= 8;
  if (path.includes("install")) score -= 4;
  if (/\/pdf\/(?:en|de|fr|es|it|nl)(?:\?|#|$)/.test(path) && !/\.pdf(?:\?|#|$)/.test(path)) {
    score -= 12;
  }
  if (SPEC_PDF_PATH_HINT.test(path)) score += 1;
  // PDFs explicit in URL are more reliable than extensionless guesses.
  if (/\.pdf(?:\?|#|$)/.test(path)) score += 2;
  return score;
}
