/**
 * Headless-browser fallback used when:
 *   1. The OEM product page is bot-protected (Cloudflare/Datadome/etc.), AND
 *   2. The data sheet PDF is hidden behind a JS-rendered Downloads button that
 *      no search engine has indexed (Phase E found no real URL).
 *
 * Uses Playwright + headless Chromium to actually render the page, locate the
 * Downloads / Documentation section, and capture the spec sheet URL either
 * directly from `<a href>` attributes or by intercepting the navigation /
 * download event when a `<button>` triggers a tokenized CDN request.
 *
 * Heavy: ~1–2 s browser launch, 2–5 s page load, 1–2 s find+click. Gated by
 * `HEADLESS_RESCUE_ENABLED=1` env var so it never runs in environments that
 * can't host a Chromium process (Vercel Edge, etc.). Dynamic-imports the
 * `playwright` package so the app still builds when it's not installed.
 */

import type { Browser, BrowserContext, Page } from "playwright";

import { isHeadlessPreviewConfigured, isHeadlessRescueConfigured } from "@/lib/env";
import {
  ledLinearConfiguratorPageUrlGuesses,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import {
  detectBotBlockProvider,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isLedLinearConfiguratorSpecUrl,
  isLikelySpecDocumentUrl,
  isPdfBuffer,
} from "@/lib/services/fixtureManufacturerWeb.service";

const MAX_HEADLESS_HTML_CHARS = 800_000;
const MAX_HEADLESS_PDF_BYTES = 8 * 1024 * 1024;

const CHROMIUM_LAUNCH_ARGS = ["--disable-blink-features=AutomationControlled"];

export const HEADLESS_RESCUE_TIMEOUT_MS = 25_000;
export const HEADLESS_PAGE_LOAD_TIMEOUT_MS = 18_000;
export const MAX_CLICK_ATTEMPTS = 4;
export const MAX_LINKS_SCANNED = 60;

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

export type HeadlessSpecCandidate = {
  /** Discovered URL (may be a direct PDF link or a CDN URL captured during click). */
  url: string;
  /** What the visible link/button text said (used for ranking and labelling). */
  label: string;
  /** "anchor" = href on `<a>` extracted from DOM; "captured" = URL seen during click navigation/download. */
  source: "anchor" | "captured";
};

export type HeadlessBrowseResult = {
  /** Real PDF URL captured (if any). */
  pdfUrl: string | null;
  /** Anchor / captured URLs we observed but couldn't verify as PDF (debug). */
  candidates: HeadlessSpecCandidate[];
  /** Page-load outcome — useful for surfacing failures honestly. */
  pageLoaded: boolean;
  /** Plain-English reason if pdfUrl is null. */
  reason: string;
};

/** Rendered page content when server-side fetch is bot-blocked. */
export type HeadlessReadResult =
  | { kind: "html"; html: string; finalUrl: string }
  | { kind: "pdf"; bytes: Buffer; finalUrl: string }
  | { kind: "failed"; reason: string };

export function isHeadlessRescueEnabled(): boolean {
  return isHeadlessRescueConfigured();
}

export function isHeadlessPreviewEnabled(): boolean {
  return isHeadlessPreviewConfigured();
}

/**
 * CSS selector candidates that typically wrap a fixture's spec sheet link.
 * Order matters: most-specific first.
 */
const SPEC_TEXT_REGEX =
  /(data\s*sheet|datasheet|spec(?:ification)?\s*sheet|cut\s*sheet|technical\s*(?:data|sheet)|product\s*(?:data|sheet)|submittal|download\s+(?:datasheet|spec|cut)|(?:print|generate)\s+(?:product\s+)?pdf(?:\s+report)?|pdf\s+report|variant\s+report)/i;

const VARIANT_REPORT_PATH_REGEX = /\/variant\/report/i;

const NEGATIVE_TEXT_REGEX =
  /\b(install(?:ation)?\s*instruction|user\s*manual|brochure\s+only|catalog|accessories|cowl|mount\s*tube|eyelid\s*cowl)\b/i;

const NEGATIVE_SPEC_URL_REGEX =
  /accessories|247-2000|cowl|mount[\s_-]?tube|eyelid[\s_-]?cowl/i;

/** Spec links that require configurator selections belong in Phase G, not F. */
function isConfiguratorGeneratedSpecUrl(url: string): boolean {
  return VARIANT_REPORT_PATH_REGEX.test(url);
}

/**
 * Try to dismiss the cookie / consent banner that BLOCKS the rest of the page
 * on most modern manufacturer sites. Without this, our DOM scanner sees only
 * the Cookiebot/OneTrust/etc. dialog — never the Downloads section.
 *
 * Strategy: try vendor-specific selectors first (most reliable), then text
 * fallbacks. We don't care whether the user "accepts" or "denies" — we just
 * want the banner gone so the Downloads section becomes visible. Many banners
 * accept "Deny" / "Reject" with no impact on basic page content.
 */
async function dismissCookieBanner(page: Page): Promise<void> {
  // Vendor-specific button IDs / data-attrs — most reliable when present.
  const vendorSelectors = [
    "#CybotCookiebotDialogBodyButtonAccept", // Cookiebot
    "#CybotCookiebotDialogBodyLevelButtonAccept",
    "#CybotCookiebotDialogBodyButtonDecline",
    "#onetrust-accept-btn-handler", // OneTrust
    "#onetrust-reject-all-handler",
    "#truste-consent-button", // TrustArc
    "#truste-consent-required",
    ".ot-pc-refuse-all-handler",
    'button[id*="acceptCookie"]',
    'button[id*="rejectCookie"]',
    'button[data-cookieconsent="accept"]',
    'button[data-cookieconsent="dismiss"]',
  ];
  // Text-based fallbacks (case-insensitive substring match).
  const textSelectors = [
    'button:has-text("Allow all cookies")',
    'button:has-text("Allow all")',
    'button:has-text("Accept all cookies")',
    'button:has-text("Accept all")',
    'button:has-text("I agree")',
    'button:has-text("Accept")',
    'button:has-text("Reject all")',
    'button:has-text("Deny")',
    'button:has-text("OK")',
    'button:has-text("Got it")',
  ];
  const all = [...vendorSelectors, ...textSelectors];

  // Banners sometimes appear AFTER page load (lazy). Give them a moment.
  await page.waitForTimeout(800);

  for (const sel of all) {
    try {
      const btn = page.locator(sel).first();
      if ((await btn.count()) === 0) continue;
      if (!(await btn.isVisible({ timeout: 600 }))) continue;
      await btn.click({ timeout: 2000, force: true });
      await page.waitForTimeout(800);
      // After dismissal, give JS a chance to load the now-unblocked content.
      try {
        await page.waitForLoadState("networkidle", { timeout: 3500 });
      } catch {
        /* fine */
      }
      return;
    } catch {
      /* try next */
    }
  }
}

/** Score how spec-sheet-like a piece of visible text is (higher = better). */
function scoreSpecText(text: string, url = ""): number {
  if (!text) return 0;
  if (NEGATIVE_TEXT_REGEX.test(text)) return -2;
  let score = 0;
  if (/\bdata\s*sheet\b|\bdatasheet\b/i.test(text)) score += 10;
  if (/\bspec(?:ification)?\s*sheet\b/i.test(text)) score += 10;
  if (/\bcut\s*sheet\b/i.test(text)) score += 10;
  if (/\btech(?:nical)?\s*(?:data|sheet)\b/i.test(text)) score += 6;
  if (/\bsubmittal\b/i.test(text)) score += 6;
  if (/\bdownload\b/i.test(text) && score > 0) score += 2;
  const lowerUrl = url.toLowerCase();
  if (NEGATIVE_SPEC_URL_REGEX.test(lowerUrl)) score -= 50;
  if (/lp-ms|4531|4532|lp-sb/.test(lowerUrl)) score += 25;
  if (/tx_led_product.*datasheet/i.test(lowerUrl)) score += 30;
  if (/\.pdf(?:\?|#|$)/i.test(lowerUrl)) score += 3;
  return score;
}

/**
 * Walk the rendered DOM and return every download URL whose row contains
 * spec-sheet text. Handles three common modern SPA patterns:
 *
 *   Pattern 1 — <a href="x.pdf">Data sheet</a>
 *     Direct anchor with spec text. Easy.
 *
 *   Pattern 2 — <p>Data sheet</p> ... <a href="x.pdf" download> ⬇ </a>
 *     Label in one element, download trigger in an adjacent anchor with only
 *     an icon. We find the label, walk up to the row container, then collect
 *     every `<a href>` inside that row.
 *
 *   Pattern 3 — <li>Data sheet ... <a download href="x.pdf">...</a></li>
 *     Label and link in the same list item.
 *
 * For every candidate URL we use the SPEC text from the surrounding row as
 * the label, which is what the user sees in the UI.
 */
async function collectSpecLinks(
  page: Page,
  allowedDomains: ReadonlyArray<string>
): Promise<HeadlessSpecCandidate[]> {
  const raw = await page.evaluate(
    ({ regexSource, negRegexSource, maxLinks }) => {
      const re = new RegExp(regexSource, "i");
      const negRe = new RegExp(negRegexSource, "i");
      const seen = new Set<string>();
      const out: Array<{ text: string; href: string }> = [];

      // 1. Direct anchors with spec text in their visible label.
      for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
        const text = (a.innerText || a.textContent || "")
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 160);
        if (text && re.test(text) && !negRe.test(text)) {
          if (!seen.has(a.href)) {
            seen.add(a.href);
            out.push({ text: text.slice(0, 120), href: a.href });
          }
        }
      }

      // 2. Spec-text labels (any element type) → find anchors inside the same
      // row / list item / nearest ancestor that has them.
      const labels = Array.from(document.querySelectorAll<HTMLElement>("p, span, div, li, td, dt, dd, h3, h4"));
      for (const el of labels) {
        if (out.length >= maxLinks) break;
        // Only consider elements whose OWN text (not descendants') matches —
        // avoids re-matching every ancestor of a deeply nested label.
        const ownText = ((el.childNodes ? Array.from(el.childNodes) : [])
          .filter((n) => n.nodeType === 3)
          .map((n) => (n.textContent || "").trim())
          .join(" ")
          .trim() ||
          (el.innerText || "").trim())
          .replace(/\s+/g, " ")
          .slice(0, 160);
        if (!ownText) continue;
        if (!re.test(ownText) || negRe.test(ownText)) continue;

        // Walk up to find the nearest ancestor that contains a download
        // anchor — limit to 6 levels to avoid grabbing huge containers.
        let row: HTMLElement | null = el;
        for (let depth = 0; depth < 6 && row; depth++) {
          const anchors = Array.from(row.querySelectorAll<HTMLAnchorElement>("a[href]"));
          if (anchors.length > 0) {
            for (const a of anchors) {
              if (out.length >= maxLinks) break;
              if (seen.has(a.href)) continue;
              seen.add(a.href);
              out.push({ text: ownText.slice(0, 120), href: a.href });
            }
            break;
          }
          row = row.parentElement;
        }
      }

      return out;
    },
    {
      regexSource: SPEC_TEXT_REGEX.source,
      negRegexSource: NEGATIVE_TEXT_REGEX.source,
      maxLinks: MAX_LINKS_SCANNED,
    }
  );

  const candidates: HeadlessSpecCandidate[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const host = hostnameFromUrl(r.href);
    if (!host) continue;
    if (allowedDomains.length > 0 && !isAllowedManufacturerHost(host, allowedDomains)) {
      continue;
    }
    if (seen.has(r.href)) continue;
    if (isConfiguratorGeneratedSpecUrl(r.href)) continue;
    seen.add(r.href);
    candidates.push({ url: r.href, label: r.text, source: "anchor" });
  }
  candidates.sort(
    (a, b) => scoreSpecText(b.label, b.url) - scoreSpecText(a.label, a.url)
  );
  return candidates;
}

async function collectLedLinearDatasheetLinks(
  page: Page,
  allowedDomains: ReadonlyArray<string>
): Promise<HeadlessSpecCandidate[]> {
  const host = hostnameFromUrl(page.url());
  if (host !== "led-linear.com" && !host?.endsWith(".led-linear.com")) return [];

  const raw = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLAnchorElement>(
        'a[href*="tx_led_product"], a[href*="actions%5D%5B0%5D=datasheet"]'
      )
    ).map((a) => a.href)
  );

  const candidates: HeadlessSpecCandidate[] = [];
  const seen = new Set<string>();
  for (const href of raw) {
    if (!href || seen.has(href)) continue;
    if (!isLedLinearConfiguratorSpecUrl(href)) continue;
    const h = hostnameFromUrl(href);
    if (!h || (allowedDomains.length > 0 && !isAllowedManufacturerHost(h, allowedDomains))) {
      continue;
    }
    seen.add(href);
    candidates.push({ url: href, label: "Spec sheet (LED Linear configurator)", source: "anchor" });
  }
  candidates.sort(
    (a, b) => scoreSpecText(b.label, b.url) - scoreSpecText(a.label, a.url)
  );
  return candidates;
}

