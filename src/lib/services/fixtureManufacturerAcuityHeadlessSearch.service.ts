/**
 * Human-like Acuity Brands discovery via headless Chromium.
 *
 * Server-side fetch is blocked by Cloudflare; Coveo search and spec-sheet
 * accordions are JS-rendered. This navigates the public site the same way a
 * user would: search → pick a product card → open Spec Sheets → capture PDF.
 */

import type { Browser, Page } from "playwright";

import {
  HEADLESS_PAGE_LOAD_TIMEOUT_MS,
  HEADLESS_RESCUE_TIMEOUT_MS,
  isHeadlessRescueEnabled,
} from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import { scoreProductUrlForTokens } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { HEADLESS_OEM_DISCOVERY_NOTE } from "@/lib/services/fixtureManufacturerHeadlessDiscovery";
import {
  modelFamilyFromSchedule,
  normalizeManufacturerCatalogUrl,
  normalizeManufacturerKey,
  oemProductUrlPlausible,
  oemSiteSearchQueries,
  scheduleFamilyUrlMatchTokens,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import type { OfficialManufacturerSite, OpenAiFixtureManufacturerSearch } from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

const ACUITY_SEARCH_BASE = "https://www.acuitybrands.com/search";

export type AcuityHeadlessSearchResult = {
  productPageUrl: string | null;
  specSheetUrl: string | null;
  productName: string | null;
  reason: string;
};

export function isAcuityBrandsSite(site: Pick<OfficialManufacturerSite, "allowedDomains">): boolean {
  return site.allowedDomains.some((d) =>
    d.replace(/^www\./, "").toLowerCase().includes("acuitybrands.com")
  );
}

/** Coveo hash search — `/products/search?query=` 404s; `#q=` renders results. */
export function acuitySiteSearchUrl(query: string): string {
  return `${ACUITY_SEARCH_BASE}#q=${encodeURIComponent(query.trim())}`;
}

export function acuityBrandSlugFromManufacturer(manufacturer: string): string {
  return normalizeManufacturerKey(manufacturer)
    .replace(/\blighting\b/g, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function pickAcuitySpecSheetUrl(
  hrefs: readonly string[],
  scheduleModel: string | null | undefined
): string | null {
  const family = modelFamilyFromSchedule(scheduleModel)?.toLowerCase();
  const specCandidates = hrefs
    .map((raw) => normalizeManufacturerCatalogUrl(raw))
    .filter(Boolean) as string[];

  const specSheets = specCandidates.filter((url) => {
    const lower = url.toLowerCase();
    if (!lower.includes("/api/products/getasset/")) return false;
    if (lower.includes("doc_type=spec_sheet")) return true;
    if (/\.pdf(?:\?|#|$)/i.test(lower) && !/spectral|installation|brochure|technical_bulletin/i.test(lower)) {
      return true;
    }
    return false;
  });

  const ranked = [...new Set(specSheets)]
    .filter((url) => !url.includes("attachment=true"))
    .sort((a, b) => scoreAcuitySpecUrl(b, family) - scoreAcuitySpecUrl(a, family));

  return ranked[0] ?? null;
}

function scoreAcuitySpecUrl(url: string, family: string | null | undefined): number {
  const lower = url.toLowerCase();
  let score = 0;
  if (lower.includes("doc_type=spec_sheet")) score += 20;
  if (family && lower.includes(family)) score += 15;
  if (/opm4\.pdf/i.test(lower)) score += 10;
  if (/spectral|installation|brochure|technical_bulletin/i.test(lower)) score -= 30;
  return score;
}

function scoreAcuityProductUrl(
  url: string,
  tokens: readonly string[],
  productName: string | null | undefined,
  scheduleModel: string | null | undefined,
  brandSlug: string
): number {
  const lower = url.toLowerCase();
  if (brandSlug && !lower.includes(brandSlug)) return -100;
  if (!oemProductUrlPlausible(url, { productName, scheduleModel })) return -100;
  return scoreProductUrlForTokens(url, tokens, productName);
}

async function dismissCookieBanner(page: Page): Promise<void> {
  const selectors = [
    "#onetrust-accept-btn-handler",
    "#CybotCookiebotDialogBodyButtonAccept",
    'button:has-text("Accept all")',
    'button:has-text("Accept")',
  ];
  await page.waitForTimeout(800);
  for (const sel of selectors) {
    try {
      const btn = page.locator(sel).first();
      if ((await btn.count()) === 0) continue;
      if (!(await btn.isVisible({ timeout: 600 }))) continue;
      await btn.click({ timeout: 2000, force: true });
      await page.waitForTimeout(600);
      return;
    } catch {
      /* try next */
    }
  }
}

async function waitForAcuitySearchResults(page: Page): Promise<void> {
  try {
    await page.waitForSelector('a[href*="/products/detail/"]', {
      timeout: 14_000,
    });
  } catch {
    /* Coveo may be slow — caller checks link count */
  }
  await page.waitForTimeout(1500);
}

async function collectAcuityProductLinks(page: Page): Promise<Array<{ url: string; label: string }>> {
  const raw = await page.evaluate(() => {
    const seen = new Set<string>();
    const out: Array<{ url: string; label: string }> = [];
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
      const href = a.href;
      if (!href.includes("/products/detail/")) continue;
      const clean = href.split("#")[0] ?? href;
      if (seen.has(clean)) continue;
      seen.add(clean);
      const card =
        a.closest(".CoveoResult") ??
        a.closest("[class*='result']") ??
        a.closest("li") ??
        a.parentElement;
      const label = (card?.textContent ?? a.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);
      out.push({ url: clean, label });
    }
    return out;
  });
  return raw
    .map((r) => ({
      url: safeHttpsUrl(r.url) ?? "",
      label: r.label,
    }))
    .filter((r) => r.url);
}

async function extractAcuitySpecLinks(page: Page): Promise<string[]> {
  for (const sel of ["#specSheet", 'button:has-text("Spec Sheets")', "text=Spec Sheets"]) {
    try {
      const el = page.locator(sel).first();
      if ((await el.count()) === 0) continue;
      if (!(await el.isVisible({ timeout: 800 }))) continue;
      await el.click({ timeout: 2000 });
      await page.waitForTimeout(1200);
      break;
    } catch {
      /* optional accordion */
    }
  }

  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))
      .map((a) => a.href)
      .filter(
        (href) =>
          href.includes("/api/products/getasset/") ||
          /\.pdf(?:\?|#|$)/i.test(href)
      )
  );
}

async function readAcuityProductTitle(page: Page): Promise<string | null> {
  const title = await page.title();
  const fromTitle = title.split("|")[0]?.trim();
  if (fromTitle && fromTitle.length > 3) return fromTitle;
  const h1 = await page.locator("h1").first().textContent().catch(() => null);
  return h1?.trim() || null;
}

export async function browseAcuityForFixture(input: {
  manufacturer: string;
  scheduleModel: string | null | undefined;
  productName?: string | null;
  allowedDomains: readonly string[];
}): Promise<AcuityHeadlessSearchResult> {
  if (!isHeadlessRescueEnabled()) {
    return {
      productPageUrl: null,
      specSheetUrl: null,
      productName: null,
      reason: "Headless browse disabled (set HEADLESS_RESCUE_ENABLED=0 to disable on Node).",
    };
  }

  const model = input.scheduleModel?.trim() ?? "";
  const productName = input.productName?.trim() || null;
  const tokens = oemSiteSearchQueries(model, productName);
  if (tokens.length === 0) {
    return {
      productPageUrl: null,
      specSheetUrl: null,
      productName: null,
      reason: "No search tokens from schedule model.",
    };
  }

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return {
      productPageUrl: null,
      specSheetUrl: null,
      productName: null,
      reason: "Playwright not installed.",
    };
  }

  const brandSlug = acuityBrandSlugFromManufacturer(input.manufacturer);
  let browser: Browser | null = null;

  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: HEADLESS_RESCUE_TIMEOUT_MS,
      args: ["--disable-blink-features=AutomationControlled"],
    });
    const ctx = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: 1366, height: 900 },
      locale: "en-US",
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(HEADLESS_PAGE_LOAD_TIMEOUT_MS);

    for (const query of tokens.slice(0, 4)) {
      try {
        await page.goto(acuitySiteSearchUrl(query), {
          waitUntil: "domcontentloaded",
          timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
        });
      } catch {
        continue;
      }

      await dismissCookieBanner(page);
      await waitForAcuitySearchResults(page);

      const links = await collectAcuityProductLinks(page);
      if (links.length === 0) continue;

      const ranked = links
        .map((link) => ({
          ...link,
          score: scoreAcuityProductUrl(link.url, tokens, productName, model, brandSlug),
        }))
        .filter((l) => l.score > 0)
        .sort((a, b) => b.score - a.score);

      const best = ranked[0];
      if (!best) continue;

      try {
        await page.goto(best.url, {
          waitUntil: "domcontentloaded",
          timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
        });
      } catch {
        continue;
      }

      await dismissCookieBanner(page);
      try {
        await page.waitForLoadState("networkidle", { timeout: 6_000 });
      } catch {
        /* fine */
      }

      const specLinks = await extractAcuitySpecLinks(page);
      const specSheetUrl = pickAcuitySpecSheetUrl(specLinks, model);
      const resolvedProductName = await readAcuityProductTitle(page);

      return {
        productPageUrl: best.url,
        specSheetUrl,
        productName: resolvedProductName,
        reason: specSheetUrl
          ? `Acuity search "${query}" → ${best.label.slice(0, 80)}`
          : `Found product page via "${query}" but no spec sheet link in DOM.`,
      };
    }

    return {
      productPageUrl: null,
      specSheetUrl: null,
      productName: null,
      reason: `Acuity site search found no matching product for tokens: ${tokens.slice(0, 3).join(", ")}.`,
    };
  } catch (e) {
    return {
      productPageUrl: null,
      specSheetUrl: null,
      productName: null,
      reason: `Headless Acuity search error: ${e instanceof Error ? e.message : String(e)}`.slice(
        0,
        240
      ),
    };
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
  }
}

