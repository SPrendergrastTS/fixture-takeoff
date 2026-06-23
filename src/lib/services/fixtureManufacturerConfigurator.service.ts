/**
 * Configurator-aware spec sheet capture (Phase G).
 *
 * Some manufacturer product pages don't expose a "Data sheet" PDF in their
 * Downloads section — instead, they have a configurator (length, wattage,
 * CCT, finish, voltage…) and a "Print PDF Report" button that generates a
 * spec sheet for the CURRENTLY-SELECTED variant. Hitting that button without
 * first configuring the variant downloads the default-variant PDF, which is
 * almost always WRONG for the schedule row.
 *
 * Phase G:
 *   1. Renders the product page in headless Chromium (re-uses cookie dismiss
 *      from the headless service).
 *   2. Extracts every configurable attribute group from the DOM (selects +
 *      button groups + radio groups).
 *   3. Asks an LLM to map the fixture's schedule fields → option labels per
 *      group (handles vocabulary differences: "12W" ↔ "12 W" ↔ "12 Watt").
 *   4. Applies each selection via Playwright clicks; waits for the page to
 *      settle between clicks (variant routes the URL).
 *   5. Locates the spec-report button on the configured page and clicks it;
 *      captures the resulting PDF URL via download / response interception.
 *   6. Verifies + persists.
 */

import type { Browser, Page } from "playwright";
import { z } from "zod";

import { getOpenAiApiKey, isHeadlessRescueConfigured } from "@/lib/env";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import {
  bestSitemapMatch,
  buildBrandSitemap,
} from "@/lib/services/fixtureManufacturerBrandSitemap.service";
import type { BrandSitemap } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import { mergeFilledExtraFields } from "@/lib/services/fixtureScheduleManufacturerGaps";
import { slugify } from "@/lib/services/fixtureManufacturerUrlTemplate.service";
import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isConfiguredCatalogOnManufacturerDocument,
  isExactCatalogOnManufacturerDocument,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const MAPPING_MODEL = "gpt-4o";
const MAPPING_TIMEOUT_MS = 25_000;

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

export const CONFIGURATOR_TIMEOUT_MS = 35_000;
export const CONFIGURATOR_PAGE_LOAD_MS = 18_000;
export const MAX_GROUPS = 12;
export const MAX_OPTIONS_PER_GROUP = 30;
/** Real product configurators (Length / CCT / Finish…) usually expose ≥ 3 groups. */
export const MIN_MEANINGFUL_CONFIGURATOR_GROUPS = 3;

const NAV_GROUP_LABEL_REGEX =
  /^(contact us|menu|navigation|footer|header|public pricelist|all products|get part number|bug report)$/i;
const ACTION_OPTION_REGEX =
  /^(print product pdf|print pdf report|print pdf|get part number|download spec|bug report)/i;
const PART_NUMBER_GROUP_LABEL_REGEX = /^[A-Z]{2,4}[-\d]{6,}/i;
const CATEGORY_LISTING_PATH_REGEX =
  /\/(?:category|categories|collection|collections|range|ranges|exterior|interior|products)\/[^/]+\/?$/i;
const VARIANT_REPORT_PATH_REGEX = /\/variant\/report/i;

/* ===== Types ============================================================ */

export type ConfiguratorOption = {
  /** Visible label shown to the user (used for LLM mapping). */
  label: string;
  /** True if this option appears selected on initial page load. */
  selected: boolean;
};

export type ConfiguratorGroup = {
  /** Visible group label / heading (e.g. "Wattage", "Colour Temperature"). */
  label: string;
  /** Group widget kind — informs click strategy. */
  kind: "select" | "buttons";
  options: ConfiguratorOption[];
};

export type ConfiguratorMappingDecision = {
  groupLabel: string;
  optionLabel: string;
  rationale: string;
};

export type ConfiguratorRescueOutcome = {
  pdfUrl: string | null;
  reason: string;
  groupsDetected: number;
  selectionsApplied: number;
  capturedUrls: string[];
  /** Product page URL actually used after configurator self-heal. */
  productPageUrl?: string | null;
};

/* ===== DOM extraction =================================================== */

/**
 * Extract every configurable attribute group from the rendered page.
 *
 * Two-pass strategy:
 *   Pass 1: <select> elements (easy — each has a label + options array).
 *   Pass 2: HEADER-based group discovery. Find every visible heading-like
 *           element (h2..h6, strong, .label, .title, ALL-CAPS spans) on the
 *           page, then collect the option buttons that immediately follow
 *           each header in DOM order. Stops at the next header so adjacent
 *           groups don't get lumped together (this is the Stoane case where
 *           LENGTH / FINISH / MUSHROOM TYPE are sibling sections that share
 *           an outer wrapper).
 */