function isLedLinearHost(url: string): boolean {
  const host = hostnameFromUrl(url);
  return host === "led-linear.com" || !!host?.endsWith(".led-linear.com");
}

async function openLedLinearConfiguratorPage(
  page: Page,
  productPageUrl: string,
  scheduleModel?: string | null
): Promise<string | null> {
  const guesses = ledLinearConfiguratorPageUrlGuesses(null, scheduleModel);
  const familyMatch = productPageUrl.match(/\/products\/([^/?#]+)/i);
  const family = familyMatch?.[1];
  const targets = guesses.filter((url) => !family || url.includes(`/products/${family}/`));
  for (const target of targets.length > 0 ? targets : guesses) {
    try {
      await page.goto(target.replace(/#.*$/, ""), {
        waitUntil: "domcontentloaded",
        timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
      });
      await page.waitForTimeout(1_500);
      try {
        await page.locator('a[href="#downloads"]').first().click({ timeout: 2_000 });
        await page.waitForTimeout(800);
      } catch {
        /* hash nav optional */
      }
      const links = await collectLedLinearDatasheetLinks(page, ["led-linear.com"]);
      if (links.length > 0) return links[0]!.url;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Click each spec-shaped element. Modern manufacturer SPAs typically render
 * Downloads as styled rows where the label ("Data sheet") is a `<div>` and
 * the actual download trigger is a sibling button with an icon (no text).
 *
 * Strategy:
 *   1. Find every row in the page that contains spec-shaped text.
 *   2. Within that row, find the nearest clickable element (button or anchor
 *      with an SVG/icon — typical download UI pattern).
 *   3. Race the click against download / popup / PDF response events.
 *   4. Any URL captured with Content-Type: application/pdf wins.
 */
async function clickAndCapturePdfUrl(
  page: Page,
  ctx: BrowserContext,
  allowedDomains: ReadonlyArray<string>,
  shouldAbort?: () => boolean | Promise<boolean>
): Promise<{ pdfUrl: string | null; captured: HeadlessSpecCandidate[] }> {
  const capturedUrls = new Set<string>();
  const captured: HeadlessSpecCandidate[] = [];

  const recordCandidate = (url: string, label: string): boolean => {
    if (capturedUrls.has(url)) return false;
    const host = hostnameFromUrl(url);
    if (!host) return false;
    if (allowedDomains.length > 0 && !isAllowedManufacturerHost(host, allowedDomains)) {
      return false;
    }
    capturedUrls.add(url);
    captured.push({ url, label, source: "captured" });
    return true;
  };

  // Watch every response in the context for PDF MIME types — even when the
  // download is intercepted by Chromium, the originating response has the
  // right Content-Type, so this catches most cases.
  let pdfFromResponse: string | null = null;
  const onResponse = (resp: { headers(): Record<string, string>; url(): string }): void => {
    try {
      const u = resp.url();
      const ct = (resp.headers()["content-type"] || "").toLowerCase();
      if (ct.includes("application/pdf") || ct.includes("application/x-download")) {
        if (recordCandidate(u, "(network response application/pdf)")) {
          pdfFromResponse = u;
        }
        return;
      }
      if (isLedLinearConfiguratorSpecUrl(u) && recordCandidate(u, "(LED Linear configurator datasheet)")) {
        pdfFromResponse = u;
      }
    } catch {
      /* response inspection best-effort */
    }
  };
  ctx.on("response", onResponse);

  // Find spec-shaped TEXT (anywhere — div, span, li, row), then walk up to the
  // enclosing row, then click the first button/anchor inside that row.
  const matchTexts = [
    "Data sheet",
    "Datasheet",
    "Spec sheet",
    "Specification sheet",
    "Cut sheet",
    "Technical data",
    "Product data",
    "Submittal",
  ];

  for (const t of matchTexts) {
    if (await shouldAbort?.()) break;
    if (pdfFromResponse) break;
    if (captured.length >= MAX_CLICK_ATTEMPTS) break;

    // Find every element whose VISIBLE TEXT exactly matches the label (any tag).
    // Strict label match (case-insensitive, with optional trailing whitespace
    // and pdf/.pdf extension) avoids matching prose paragraphs.
    const labelLocator = page.locator(`text=/^\\s*${t}(?:\\s*\\.?pdf)?\\s*$/i`);
    const count = await labelLocator.count();
    if (count === 0) continue;

    for (let i = 0; i < Math.min(count, 3); i++) {
      if (pdfFromResponse) break;
      const label = labelLocator.nth(i);
      if (!(await label.isVisible({ timeout: 400 }).catch(() => false))) continue;

      // Find the row container: walk up until we hit an element with a button
      // or anchor child (the download icon).
      const trigger = label.locator(
        'xpath=ancestor::*[count(.//button|.//a)>0][1]//button | ancestor::*[count(.//button|.//a)>0][1]//a'
      ).first();

      const downloadPromise = page.waitForEvent("download", { timeout: 4000 }).catch(() => null);
      const popupPromise = ctx.waitForEvent("page", { timeout: 4000 }).catch(() => null);

      try {
        if ((await trigger.count()) > 0) {
          await trigger.click({ timeout: 2000, force: true });
        } else {
          // No nested button — click the label itself (some sites bind click
          // handlers directly to the row).
          await label.click({ timeout: 2000, force: true });
        }
      } catch {
        continue;
      }

      const [dl, popup] = await Promise.all([downloadPromise, popupPromise]);
      if (dl) {
        const u = dl.url();
        if (recordCandidate(u, t)) {
          pdfFromResponse = u;
        }
        try {
          await dl.cancel();
        } catch {
          /* ignore */
        }
      }
      if (popup) {
        const u = popup.url();
        if (
          recordCandidate(u, t) &&
          (/\.pdf(?:\?|#|$)/i.test(u) || isLedLinearConfiguratorSpecUrl(u)) &&
          !pdfFromResponse
        ) {
          pdfFromResponse = u;
        }
        try {
          await popup.close();
        } catch {
          /* ignore */
        }
      }
      // Give network captures a beat to fire.
      await page.waitForTimeout(600);
    }
  }

  ctx.off("response", onResponse);
  return { pdfUrl: pdfFromResponse, captured };
}

export type HeadlessBrowseInput = {
  url: string;
  allowedDomains: ReadonlyArray<string>;
  shouldAbort?: () => boolean | Promise<boolean>;
};

export type HeadlessBrowserSession = {
  browseProductPage: (input: HeadlessBrowseInput) => Promise<HeadlessBrowseResult>;
  dispose: () => Promise<void>;
};

function headlessDisabledResult(reason: string): HeadlessBrowseResult {
  return {
    pdfUrl: null,
    candidates: [],
    pageLoaded: false,
    reason,
  };
}

async function browseProductPageInContext(
  browser: Browser,
  input: HeadlessBrowseInput
): Promise<HeadlessBrowseResult> {
  const ctx = await browser.newContext({
    userAgent: CHROME_UA,
    viewport: { width: 1366, height: 900 },
    acceptDownloads: true,
  });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(HEADLESS_PAGE_LOAD_TIMEOUT_MS);

    try {
      await page.goto(input.url, {
        waitUntil: "domcontentloaded",
        timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
      });
    } catch {
      return {
        pdfUrl: null,
        candidates: [],
        pageLoaded: false,
        reason: "Page navigation failed (timeout, DNS, or invalid response).",
      };
    }

    try {
      await page.waitForLoadState("networkidle", { timeout: 6_000 });
    } catch {
      /* fine — some sites never go idle */
    }

    if (await input.shouldAbort?.()) {
      return {
        pdfUrl: null,
        candidates: [],
        pageLoaded: true,
        reason: "Aborted before scanning Downloads section.",
      };
    }

    await dismissCookieBanner(page);

    if (isLedLinearHost(input.url)) {
      const ledLinearUrl = await openLedLinearConfiguratorPage(page, input.url, null);
      if (ledLinearUrl) {
        return {
          pdfUrl: ledLinearUrl,
          candidates: [{ url: ledLinearUrl, label: "Spec sheet (LED Linear configurator)", source: "anchor" }],
          pageLoaded: true,
          reason: "LED Linear configurator datasheet URL from Downloads tab.",
        };
      }
    }

    await openDownloadsSection(page);

    const ledLinearLinks = await collectLedLinearDatasheetLinks(page, input.allowedDomains);
    if (ledLinearLinks.length > 0) {
      return {
        pdfUrl: ledLinearLinks[0]!.url,
        candidates: ledLinearLinks,
        pageLoaded: true,
        reason: "LED Linear configurator datasheet anchor on page.",
      };
    }

    const anchorCandidates = await collectSpecLinks(page, input.allowedDomains);

    for (const c of anchorCandidates) {
      if (isConfiguratorGeneratedSpecUrl(c.url)) continue;
      if (/\.pdf(?:\?|#|$)/i.test(c.url)) {
        return {
          pdfUrl: c.url,
          candidates: [c],
          pageLoaded: true,
          reason: `Direct PDF anchor on page: "${c.label}".`,
        };
      }
    }

    const { pdfUrl, captured } = await clickAndCapturePdfUrl(
      page,
      ctx,
      input.allowedDomains,
      input.shouldAbort
    );
    const allCandidates = [...anchorCandidates, ...captured];
    if (pdfUrl) {
      return {
        pdfUrl,
        candidates: allCandidates,
        pageLoaded: true,
        reason: `Captured PDF via headless click (${allCandidates.length} candidate(s) scanned).`,
      };
    }
    return {
      pdfUrl: null,
      candidates: allCandidates,
      pageLoaded: true,
      reason:
        allCandidates.length === 0
          ? "No spec-sheet links or buttons visible on the rendered page."
          : `Found ${allCandidates.length} spec-shaped element(s) but none yielded a PDF URL.`,
    };
  } finally {
    try {
      await ctx.close();
    } catch {
      /* ignore */
    }
  }
}

/** Reuse one Chromium process across multiple product pages in a brand batch. */
export async function createHeadlessBrowserSession(): Promise<HeadlessBrowserSession | null> {
  if (!isHeadlessRescueEnabled()) return null;

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return null;
  }

  let browser: Browser | null = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: HEADLESS_RESCUE_TIMEOUT_MS,
      args: CHROMIUM_LAUNCH_ARGS,
    });
  } catch {
    return null;
  }

  return {
    browseProductPage: (input) => browseProductPageInContext(browser!, input),
    dispose: async () => {
      try {
        await browser?.close();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * Browse a product page with a real headless browser and return a captured
 * spec-sheet PDF URL (if any). Always returns; never throws.
 */
export async function browseProductPageHeadless(
  input: HeadlessBrowseInput
): Promise<HeadlessBrowseResult> {
  if (!isHeadlessRescueEnabled()) {
    return headlessDisabledResult(
      "Headless browse disabled (set HEADLESS_RESCUE_ENABLED=1 or use Node runtime)."
    );
  }

  const session = await createHeadlessBrowserSession();
  if (!session) {
    return headlessDisabledResult(
      "Playwright package not installed; install with `pnpm add playwright && npx playwright install chromium`."
    );
  }

  try {
    return await session.browseProductPage(input);
  } catch (e) {
    return {
      pdfUrl: null,
      candidates: [],
      pageLoaded: false,
      reason: `Headless browse error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 240),
    };
  } finally {
    await session.dispose();
  }
}

function manufacturerSiteOrigin(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}/`;
  } catch {
    return "";
  }
}

function isLikelyDirectSpecPdfUrl(url: string): boolean {
  return isLikelySpecDocumentUrl(url);
}

async function warmManufacturerSession(page: Page, origin: string): Promise<void> {
  if (!origin) return;
  try {
    await page.goto(origin, {
      waitUntil: "domcontentloaded",
      timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
    });
    await dismissCookieBanner(page);
    await page.waitForTimeout(1_200);
  } catch {
    /* best-effort cookie / challenge pass */
  }
}

async function openDownloadsSection(page: Page): Promise<boolean> {
  for (const sel of [
    'a[href="#downloads"]',
    'a:has-text("Downloads")',
    'nav a:has-text("Downloads")',
    "text=DOWNLOADS",
    "#specSheet",
    'button:has-text("Spec Sheets")',
    "text=Spec Sheets",
    'button:has-text("Downloads")',
    'a[href*="/downloads"]',
  ]) {
    try {
      const el = page.locator(sel).first();
      if ((await el.count()) === 0) continue;
      if (!(await el.isVisible({ timeout: 800 }))) continue;
      await el.click({ timeout: 2_000 });
      await page.waitForTimeout(1_200);
      return true;
    } catch {
      /* optional accordion / nav */
    }
  }
  return false;
}

/** @deprecated use openDownloadsSection */
async function openSpecSheetsPanel(page: Page): Promise<void> {
  await openDownloadsSection(page);
}

async function navigateOffListingPage(page: Page): Promise<void> {
  const isListing = await page.evaluate(() => {
    const text = document.body?.innerText ?? "";
    return /Show\s+\d+\s+Products|Sort by Default Order|products?\s+found/i.test(text);
  });
  if (!isListing) return;

  for (const sel of [
    "main h2 a",
    "main h3 a",
    "article h2 a",
    "article h3 a",
    'main a[href*="product"]',
    ".product-title a",
  ]) {
    try {
      const link = page.locator(sel).first();
      if ((await link.count()) === 0) continue;
      if (!(await link.isVisible({ timeout: 800 }))) continue;
      await link.click({ timeout: 3_000 });
      await page.waitForLoadState("domcontentloaded", { timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS });
      await page.waitForTimeout(800);
      return;
    } catch {
      continue;
    }
  }
}

async function pickBestSpecCandidate(
  page: Page,
  allowedDomains: readonly string[]
): Promise<HeadlessSpecCandidate | null> {
  const links = await collectSpecLinks(page, allowedDomains);
  const ledLinearLinks = await collectLedLinearDatasheetLinks(page, allowedDomains);
  const merged = [...ledLinearLinks, ...links];
  if (merged.length === 0) return null;
  const pdfLinks = merged.filter(
    (link) =>
      /\.pdf(?:\?|#|$)/i.test(link.url) ||
      /\/downloads\/specs\//i.test(link.url) ||
      /\/getasset\//i.test(link.url) ||
      isLedLinearConfiguratorSpecUrl(link.url)
  );
  const ranked = (pdfLinks.length > 0 ? pdfLinks : merged).sort(
    (a, b) => scoreSpecText(b.label, b.url) - scoreSpecText(a.label, a.url)
  );
  return ranked[0] ?? null;
}

export type HeadlessPreviewEvidence = {
  kind: "spec_pdf" | "product_page";
  pdfBytes?: Buffer;
  pdfUrl?: string;
  notes?: string;
};

/**
 * Lean-mode headless pass: open Downloads / scan for spec PDF before falling
 * back to a product-page screenshot.
 */
export async function discoverEvidenceViaHeadlessPreview(input: {
  url: string;
  allowedDomains?: readonly string[];
  scheduleModel?: string | null;
}): Promise<HeadlessPreviewEvidence | null> {
  if (!isHeadlessPreviewEnabled()) return null;

  const host = hostnameFromUrl(input.url);
  if (!host) return null;
  const allowedDomains =
    input.allowedDomains && input.allowedDomains.length > 0
      ? input.allowedDomains
      : [host.replace(/^www\./, "")];

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return null;
  }

  let browser: Browser | null = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: HEADLESS_RESCUE_TIMEOUT_MS,
      args: CHROMIUM_LAUNCH_ARGS,
    });
    const ctx = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: 1366, height: 900 },
      locale: "en-US",
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(HEADLESS_PAGE_LOAD_TIMEOUT_MS);

    const origin = manufacturerSiteOrigin(input.url);
    await warmManufacturerSession(page, origin);

    await page.goto(input.url, {
      waitUntil: "domcontentloaded",
      timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
    });
    try {
      await page.waitForLoadState("networkidle", { timeout: 6_000 });
    } catch {
      /* some OEM sites never go idle */
    }
    await dismissCookieBanner(page);
    await navigateOffListingPage(page);

    if (isLedLinearHost(input.url)) {
      const ledLinearUrl = await openLedLinearConfiguratorPage(
        page,
        input.url,
        input.scheduleModel
      );
      if (ledLinearUrl) {
        const pdfBytes = await readPdfBytesInBrowserPage(page, ledLinearUrl);
        if (pdfBytes && pdfBytes.length <= MAX_HEADLESS_PDF_BYTES) {
          return {
            kind: "spec_pdf",
            pdfBytes,
            pdfUrl: ledLinearUrl,
            notes: "LED Linear configurator datasheet URL (headless).",
          };
        }
        if (isLedLinearConfiguratorSpecUrl(ledLinearUrl)) {
          return {
            kind: "spec_pdf",
            pdfUrl: ledLinearUrl,
            notes: "LED Linear configurator datasheet URL captured; PDF verify deferred to fetch.",
          };
        }
      }
    }

    let candidate = await pickBestSpecCandidate(page, allowedDomains);
    if (!candidate) {
      await openDownloadsSection(page);
      candidate = await pickBestSpecCandidate(page, allowedDomains);
    }
    if (!candidate && origin) {
      try {
        await page.goto(new URL("/downloads/", origin).href, {
          waitUntil: "domcontentloaded",
          timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
        });
        await dismissCookieBanner(page);
        candidate = await pickBestSpecCandidate(page, allowedDomains);
      } catch {
        /* downloads index optional */
      }
    }

    if (candidate) {
      const pdfBytes = isLikelyDirectSpecPdfUrl(candidate.url)
        ? await readPdfBytesInBrowserPage(page, candidate.url)
        : null;
      if (pdfBytes && pdfBytes.length <= MAX_HEADLESS_PDF_BYTES) {
        return {
          kind: "spec_pdf",
          pdfBytes,
          pdfUrl: candidate.url,
          notes: `Found via headless Downloads scan: ${candidate.label}`,
        };
      }
      if (isLedLinearConfiguratorSpecUrl(candidate.url)) {
        return {
          kind: "spec_pdf",
          pdfUrl: candidate.url,
          notes: `LED Linear configurator URL via Downloads scan: ${candidate.label}`,
        };
      }
    }

    return {
      kind: "product_page",
      notes: candidate
        ? "Downloads scanned; spec link found but PDF could not be verified."
        : "Downloads section scanned; no spec PDF link found on page.",
    };
  } catch {
    return null;
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
  }
}

async function readPdfFromNavigationResponse(
  response: Awaited<ReturnType<Page["goto"]>>
): Promise<Buffer | null> {
  if (!response?.ok()) return null;
  try {
    const body = await response.body();
    return body.length > 0 && isPdfBuffer(body) ? body : null;
  } catch {
    return null;
  }
}

async function readPdfBytesInBrowserPage(page: Page, url: string): Promise<Buffer | null> {
  try {
    const referer = page.url()?.trim() || manufacturerSiteOrigin(url) || url;
    const response = await page.context().request.get(url, {
      timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
      headers: {
        Accept: "application/pdf,application/octet-stream,*/*;q=0.8",
        Referer: referer,
      },
    });
    if (response.ok()) {
      const body = Buffer.from(await response.body());
      if (isPdfBuffer(body)) return body;
    }
  } catch {
    /* fall back to in-page fetch */
  }

  try {
    const arr = await page.evaluate(async (href) => {
      try {
        const res = await fetch(href, { credentials: "include", redirect: "follow" });
        if (!res.ok) return null;
        const ab = await res.arrayBuffer();
        if (ab.byteLength < 5) return null;
        const u8 = new Uint8Array(ab);
        if (u8[0] !== 0x25 || u8[1] !== 0x50 || u8[2] !== 0x44 || u8[3] !== 0x46) return null;
        return Array.from(u8);
      } catch {
        return null;
      }
    }, url);
    if (!arr?.length) return null;
    const buf = Buffer.from(arr);
    return isPdfBuffer(buf) ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Read a manufacturer URL with a real browser — HTML DOM or PDF bytes.
 * Used when `fetchDocumentWithCap` hits Cloudflare/WAF so proof capture can
 * still SEE the page the way a human would.
 */
export async function readManufacturerUrlHeadless(input: {
  url: string;
  allowedDomains: ReadonlyArray<string>;
}): Promise<HeadlessReadResult> {
  const directPdf = isLikelyDirectSpecPdfUrl(input.url);
  if (!isHeadlessRescueEnabled() && !(directPdf && isHeadlessPreviewEnabled())) {
    return { kind: "failed", reason: "Headless read disabled." };
  }

  const host = hostnameFromUrl(input.url);
  if (!host || !isAllowedManufacturerHost(host, input.allowedDomains)) {
    return { kind: "failed", reason: "URL host is not on the allowed manufacturer domain list." };
  }

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return {
      kind: "failed",
      reason: "Playwright package not installed; install with `pnpm add playwright && npx playwright install chromium`.",
    };
  }

  let browser: Browser | null = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: HEADLESS_RESCUE_TIMEOUT_MS,
      args: CHROMIUM_LAUNCH_ARGS,
    });
    const ctx = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: 1366, height: 900 },
      locale: "en-US",
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(HEADLESS_PAGE_LOAD_TIMEOUT_MS);

    const origin = manufacturerSiteOrigin(input.url);
    await warmManufacturerSession(page, origin);

    if (isLikelyDirectSpecPdfUrl(input.url)) {
      try {
        const pdfResponse = await page.goto(input.url, {
          waitUntil: "domcontentloaded",
          timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
        });
        const navigatedPdf = await readPdfFromNavigationResponse(pdfResponse);
        if (navigatedPdf) {
          if (navigatedPdf.length > MAX_HEADLESS_PDF_BYTES) {
            return { kind: "failed", reason: "Spec PDF exceeds size limit." };
          }
          return { kind: "pdf", bytes: navigatedPdf, finalUrl: pdfResponse?.url() || input.url };
        }
      } catch {
        /* fall back to in-page fetch */
      }

      const warmedPdf = await readPdfBytesInBrowserPage(page, input.url);
      if (warmedPdf) {
        if (warmedPdf.length > MAX_HEADLESS_PDF_BYTES) {
          return { kind: "failed", reason: "Spec PDF exceeds size limit." };
        }
        return { kind: "pdf", bytes: warmedPdf, finalUrl: input.url };
      }
    }

    let response;
    try {
      response = await page.goto(input.url, {
        waitUntil: "domcontentloaded",
        timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
      });
    } catch {
      if (isLikelyDirectSpecPdfUrl(input.url)) {
        const pdfAfterNavFail = await readPdfBytesInBrowserPage(page, input.url);
        if (pdfAfterNavFail && pdfAfterNavFail.length <= MAX_HEADLESS_PDF_BYTES) {
          return { kind: "pdf", bytes: pdfAfterNavFail, finalUrl: input.url };
        }
      }
      return { kind: "failed", reason: "Could not open the manufacturer page (timeout or network error)." };
    }

    try {
      await page.waitForLoadState("networkidle", { timeout: 6_000 });
    } catch {
      /* some OEM sites never go idle */
    }

    await dismissCookieBanner(page);

    const finalUrl = page.url();
    const status = response?.status() ?? 200;

    if (isLikelyDirectSpecPdfUrl(input.url)) {
      const pdfBuf =
        (await readPdfFromNavigationResponse(response)) ??
        (await readPdfBytesInBrowserPage(page, input.url));
      if (pdfBuf) {
        if (pdfBuf.length > MAX_HEADLESS_PDF_BYTES) {
          return { kind: "failed", reason: "Spec PDF exceeds size limit." };
        }
        return { kind: "pdf", bytes: pdfBuf, finalUrl: response?.url() || finalUrl };
      }
    }

    const html = (await page.content()).slice(0, MAX_HEADLESS_HTML_CHARS);
    const block = detectBotBlockProvider({
      status,
      html,
      byteLen: html.length,
      url: finalUrl,
    });
    if (block) {
      return {
        kind: "failed",
        reason: `The manufacturer's site still showed a security check (${block}).`,
      };
    }

    if (status >= 400 && !/<(article|main|product|h1)/i.test(html)) {
      return { kind: "failed", reason: `The manufacturer's page returned an error (HTTP ${status}).` };
    }

    return { kind: "html", html, finalUrl };
  } catch (e) {
    return {
      kind: "failed",
      reason: `Browser read failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 240),
    };
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Download a spec PDF after loading the product page in the same browser session.
 * Required for Acuity / Peerless where direct PDF URLs fail unless the product
 * page cookies are present.
 */
export async function readSpecPdfViaProductPageHeadless(input: {
  productPageUrl: string;
  specSheetUrl: string;
  allowedDomains: ReadonlyArray<string>;
}): Promise<HeadlessReadResult> {
  if (!isHeadlessRescueEnabled()) {
    return { kind: "failed", reason: "Headless read disabled." };
  }

  for (const url of [input.productPageUrl, input.specSheetUrl]) {
    const host = hostnameFromUrl(url);
    if (!host || !isAllowedManufacturerHost(host, input.allowedDomains)) {
      return { kind: "failed", reason: "URL host is not on the allowed manufacturer domain list." };
    }
  }

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return {
      kind: "failed",
      reason: "Playwright package not installed; install with `pnpm add playwright && npx playwright install chromium`.",
    };
  }

  let browser: Browser | null = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: HEADLESS_RESCUE_TIMEOUT_MS,
      args: CHROMIUM_LAUNCH_ARGS,
    });
    const ctx = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: 1366, height: 900 },
      locale: "en-US",
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(HEADLESS_PAGE_LOAD_TIMEOUT_MS);

    await warmManufacturerSession(page, manufacturerSiteOrigin(input.productPageUrl));

    try {
      await page.goto(input.productPageUrl, {
        waitUntil: "domcontentloaded",
        timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
      });
    } catch {
      return { kind: "failed", reason: "Could not open the product page in the browser." };
    }

    try {
      await page.waitForLoadState("networkidle", { timeout: 8_000 });
    } catch {
      /* fine */
    }
    await dismissCookieBanner(page);

    const productHtml = await page.content();
    if (
      detectBotBlockProvider({
        status: 200,
        html: productHtml,
        byteLen: productHtml.length,
        url: page.url(),
      })
    ) {
      return { kind: "failed", reason: "The product page showed a security check instead of the fixture." };
    }

    await openSpecSheetsPanel(page);

    const pdfBuf = await readPdfBytesInBrowserPage(page, input.specSheetUrl);
    if (!pdfBuf) {
      const hrefs = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]")).map((a) => a.href)
      );
      for (const href of hrefs) {
        if (!isLikelyDirectSpecPdfUrl(href)) continue;
        const candidate = await readPdfBytesInBrowserPage(page, href);
        if (candidate && candidate.length <= MAX_HEADLESS_PDF_BYTES) {
          return { kind: "pdf", bytes: candidate, finalUrl: href };
        }
      }
      return {
        kind: "failed",
        reason: "Opened the product page but could not download the spec sheet PDF.",
      };
    }

    if (pdfBuf.length > MAX_HEADLESS_PDF_BYTES) {
      return { kind: "failed", reason: "Spec PDF exceeds size limit." };
    }

    return { kind: "pdf", bytes: pdfBuf, finalUrl: input.specSheetUrl };
  } catch (e) {
    return {
      kind: "failed",
      reason: `Browser read failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 240),
    };
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
  }
}

/** Viewport screenshot of a manufacturer product page for OEM evidence when no spec PDF exists. */
export async function captureManufacturerProductPageScreenshot(input: {
  url: string;
  viewportWidth?: number;
  viewportHeight?: number;
}): Promise<Buffer | null> {
  if (!isHeadlessPreviewEnabled()) return null;

  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return null;
  }

  let browser: Browser | null = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: HEADLESS_RESCUE_TIMEOUT_MS,
      args: CHROMIUM_LAUNCH_ARGS,
    });
    const viewportWidth = input.viewportWidth ?? 1366;
    const viewportHeight = input.viewportHeight ?? 900;
    const ctx = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: viewportWidth, height: viewportHeight },
      locale: "en-US",
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(HEADLESS_PAGE_LOAD_TIMEOUT_MS);

    const origin = manufacturerSiteOrigin(input.url);
    await warmManufacturerSession(page, origin);

    await page.goto(input.url, {
      waitUntil: "domcontentloaded",
      timeout: HEADLESS_PAGE_LOAD_TIMEOUT_MS,
    });

    try {
      await page.waitForLoadState("networkidle", { timeout: 6_000 });
    } catch {
      /* some OEM sites never go idle */
    }

    await dismissCookieBanner(page);
    await navigateOffListingPage(page);
    await openDownloadsSection(page);
    await page.waitForTimeout(800);

    const png = await page.screenshot({
      type: "png",
      fullPage: false,
    });
    return Buffer.from(png);
  } catch {
    return null;
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
  }
}

/** Exposed for tests — scoring function is pure. */
export const __testing__ = { scoreSpecText };