export async function acuityHeadlessSearchFromLine(input: {
  line: Pick<
    FixtureScheduleLineDraft,
    "manufacturer" | "model" | "catalogNumber" | "productName" | "scheduleDescription"
  >;
  site: OfficialManufacturerSite;
}): Promise<OpenAiFixtureManufacturerSearch | null> {
  if (!isAcuityBrandsSite(input.site)) return null;

  const model = scheduleModelNumber(input.line) ?? "";
  const productName = scheduleProductName(input.line);
  const browse = await browseAcuityForFixture({
    manufacturer: input.line.manufacturer?.trim() ?? input.site.manufacturer,
    scheduleModel: model,
    productName,
    allowedDomains: input.site.allowedDomains,
  });

  if (!browse.productPageUrl) return null;

  return {
    officialManufacturerDomain: input.site.officialDomain.replace(/^www\./, ""),
    productPageUrl: browse.productPageUrl,
    specSheetUrl: browse.specSheetUrl,
    productImageUrl: null,
    confidence: browse.specSheetUrl ? 0.9 : 0.75,
    modelMatchOnPage: Boolean(
      model &&
        scheduleFamilyUrlMatchTokens(model).some((t) =>
          browse.productPageUrl!.toLowerCase().includes(t)
        )
    ),
    filledFields: {
      productName: browse.productName,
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
    notes: `${HEADLESS_OEM_DISCOVERY_NOTE} ${browse.reason}`.slice(0, 500),
    rejectionReason: null,
  };
}

export const __testing__ = {
  scoreAcuitySpecUrl,
  pickAcuitySpecSheetUrl,
  acuitySiteSearchUrl,
  scoreAcuityProductUrl,
};