export async function extractConfiguratorGroups(
  page: Page
): Promise<ConfiguratorGroup[]> {
  // Polyfill esbuild's `__name` helper that tsx injects into transpiled
  // arrow / function metadata. Without this, page.evaluate throws
  // `ReferenceError: __name is not defined` because the browser context
  // doesn't have the helper that the Node bundler assumes is present.
  await page
    .evaluate('globalThis.__name = globalThis.__name || function (fn) { return fn; }')
    .catch(() => undefined);

  const raw = await page.evaluate(({ maxGroups, maxOpts }) => {
    type RawGroup = {
      label: string;
      kind: "select" | "buttons";
      options: { label: string; selected: boolean }[];
    };
    const out: RawGroup[] = [];
    const seenLabels = new Set<string>();

    // ---- Pass 1: <select> --------------------------------------------------
    for (const sel of Array.from(document.querySelectorAll<HTMLSelectElement>("select"))) {
      const label =
        sel.labels?.[0]?.innerText?.trim() ||
        sel.getAttribute("aria-label") ||
        sel.previousElementSibling?.textContent?.trim() ||
        sel.name ||
        "";
      if (!label) continue;
      const options = Array.from(sel.options)
        .map((o) => ({
          label: (o.text || "").trim().replace(/\s+/g, " "),
          selected: o.selected,
        }))
        .filter((o) => o.label && o.label.length <= 80)
        .slice(0, maxOpts);
      if (options.length < 2) continue;
      out.push({ label: label.slice(0, 80), kind: "select", options });
      seenLabels.add(label.toLowerCase());
      if (out.length >= maxGroups) return out;
    }

    // ---- Pass 2: header-then-options ---------------------------------------
    //
    // A "header" is any element whose VISIBLE direct text is short (<= 60 chars)
    // and looks like a section title. Common patterns:
    //   - <h2>/<h3>/<h4>/<h5>/<h6>
    //   - <strong>/<b> when it's the only visible text in its line
    //   - <span>/<div> with class containing "label" / "title" / "heading"
    //   - ALL-CAPS short strings (e.g. "LENGTH", "FINISH")
    //
    // NOTE: Use arrow expressions (not function declarations) — esbuild adds
    // __name() metadata calls to function declarations that aren't available
    // in the browser context.
    const looksLikeHeader = (el: HTMLElement): boolean => {
      if (!el.offsetParent && el.tagName !== "BODY") return false;
      const tag = el.tagName.toLowerCase();
      const text = (el.textContent || "").trim();
      if (!text || text.length > 60) return false;
      if (/^(H[2-6])$/i.test(el.tagName)) return true;
      if (tag === "strong" || tag === "b" || tag === "legend") return true;
      const cls = (el.className || "").toString().toLowerCase();
      if (/(label|title|heading|section\-name)/.test(cls)) return true;
      if (/^[A-Z][A-Z0-9 .#\-/]+:?$/.test(text) && text.split(/\s+/).length <= 5) return true;
      return false;
    };

    const isOptionLike = (el: HTMLElement): boolean => {
      const tag = el.tagName.toLowerCase();
      if (tag === "button" || tag === "a") return true;
      if (el.getAttribute("role") === "radio" || el.getAttribute("role") === "option") return true;
      const cls = (el.className || "").toString().toLowerCase();
      if (/(option|swatch|chip|variant|attr|tile|toggle)/.test(cls)) return true;
      return false;
    };

    // Walk every visible element on the page and collect (header, options[]).
    // Options associated with a header = subsequent clickable elements until
    // the next header.
    const all = Array.from(document.querySelectorAll<HTMLElement>("body *"));
    let i = 0;
    while (i < all.length && out.length < maxGroups) {
      const el = all[i]!;
      if (!looksLikeHeader(el)) {
        i++;
        continue;
      }
      const headerText = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
      if (!headerText) {
        i++;
        continue;
      }
      if (seenLabels.has(headerText.toLowerCase())) {
        i++;
        continue;
      }

      // Look ahead from `el` for the next ~30 visible siblings/cousins until
      // we hit another header or run out. Collect option-like clickables.
      const opts: { label: string; selected: boolean }[] = [];
      const optSeen = new Set<string>();
      let j = i + 1;
      const stopBy = Math.min(all.length, i + 80);
      while (j < stopBy) {
        const cand = all[j]!;
        if (looksLikeHeader(cand) && cand !== el) {
          break;
        }
        if (isOptionLike(cand)) {
          const text = (cand.innerText || cand.getAttribute("title") || cand.getAttribute("aria-label") || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 60);
          if (text && text.length >= 1) {
            // Skip noisy navigation labels.
            if (!/^(home|menu|next|previous|search|cart|login|register|contact us|menu|skip to)$/i.test(text)) {
              const key = text.toLowerCase();
              if (!optSeen.has(key)) {
                optSeen.add(key);
                const selected =
                  cand.getAttribute("aria-checked") === "true" ||
                  cand.getAttribute("aria-selected") === "true" ||
                  cand.classList.contains("selected") ||
                  cand.classList.contains("active") ||
                  cand.classList.contains("is-selected") ||
                  cand.classList.contains("is-active");
                opts.push({ label: text, selected });
                if (opts.length >= maxOpts) break;
              }
            }
          }
        }
        j++;
      }

      if (opts.length >= 2) {
        out.push({ label: headerText, kind: "buttons", options: opts });
        seenLabels.add(headerText.toLowerCase());
      }
      // Jump cursor past this group so we don't re-detect the same options.
      i = Math.max(j, i + 1);
    }

    return out;
  }, { maxGroups: MAX_GROUPS, maxOpts: MAX_OPTIONS_PER_GROUP });

  return raw;
}

/** Drop navigation chrome and action rows mis-detected as configurator groups. */
export function filterConfiguratorGroups(groups: ReadonlyArray<ConfiguratorGroup>): ConfiguratorGroup[] {
  return groups
    .map((g) => {
      const options = g.options.filter((o) => !ACTION_OPTION_REGEX.test(o.label.trim()));
      return { ...g, options };
    })
    .filter((g) => {
      const label = g.label.trim();
      if (!label) return false;
      if (NAV_GROUP_LABEL_REGEX.test(label)) return false;
      if (PART_NUMBER_GROUP_LABEL_REGEX.test(label)) return false;
      return g.options.length >= 2;
    });
}

async function waitForConfiguratorContent(page: Page): Promise<void> {
  const hints = [
    page.locator("select").first(),
    page.getByText(/^Length$/i).first(),
    page.getByText(/^Finish$/i).first(),
    page.getByText(/colour temperature|cct|wattage/i).first(),
  ];
  for (const loc of hints) {
    try {
      if ((await loc.count()) > 0) {
        await loc.waitFor({ state: "visible", timeout: 8_000 });
        return;
      }
    } catch {
      /* try next hint */
    }
  }
  await page.waitForTimeout(1_200);
}

function productNameInUrl(url: string, productName: string): boolean {
  const slug = slugify(productName);
  if (!slug || slug.length < 3) return false;
  try {
    return new URL(url).pathname.toLowerCase().includes(slug);
  } catch {
    return false;
  }
}

function isLikelyCategoryListingUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (VARIANT_REPORT_PATH_REGEX.test(path)) return true;
    if (CATEGORY_LISTING_PATH_REGEX.test(path)) return true;
    if (path.endsWith("/technical") || path.endsWith("/products")) return true;
    return false;
  } catch {
    return false;
  }
}

function isLikelyProductConfiguratorUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname.toLowerCase();
    return (
      /\/(?:shop|product|configure|configurator)\//.test(path) ||
      /\/shop\/[^/]+-\d+/.test(path)
    );
  } catch {
    return false;
  }
}

/** Validate an OEM search / sitemap candidate before navigating with Playwright. */
export function validateOemProductPageCandidate(
  url: string,
  line: Pick<FixtureScheduleLineDraft, "productName" | "model">,
  allowedDomains: ReadonlyArray<string>
): boolean {
  const safe = safeHttpsUrl(url);
  if (!safe) return false;
  const host = hostnameFromUrl(safe);
  if (!host) return false;
  if (allowedDomains.length > 0 && !isAllowedManufacturerHost(host, allowedDomains)) return false;
  if (isLikelyCategoryListingUrl(safe)) return false;

  const productName = scheduleProductName(line);
  const model = scheduleModelNumber(line);
  if (productName && productNameInUrl(safe, productName)) return true;
  if (model && isExactCatalogOnManufacturerDocument(model, safe)) return true;
  if (isLikelyProductConfiguratorUrl(safe)) return true;
  return false;
}

async function loadConfiguratorPage(page: Page, url: string): Promise<void> {
  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: CONFIGURATOR_PAGE_LOAD_MS,
  });
  try {
    await page.waitForLoadState("networkidle", { timeout: 6_000 });
  } catch {
    /* fine */
  }
  await dismissCookieBanner(page);
  await waitForConfiguratorContent(page);
}

async function detectConfiguratorGroupsOnPage(page: Page): Promise<ConfiguratorGroup[]> {
  return filterConfiguratorGroups(await extractConfiguratorGroups(page));
}

async function resolveAlternativeProductPageUrls(input: {
  line: FixtureScheduleLineDraft;
  officialDomain: string;
  allowedDomains: ReadonlyArray<string>;
  excludeUrls: ReadonlyArray<string>;
}): Promise<string[]> {
  const exclude = new Set(input.excludeUrls.map((u) => u.trim()).filter(Boolean));
  const out: string[] = [];
  const seen = new Set<string>();

  const push = (url: string | null | undefined): void => {
    const safe = safeHttpsUrl(url ?? "");
    if (!safe || exclude.has(safe) || seen.has(safe)) return;
    if (!validateOemProductPageCandidate(safe, input.line, input.allowedDomains)) return;
    seen.add(safe);
    out.push(safe);
  };

  const productName = scheduleProductName(input.line);
  if (productName) {
    const slug = slugify(productName);
    if (slug.length >= 3) {
      push(`https://${input.officialDomain}/shop/${slug}`);
      push(`https://www.${input.officialDomain}/shop/${slug}`);
    }
  }

  try {
    const sitemap: BrandSitemap = await buildBrandSitemap(
      input.officialDomain,
      input.allowedDomains
    );
    const tokens = new Set(
      [productName, scheduleModelNumber(input.line)]
        .filter(Boolean)
        .flatMap((v) => slugify(v!).split("-"))
        .filter((t) => t.length >= 3)
    );
    const scored = sitemap.entries
      .filter((e) => !isLikelyCategoryListingUrl(e.url))
      .map((entry) => {
        const path = entry.url.toLowerCase();
        let score = 0;
        for (const t of tokens) {
          if (path.includes(t)) score += 2;
        }
        if (isLikelyProductConfiguratorUrl(entry.url)) score += 3;
        if (/\/shop\/[^/]+-\d+/.test(path)) score += 4;
        return { entry, score };
      })
      .filter((x) => x.score >= 4)
      .sort((a, b) => b.score - a.score);
    for (const { entry } of scored.slice(0, 6)) {
      push(entry.url);
    }
    const sitemapMatch = bestSitemapMatch(sitemap, {
      productName: scheduleProductName(input.line),
      model: scheduleModelNumber(input.line),
    });
    if (sitemapMatch && !isLikelyCategoryListingUrl(sitemapMatch.entry.url)) {
      push(sitemapMatch.entry.url);
    }
  } catch {
    /* sitemap is best-effort */
  }

  const llmUrl = await searchOemForCorrectProductUrl({
    line: input.line,
    officialDomain: input.officialDomain,
    allowedDomains: input.allowedDomains,
  });
  push(llmUrl);

  return out.slice(0, 8);
}

/* ===== LLM mapping ====================================================== */

const mappingSchema = z.object({
  decisions: z.array(
    z.object({
      groupLabel: z.string().max(80),
      optionLabel: z.string().max(80),
      rationale: z.string().max(200).nullable(),
    })
  ).max(MAX_GROUPS),
  unmapped: z.array(z.string().max(80)).max(MAX_GROUPS).nullable(),
});

function mappingJsonSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["decisions", "unmapped"],
    properties: {
      decisions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["groupLabel", "optionLabel", "rationale"],
          properties: {
            groupLabel: { type: "string" },
            optionLabel: { type: "string" },
            rationale: { type: ["string", "null"] },
          },
        },
      },
      unmapped: { type: ["array", "null"], items: { type: "string" } },
    },
  };
}

function extractResponseText(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.output_text === "string" && obj.output_text.trim()) return obj.output_text;
  const output = Array.isArray(obj.output) ? obj.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? ((item as Record<string, unknown>).content as unknown[])
      : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const text = (block as Record<string, unknown>).text;
      if (typeof text === "string" && text.trim()) return text;
    }
  }
  return null;
}

/** Build the user prompt that lists schedule fields + configurator groups. */
export function buildMappingPrompt(input: {
  line: FixtureScheduleLineDraft;
  groups: ConfiguratorGroup[];
}): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "You are a procurement assistant configuring a manufacturer's product page to match a lighting schedule row.",
    "Given the schedule's specified attributes and the configurator's available option groups, pick the BEST option in each group that matches the schedule.",
    "",
    "Rules:",
    "- For each group, output exactly one decision with the option's visible label.",
    "- Match by VALUE not exact string: '12W' matches '12 W' / '12 Watt' / '12 watts'.",
    "- Color temperature: '3000K' ↔ '3000 K' ↔ '3000 Kelvin' ↔ 'Warm white (3000K)'.",
    "- Finish: 'Black' ↔ 'Matt black' ↔ 'RAL 9005' (only if confident).",
    "- If the schedule does NOT specify a value for a group, skip that group (add it to `unmapped`).",
    "- If the schedule's value doesn't reasonably match ANY option, also skip it (add to `unmapped`).",
    "- NEVER invent an option label that isn't in the list.",
  ].join("\n");

  const scheduleFields: Array<{ k: string; v: string }> = [];
  const push = (k: string, v: string | null | undefined): void => {
    const t = v?.trim();
    if (t) scheduleFields.push({ k, v: t });
  };
  push("manufacturer", input.line.manufacturer);
  push("productName", input.line.productName);
  push("model", input.line.model);
  push("wattage", input.line.wattage);
  push("voltage", input.line.voltage);
  push("colorTemp", input.line.colorTemp);
  push("lampType", input.line.lampType);
  push("mounting", input.line.mounting);
  push("dimming", input.line.dimming);
  push("driver", input.line.driver);
  push("lumens", input.line.lumens);
  const extraFields = mergeFilledExtraFields(undefined, input.line.extraFields);
  if (Object.keys(extraFields).length > 0) {
    for (const [k, v] of Object.entries(extraFields)) push(k, v);
  }

  const scheduleBlock = scheduleFields.map((f) => `  ${f.k} = "${f.v}"`).join("\n") || "  (no spec fields populated)";

  const groupsBlock = input.groups
    .map((g, i) => {
      const opts = g.options.map((o) => `${o.selected ? "*" : "-"} "${o.label}"`).join("\n     ");
      return `[${i + 1}] "${g.label}" (${g.kind}):\n     ${opts}`;
    })
    .join("\n");

  const userPrompt = [
    "Fixture schedule values:",
    scheduleBlock,
    "",
    "Configurator option groups (* = currently selected):",
    groupsBlock,
    "",
    "Return JSON: for each group with a confident match, one decision; otherwise add the group label to `unmapped`.",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

export async function mapScheduleToConfigurator(input: {
  line: FixtureScheduleLineDraft;
  groups: ConfiguratorGroup[];
}): Promise<{ decisions: ConfiguratorMappingDecision[]; unmapped: string[] } | null> {
  if (input.groups.length === 0) return { decisions: [], unmapped: [] };

  const apiKey = await getOpenAiApiKey();

  const { systemPrompt, userPrompt } = buildMappingPrompt(input);

  const body = {
    model: MAPPING_MODEL,
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "configurator_mapping",
        strict: true,
        schema: mappingJsonSchema(),
      },
    },
  };

  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MAPPING_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `OpenAI configurator mapping request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI configurator mapping failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    throw new Error(
      `OpenAI configurator mapping returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const text = extractResponseText(data);
  if (!text) throw new Error("OpenAI configurator mapping returned no output text.");
  try {
    const parsed = mappingSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
    }
    return {
      decisions: parsed.data.decisions.map((d) => ({
        groupLabel: d.groupLabel,
        optionLabel: d.optionLabel,
        rationale: d.rationale ?? "",
      })),
      unmapped: parsed.data.unmapped ?? [],
    };
  } catch (error) {
    throw new Error(
      `OpenAI configurator mapping output could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/* ===== Selection application + spec capture ============================ */

/**
 * Apply LLM-mapped selections via Playwright clicks. Returns count actually
 * applied.
 *
 * Strategy per decision (most-specific first; fall through on failure):
 *   1. <select> dropdown near the group label
 *   2. role=radio or aria-selected button matching optionLabel
 *   3. Any clickable element (button/a/[role=option]/li/.swatch) whose visible
 *      text matches optionLabel
 *
 * To avoid clicking unrelated buttons (e.g. nav items that happen to contain
 * "Spike"), each candidate is required to live within the section that
 * contains the group label.
 */
export async function applyConfiguratorSelections(input: {
  page: Page;
  decisions: ConfiguratorMappingDecision[];
}): Promise<number> {
  const { page, decisions } = input;
  let applied = 0;

  for (const d of decisions) {
    if (!d.optionLabel.trim()) continue;
    let didClick = false;

    // (1) <select> by label proximity
    try {
      const select = page
        .locator(`select:near(:text("${d.groupLabel}"), 200)`)
        .first();
      if ((await select.count()) > 0 && (await select.isVisible().catch(() => false))) {
        try {
          await select.selectOption({ label: d.optionLabel });
          didClick = true;
        } catch {
          /* try next strategy */
        }
      }
    } catch {
      /* try next strategy */
    }

    // (2) + (3) — find the section containing the group label, then click
    // the option-shaped element inside it whose text matches.
    if (!didClick) {
      try {
        const groupLabel = page.locator(`text=${JSON.stringify(d.groupLabel)}`).first();
        if ((await groupLabel.count()) > 0) {
          // Section = nearest ancestor with at least 2 buttons/anchors (so it
          // contains the option group, not just the label text).
          const section = groupLabel
            .locator(
              "xpath=ancestor::*[count(.//button)+count(.//a)+count(.//*[@role='radio'])+count(.//*[@role='option'])>=2][1]"
            )
            .first();
          const optEsc = JSON.stringify(d.optionLabel);
          const optionLoc = section
            .locator(
              `button:has-text(${optEsc}), a:has-text(${optEsc}), [role="radio"]:has-text(${optEsc}), [role="option"]:has-text(${optEsc}), li:has-text(${optEsc}), label:has-text(${optEsc})`
            )
            .first();
          if (
            (await optionLoc.count()) > 0 &&
            (await optionLoc.isVisible({ timeout: 600 }).catch(() => false))
          ) {
            await optionLoc.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
            await optionLoc.click({ force: true, timeout: 2500 });
            didClick = true;
          }
        }
      } catch {
        /* try next strategy */
      }
    }

    // (4) Page-wide fallback for exact-text option buttons (e.g. unique
    // labels like "755mm" that only appear in one place on the page).
    if (!didClick) {
      try {
        const optEsc = JSON.stringify(d.optionLabel);
        const exactRe = `/^\\s*${d.optionLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$/i`;
        const candidates = page.locator(
          `button:text=${exactRe}, a:text=${exactRe}, [role="radio"]:has-text(${optEsc}), [role="option"]:has-text(${optEsc})`
        );
        const n = await candidates.count();
        if (n === 1) {
          await candidates.first().scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
          await candidates.first().click({ force: true, timeout: 2500 });
          didClick = true;
        } else if (n > 1) {
          // Multiple matches — only click if the first is visible and the
          // exact text equals optionLabel (avoids "Spike" matching nav).
          const first = candidates.first();
          if (await first.isVisible({ timeout: 500 }).catch(() => false)) {
            const txt = (await first.innerText().catch(() => "")).trim();
            if (txt.toLowerCase() === d.optionLabel.toLowerCase()) {
              await first.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
              await first.click({ force: true, timeout: 2500 });
              didClick = true;
            }
          }
        }
      } catch {
        /* give up on this decision */
      }
    }

    if (didClick) {
      applied++;
      await page.waitForTimeout(700);
    }
  }

  // Let the page settle after all selections (URL hash often changes).
  await page.waitForTimeout(1500);
  try {
    await page.waitForLoadState("networkidle", { timeout: 4000 });
  } catch {
    /* fine */
  }
  return applied;
}

/* ===== URL validation + OEM re-search =================================== */

/**
 * Verify that a candidate productPageUrl actually corresponds to the schedule
 * model — fetches the page and checks for the model number in URL path or
 * rendered HTML. Returns true on confident match.
 */
export async function verifyUrlMentionsModel(
  url: string,
  line: Pick<FixtureScheduleLineDraft, "manufacturer" | "model" | "catalogNumber" | "productName">
): Promise<boolean> {
  const model = scheduleModelNumber(line);
  const productName = scheduleProductName(line);
  if (productName && productNameInUrl(url, productName)) return true;
  if (!model) return Boolean(productName && productNameInUrl(url, productName));
  if (isExactCatalogOnManufacturerDocument(model, url)) return true;
  try {
    const fetched = await fetchDocumentWithCap(url);
    if (fetched.kind !== "html") return false;
    if (productName && isExactCatalogOnManufacturerDocument(productName, fetched.html)) return true;
    if (isConfiguredCatalogOnManufacturerDocument(model, [url], fetched.html)) return true;
    return isExactCatalogOnManufacturerDocument(model, url, fetched.html);
  } catch {
    return false;
  }
}

const oemSearchSchema = z.object({
  url: z.string().url().nullable(),
  rationale: z.string().max(300).nullable(),
});

function oemSearchJsonSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["url", "rationale"],
    properties: {
      url: { type: ["string", "null"] },
      rationale: { type: ["string", "null"] },
    },
  };
}

/**
 * Ask GPT-4o to find the CORRECT product page URL for this fixture on the
 * brand's official domain. Uses web_search_preview. Required when an earlier
 * phase saved a wrong / hallucinated URL.
 */
export async function searchOemForCorrectProductUrl(input: {
  line: FixtureScheduleLineDraft;
  officialDomain: string;
  allowedDomains: ReadonlyArray<string>;
}): Promise<string | null> {
  const apiKey = await getOpenAiApiKey();
  const manufacturer = input.line.manufacturer?.trim();
  if (!manufacturer) return null;

  const model = scheduleModelNumber(input.line) ?? "";
  const productName = scheduleProductName(input.line) ?? "";
  if (!model && !productName) return null;

  const systemPrompt = [
    "You are a procurement search assistant. Find the official product page URL for a specific lighting fixture on the manufacturer's website.",
    "Use web_search. Run AT LEAST 2 site-restricted queries.",
    "ONLY return a URL that:",
    "  1. Came from a real web_search result (no invention).",
    "  2. Is on the official brand domain (or an allowed subdomain).",
    "  3. The search snippet or page title CONTAINS the model number or product name.",
    "If no result confidently matches, return url=null and explain why in rationale.",
  ].join("\n");

  const userPrompt = [
    `Manufacturer: ${manufacturer}`,
    productName ? `Product name: ${productName}` : "",
    model ? `Schedule model #: ${model}` : "",
    `Official domain: ${input.officialDomain}`,
    "",
    "Suggested queries to run:",
    `  • site:${input.officialDomain} "${model}"`,
    `  • site:${input.officialDomain} "${productName}" ${model}`,
    `  • ${manufacturer} ${productName || model} product page`,
    "",
    "Return the BEST product page URL (or null).",
  ]
    .filter(Boolean)
    .join("\n");

  const body = {
    model: MAPPING_MODEL,
    tools: [{ type: "web_search_preview" }],
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "oem_product_url",
        strict: true,
        schema: oemSearchJsonSchema(),
      },
    },
  };
  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MAPPING_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `OpenAI OEM product URL search request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI OEM product URL search failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    throw new Error(
      `OpenAI OEM product URL search returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const text = extractResponseText(data);
  if (!text) throw new Error("OpenAI OEM product URL search returned no output text.");
  try {
    const parsed = oemSearchSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
    }
    const url = safeHttpsUrl(parsed.data.url);
    if (!url) return null;
    const host = hostnameFromUrl(url);
    if (!host) return null;
    if (input.allowedDomains.length > 0 && !isAllowedManufacturerHost(host, input.allowedDomains)) {
      return null;
    }
    if (!validateOemProductPageCandidate(url, input.line, input.allowedDomains)) {
      return null;
    }
    return url;
  } catch (error) {
    throw new Error(
      `OpenAI OEM product URL search output could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/* ===== Public entry point — Phase G ===================================== */

export async function configureAndCaptureSpec(input: {
  url: string;
  line: FixtureScheduleLineDraft;
  allowedDomains: ReadonlyArray<string>;
  officialDomain?: string | null;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<ConfiguratorRescueOutcome> {
  if (!isHeadlessRescueConfigured()) {
    return {
      pdfUrl: null,
      reason: "HEADLESS_RESCUE_ENABLED env var is not set.",
      groupsDetected: 0,
      selectionsApplied: 0,
      capturedUrls: [],
    };
  }
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return {
      pdfUrl: null,
      reason: "Playwright not installed; run `pnpm add playwright && npx playwright install chromium`.",
      groupsDetected: 0,
      selectionsApplied: 0,
      capturedUrls: [],
    };
  }

  const officialDomain =
    input.officialDomain ?? input.allowedDomains[0] ?? null;

  let browser: Browser | null = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      timeout: CONFIGURATOR_TIMEOUT_MS,
    });
    const ctx = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: 1366, height: 900 },
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(CONFIGURATOR_PAGE_LOAD_MS);

    let workingUrl = input.url;
    await loadConfiguratorPage(page, workingUrl);
    let groups = await detectConfiguratorGroupsOnPage(page);

    // Only self-heal when the current page doesn't expose a real configurator.
    // Never replace a working /shop/mushroom-16931 URL just because the
    // schedule's placeholder model isn't literally on the page.
    if (
      groups.length < MIN_MEANINGFUL_CONFIGURATOR_GROUPS &&
      officialDomain
    ) {
      const alternatives = await resolveAlternativeProductPageUrls({
        line: input.line,
        officialDomain,
        allowedDomains: input.allowedDomains,
        excludeUrls: [workingUrl],
      });
      for (const candidate of alternatives) {
        if (await input.shouldAbort?.()) break;
        await loadConfiguratorPage(page, candidate);
        const candidateGroups = await detectConfiguratorGroupsOnPage(page);
        if (candidateGroups.length > groups.length) {
          workingUrl = candidate;
          groups = candidateGroups;
        }
        if (groups.length >= MIN_MEANINGFUL_CONFIGURATOR_GROUPS) break;
      }
    }

    if (await input.shouldAbort?.()) {
      return {
        pdfUrl: null,
        reason: "Aborted after page load.",
        groupsDetected: groups.length,
        selectionsApplied: 0,
        capturedUrls: [],
      };
    }

    if (groups.length === 0) {
      return {
        pdfUrl: null,
        reason: "No configurator detected on page.",
        groupsDetected: 0,
        selectionsApplied: 0,
        capturedUrls: [],
      };
    }

    const mapping = await mapScheduleToConfigurator({ line: input.line, groups });
    if (!mapping) {
      return {
        pdfUrl: null,
        reason: "LLM mapping unavailable / failed.",
        groupsDetected: groups.length,
        selectionsApplied: 0,
        capturedUrls: [],
      };
    }
    const applied = await applyConfiguratorSelections({ page, decisions: mapping.decisions });

    // Now hunt for the spec-report download link/button. Stoane uses
    // "Print Product PDF Report", others use "Spec Sheet" / "Cut Sheet" / etc.
    const capturedUrls = new Set<string>();
    let capturedPdf: string | null = null;
    ctx.on("response", (resp) => {
      try {
        const ct = (resp.headers()["content-type"] || "").toLowerCase();
        if (ct.includes("application/pdf")) {
          const u = resp.url();
          const host = hostnameFromUrl(u);
          if (host && (input.allowedDomains.length === 0 || isAllowedManufacturerHost(host, input.allowedDomains))) {
            capturedUrls.add(u);
            if (!capturedPdf) capturedPdf = u;
          }
        }
      } catch {
        /* best-effort */
      }
    });

    // ---- Spec-report button: TWO-PASS detection -------------------------
    //
    // Pass 1: Look for ANCHOR elements with a href pointing at a likely
    //   spec/report URL pattern (e.g. /variant/report/<id>, /datasheet/,
    //   /spec-sheet/, ending in .pdf). This handles sites like Stoane where
    //   the spec report is a direct <a href> and clicking is unnecessary.
    //
    // Pass 2: For button-driven sites, fuzzy-match spec-shaped TEXT on any
    //   anchor/button via :has-text (substring) and race click → download /
    //   popup / response events.
    const SPEC_HREF_PATTERN = /\/(?:variant|report|datasheet|spec[-_]?sheet|cut[-_]?sheet|data[-_]?sheet|submittal|attachment\/(?:datasheet|spec|cut))/i;
    const SPEC_BUTTON_TEXTS = [
      "Print Product PDF Report",
      "Print PDF Report",
      "Print PDF",
      "Generate Spec Sheet",
      "Generate PDF",
      "Download Spec Sheet",
      "PDF Report",
      "Data sheet",
      "Datasheet",
      "Spec sheet",
      "Cut sheet",
    ];

    // Pass 1: anchor href match
    try {
      const anchorHrefs = await page.evaluate((patSource) => {
        const re = new RegExp(patSource, "i");
        const out: string[] = [];
        for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
          const href = a.href;
          if (!href) continue;
          if (re.test(href) || /\.pdf(?:\?|#|$)/i.test(href)) {
            out.push(href);
          }
        }
        return out.slice(0, 8);
      }, SPEC_HREF_PATTERN.source);
      for (const href of anchorHrefs) {
        const host = hostnameFromUrl(href);
        if (!host) continue;
        if (input.allowedDomains.length > 0 && !isAllowedManufacturerHost(host, input.allowedDomains)) continue;
        capturedUrls.add(href);
        if (!capturedPdf) capturedPdf = href;
      }
    } catch {
      /* fall through to button click */
    }

    // Pass 2: click-driven detection (only if anchor pass didn't already win)
    for (const t of SPEC_BUTTON_TEXTS) {
      if (capturedPdf) break;
      try {
        // Fuzzy substring match via :has-text.
        const loc = page.locator(`a:has-text("${t}"), button:has-text("${t}")`).first();
        if ((await loc.count()) === 0) continue;
        if (!(await loc.isVisible({ timeout: 400 }).catch(() => false))) continue;

        // Capture any direct href on the matched anchor.
        const directHref = await loc.getAttribute("href").catch(() => null);
        if (directHref && !/^javascript:/i.test(directHref)) {
          try {
            const abs = new URL(directHref, page.url()).href;
            const host = hostnameFromUrl(abs);
            if (host && (input.allowedDomains.length === 0 || isAllowedManufacturerHost(host, input.allowedDomains))) {
              capturedUrls.add(abs);
              if (!capturedPdf) capturedPdf = abs;
              continue;
            }
          } catch {
            /* fall through to click */
          }
        }

        const downloadPromise = page.waitForEvent("download", { timeout: 5000 }).catch(() => null);
        const popupPromise = ctx.waitForEvent("page", { timeout: 5000 }).catch(() => null);
        try {
          await loc.click({ timeout: 2500, force: true });
        } catch {
          continue;
        }
        const [dl, popup] = await Promise.all([downloadPromise, popupPromise]);
        if (dl) {
          const u = dl.url();
          const host = hostnameFromUrl(u);
          if (host && (input.allowedDomains.length === 0 || isAllowedManufacturerHost(host, input.allowedDomains))) {
            capturedUrls.add(u);
            if (!capturedPdf) capturedPdf = u;
          }
          try {
            await dl.cancel();
          } catch {
            /* ignore */
          }
        }
        if (popup) {
          const u = popup.url();
          const host = hostnameFromUrl(u);
          if (host && (input.allowedDomains.length === 0 || isAllowedManufacturerHost(host, input.allowedDomains))) {
            capturedUrls.add(u);
            if (!capturedPdf) capturedPdf = u;
          }
          try {
            await popup.close();
          } catch {
            /* ignore */
          }
        }
        await page.waitForTimeout(500);
      } catch {
        /* try next button text */
      }
    }

    const finalUrl = capturedPdf ?? null;
    return {
      pdfUrl: finalUrl,
      productPageUrl: page.url(),
      reason: finalUrl
        ? `Configured ${applied}/${mapping.decisions.length} group(s); captured spec via ${
            SPEC_BUTTON_TEXTS.find((t) => finalUrl.toLowerCase().includes(t.toLowerCase().replace(/\s+/g, "-"))) ?? "spec button"
          }.`
        : applied === 0
          ? "Configured nothing (schedule fields didn't match any configurator group). No spec button found."
          : `Configured ${applied} group(s) but no spec PDF link was triggered.`,
      groupsDetected: groups.length,
      selectionsApplied: applied,
      capturedUrls: [...capturedUrls],
    };
  } catch (e) {
    rethrowIfKeyVaultSecretError(e);
    throw e;
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
  }
}

/* ===== Shared cookie dismiss (duplicate of headless service helper) ==== */

async function dismissCookieBanner(page: Page): Promise<void> {
  const vendorSelectors = [
    "#CybotCookiebotDialogBodyButtonAccept",
    "#CybotCookiebotDialogBodyLevelButtonAccept",
    "#onetrust-accept-btn-handler",
    "#truste-consent-button",
    'button[id*="acceptCookie"]',
  ];
  const textSelectors = [
    'button:has-text("Allow all cookies")',
    'button:has-text("Allow all")',
    'button:has-text("Accept all cookies")',
    'button:has-text("Accept all")',
    'button:has-text("I agree")',
    'button:has-text("Accept")',
    'button:has-text("OK")',
  ];
  await page.waitForTimeout(700);
  for (const sel of [...vendorSelectors, ...textSelectors]) {
    try {
      const btn = page.locator(sel).first();
      if ((await btn.count()) === 0) continue;
      if (!(await btn.isVisible({ timeout: 600 }))) continue;
      await btn.click({ timeout: 2000, force: true });
      await page.waitForTimeout(700);
      return;
    } catch {
      /* next */
    }
  }
}
