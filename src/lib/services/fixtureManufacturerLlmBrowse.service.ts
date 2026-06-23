/**
 * LLM-browse fallback — used when the manufacturer's product page is behind
 * Cloudflare / Datadome / similar WAF that blocks our automated fetch but lets
 * OpenAI's web crawler through. The model is asked to visit the URL and list
 * every downloadable document it sees (Data sheet, Cut sheet, Installation
 * instructions, Photometric data, etc.).
 *
 * We then verify each returned URL via fetchDocumentWithCap (PDFs often live
 * on a separate CDN host that is NOT WAF-protected, so this works even when
 * the product page itself was blocked).
 *
 * Hard-bounded, JSON-schema-strict, and fails fast when Key Vault OpenAI credentials are unavailable.
 */

import { z } from "zod";

import { getOpenAiApiKey } from "@/lib/env";
import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const BROWSE_MODEL = "gpt-4o";
const BROWSE_TIMEOUT_MS = 60_000;
const MAX_DOWNLOADS = 8;

export type DownloadKind =
  | "spec"
  | "cut_sheet"
  | "datasheet"
  | "installation"
  | "photometric"
  | "drawing"
  | "image"
  | "other";

export type BrowsedDownload = {
  url: string;
  kind: DownloadKind;
  label: string;
};

const browseSchema = z.object({
  pageAvailable: z.boolean(),
  productOnPage: z.boolean().nullable().optional(),
  downloads: z
    .array(
      z.object({
        url: z.string().url(),
        kind: z.enum([
          "spec",
          "cut_sheet",
          "datasheet",
          "installation",
          "photometric",
          "drawing",
          "image",
          "other",
        ]),
        label: z.string().max(200),
      })
    )
    .max(MAX_DOWNLOADS),
  rationale: z.string().max(800).nullable().optional(),
});

type BrowseOutput = z.infer<typeof browseSchema>;

function browseJsonSchema(): Record<string, unknown> {
  // NOTE: OpenAI's strict json_schema mode requires EVERY property in
  // `properties` to also be in `required`. Optional properties are not
  // supported — use nullable types instead.
  return {
    type: "object",
    additionalProperties: false,
    required: ["pageAvailable", "productOnPage", "downloads", "rationale"],
    properties: {
      pageAvailable: { type: "boolean" },
      productOnPage: { type: ["boolean", "null"] },
      downloads: {
        type: "array",
        maxItems: MAX_DOWNLOADS,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["url", "kind", "label"],
          properties: {
            url: { type: "string" },
            kind: {
              type: "string",
              enum: [
                "spec",
                "cut_sheet",
                "datasheet",
                "installation",
                "photometric",
                "drawing",
                "image",
                "other",
              ],
            },
            label: { type: "string" },
          },
        },
      },
      rationale: { type: ["string", "null"] },
    },
  };
}

function extractResponseText(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return obj.output_text;
  }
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

/**
 * Extract every URL annotation / citation that the model returned alongside
 * its text. These are URLs OpenAI's web_search tool actually surfaced in
 * results — much more trustworthy than URLs the model invented in its
 * structured output.
 */
/** Normalize URLs scraped from OpenAI text / citations (strip markdown artifacts). */
export function sanitizeExtractedCitationUrl(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;

  const parenUrl = /\((https?:\/\/[^)\s]+)\)/i.exec(candidate)?.[1];
  if (parenUrl) candidate = parenUrl;
  else if (candidate.includes("](")) {
    candidate = candidate.split("](")[0] ?? candidate;
  }

  candidate = candidate.replace(/[)\].,;!?]+$/g, "");
  return safeHttpsUrl(candidate);
}

export function extractCitationUrls(data: unknown): string[] {
  if (!data || typeof data !== "object") return [];
  const out = new Set<string>();
  const obj = data as Record<string, unknown>;
  const output = Array.isArray(obj.output) ? obj.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? ((item as Record<string, unknown>).content as unknown[])
      : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const annotations = (block as Record<string, unknown>).annotations;
      if (!Array.isArray(annotations)) continue;
      for (const ann of annotations) {
        if (!ann || typeof ann !== "object") continue;
        const url = (ann as Record<string, unknown>).url;
        if (typeof url === "string") {
          const safe = sanitizeExtractedCitationUrl(url);
          if (safe) out.add(safe);
        }
      }
    }
  }
  // Also scan plain text for raw URLs in case some weren't annotated.
  const text = extractResponseText(data) ?? "";
  const urlRe = /https?:\/\/[^\s)"'<>\\]+/g;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(text)) !== null) {
    const safe = sanitizeExtractedCitationUrl(m[0]);
    if (safe) out.add(safe);
  }
  return [...out];
}

/**
 * Search the web for a manufacturer's spec sheet PDF using site-restricted
 * queries that exploit Google/Bing's pre-crawled index of bot-protected sites.
 *
 * Key insight: even when Cloudflare blocks our automated fetch, search engines
 * have already indexed the product page (often with the Downloads section
 * pre-rendered for crawlers). OpenAI's `web_search_preview` tool issues real
 * web searches and returns snippets + URLs from results — so a query like
 * `site:linealight.com "CA120DD1WDI" datasheet pdf` typically surfaces the
 * direct PDF URL on the brand's CDN.
 *
 * We deliberately do NOT ask the model to "visit" the URL — that's not what
 * web_search_preview does. We ask it to run targeted searches and return
 * URLs found in the results.
 */
export async function browseProductPageForDownloads(input: {
  url: string;
  manufacturer: string;
  model: string | null;
  productName: string | null;
  /** Brand's allowed domains (e.g. ["linealight.com"]); used in site: queries. */
  allowedDomains?: ReadonlyArray<string>;
}): Promise<BrowseOutput | null> {
  const apiKey = await getOpenAiApiKey();
  const safe = safeHttpsUrl(input.url);
  if (!safe) return null;

  const officialDomain = input.allowedDomains?.[0] ?? null;

  const systemPrompt = [
    "You are a procurement search assistant for lighting fixture schedules.",
    "Your job: find the OFFICIAL spec sheet / data sheet / cut sheet PDF for a specific fixture on the manufacturer's website.",
    "",
    "How to work:",
    "1. Use the web_search tool. The manufacturer's site is often bot-protected, so you CANNOT directly visit URLs — instead, run targeted SEARCH queries that exploit search engines' pre-crawled index.",
    "2. Run AT LEAST 3 different search queries. Try variations: with site: restriction, without, with filetype:pdf, with just the model number, with the product name, etc.",
    "3. ONLY return URLs that ACTUALLY APPEARED in your search result snippets. Do NOT guess URL paths from your training-data knowledge of how manufacturer sites usually organize files. If a URL is not in your search results, it is HALLUCINATION and must not be returned.",
    "4. Set pageAvailable=false and downloads=[] if your searches did not return any plausible PDF URLs. An empty answer is correct and useful — a hallucinated answer is harmful.",
    "5. Spec sheet PDFs typically have URLs ending in `.pdf` or paths containing `/datasheet/`, `/spec-sheet/`, `/downloads/`, `/attachment/`. Many live on CDN subdomains (static.brand.com, cdn.brand.com, media.brand.com).",
    "",
    "Classification:",
    "- 'datasheet' / 'spec' / 'cut_sheet' — primary product spec PDFs",
    "- 'installation' — wiring / install instructions",
    "- 'photometric' — IES / LDT / photometric files",
    "- 'drawing' — CAD / Revit",
    "- 'image' — product photos",
    "- 'other' — anything else",
    "",
    "Critical rules:",
    "- URLs MUST come from the URL field of an actual web_search result. Cite the result in `label` (e.g., 'From search result: <snippet>').",
    "- DO NOT invent URL paths like /uploads/DOWNLOADS/<model>.pdf even if they 'look plausible'.",
    "- If your searches returned no PDF URLs, return downloads=[]. Do not fabricate.",
    "- Use `rationale` to list the EXACT search queries you ran, comma-separated.",
  ].join("\n");

  const queryHints = officialDomain
    ? [
        `site:${officialDomain} "${input.model ?? input.productName ?? ""}" datasheet filetype:pdf`,
        `site:${officialDomain} "${input.model ?? ""}" data sheet`,
        `site:${officialDomain} "${input.productName ?? ""}" spec sheet pdf`,
        `"${input.manufacturer}" "${input.model ?? input.productName ?? ""}" datasheet pdf`,
        `"${input.manufacturer}" "${input.model ?? ""}" filetype:pdf`,
      ]
        .filter((q) => q.trim().length > 10)
        .map((q) => `   • ${q}`)
        .join("\n")
    : "";

  const userPrompt = [
    `Find the official spec sheet PDF for this fixture:`,
    `Manufacturer: ${input.manufacturer}`,
    input.model ? `Schedule model #: ${input.model}` : "",
    input.productName ? `Product name: ${input.productName}` : "",
    officialDomain ? `Official domain: ${officialDomain}` : "",
    `Product page URL (FYI only — bot-protected, do not try to visit): ${safe}`,
    "",
    queryHints
      ? `Run AT LEAST 3 of these web_search queries (and any variants you think of):\n${queryHints}`
      : "",
    "",
    "If NONE of your searches returned a URL that ends in .pdf or clearly points to a downloadable document, return downloads=[] honestly. Do not fabricate URLs.",
  ]
    .filter(Boolean)
    .join("\n");

  const body = {
    model: BROWSE_MODEL,
    tools: [{ type: "web_search_preview" }],
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "spec_sheet_search",
        strict: true,
        schema: browseJsonSchema(),
      },
    },
  };

  const debug = process.env.LLM_BROWSE_DEBUG === "1";
  const log = (msg: string, extra?: unknown): void => {
    if (debug) console.log(`[llm-browse] ${msg}`, extra ?? "");
  };

  log("calling OpenAI Responses API", { model: BROWSE_MODEL, url: safe });
  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(BROWSE_TIMEOUT_MS),
    });
  } catch (e) {
    log("fetch threw", e instanceof Error ? e.message : e);
    throw new Error(
      `OpenAI LLM browse request failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  if (!res.ok) {
    const errorBody = await res.text().catch(() => "");
    if (debug) {
      log(`HTTP ${res.status} ${res.statusText}`, errorBody.slice(0, 400));
    }
    throw new Error(
      `OpenAI LLM browse failed: HTTP ${res.status} ${res.statusText} ${errorBody.slice(0, 500)}`.trim()
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (e) {
    log("json parse failed", e instanceof Error ? e.message : e);
    throw new Error(
      `OpenAI LLM browse returned invalid JSON: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  const text = extractResponseText(data);
  if (!text) {
    log("no output_text in response", JSON.stringify(data).slice(0, 600));
    throw new Error("OpenAI LLM browse returned no output text.");
  }
  log("raw model output", text.slice(0, 600));

  // Pull every URL that web_search actually returned (citations + plain-text
  // URL mentions). Any URL the model puts in structured `downloads` that ISN'T
  // in this set is a hallucination and we discard it.
  const citationUrls = new Set(extractCitationUrls(data));
  log(`citation URLs (${citationUrls.size})`, [...citationUrls].slice(0, 8));

  let parsed: BrowseOutput;
  try {
    const parseRes = browseSchema.safeParse(JSON.parse(text));
    if (!parseRes.success) {
      log("schema parse failed", parseRes.error.issues);
      throw new Error(parseRes.error.issues.map((issue) => issue.message).join("; "));
    }
    parsed = parseRes.data;
  } catch (e) {
    log("JSON.parse(text) failed", e instanceof Error ? e.message : e);
    throw new Error(
      `OpenAI LLM browse output could not be parsed: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  // Filter out hallucinated URLs (those not present in any web_search result).
  // Be lenient: a URL counts as cited if EITHER its exact form OR its origin
  // appears in citationUrls (some manufacturers redirect /uploads/x.pdf → CDN).
  const beforeCount = parsed.downloads.length;
  if (citationUrls.size > 0) {
    parsed = {
      ...parsed,
      downloads: parsed.downloads.filter((d) => {
        if (citationUrls.has(d.url)) return true;
        try {
          const u = new URL(d.url);
          const origin = u.origin;
          return [...citationUrls].some((c) => c.startsWith(origin));
        } catch {
          return false;
        }
      }),
    };
  }
  if (parsed.downloads.length < beforeCount) {
    log(
      `discarded ${beforeCount - parsed.downloads.length} hallucinated URL(s) not present in any search citation`
    );
  }
  return parsed;
}

/**
 * Rank downloads by spec-sheet priority and filter to brand-eligible URLs.
 * Returns an ordered list (most-likely first) for the caller to try in order.
 */
export function rankSpecCandidatesFromBrowse(
  downloads: ReadonlyArray<BrowsedDownload>,
  allowedDomains: ReadonlyArray<string>
): BrowsedDownload[] {
  const priority: Record<DownloadKind, number> = {
    datasheet: 10,
    spec: 9,
    cut_sheet: 9,
    drawing: 4,
    photometric: 3,
    installation: 2,
    image: 1,
    other: 0,
  };
  const eligible = downloads
    .map((d) => ({ ...d, url: safeHttpsUrl(d.url) ?? "" }))
    .filter((d) => d.url)
    .filter((d) => {
      if (allowedDomains.length === 0) return true;
      const host = hostnameFromUrl(d.url);
      // Permit subdomains of the brand AND common CDN patterns
      // (static.brand.com, cdn.brand.com, etc.) via isAllowedManufacturerHost.
      return host ? isAllowedManufacturerHost(host, allowedDomains) : false;
    });
  eligible.sort((a, b) => priority[b.kind] - priority[a.kind]);
  return eligible;
}

/** Backwards-compatible wrapper — picks the top candidate. */
export function pickSpecCandidateFromBrowse(
  downloads: ReadonlyArray<BrowsedDownload>,
  allowedDomains: ReadonlyArray<string>
): BrowsedDownload | null {
  return rankSpecCandidatesFromBrowse(downloads, allowedDomains)[0] ?? null;
}

export type LlmBrowseAttempt = {
  url: string;
  kind: DownloadKind;
  label: string;
  outcome: "pdf" | "html" | "blocked" | "error";
  blockedBy?: string;
  finalUrl?: string;
};

export type LlmBrowseResolution = {
  /** The download that successfully verified as PDF (if any). */
  picked: BrowsedDownload | null;
  /** Final fetch outcome from the picked URL. */
  fetchOutcome: "pdf" | "html" | "blocked" | "error" | "none";
  /** Final URL of the verified PDF (only set when fetchOutcome === "pdf"). */
  pdfFinalUrl: string | null;
  /** Provider name when fetchOutcome === "blocked". */
  blockedBy: string | null;
  /** All downloads the LLM reported (for diagnostic). */
  allDownloads: BrowsedDownload[];
  /** Every URL we actually tried to verify + its outcome. */
  attempts: LlmBrowseAttempt[];
};

const MAX_VERIFY_ATTEMPTS = 4;

/**
 * High-level helper: ask LLM to search for spec sheet URLs, then verify each
 * (in priority order) via direct fetch + PDF magic-byte sniff. Returns
 * detailed `attempts` for diagnostic surfacing.
 */
export async function resolveSpecSheetViaLlmBrowse(input: {
  url: string;
  manufacturer: string;
  model: string | null;
  productName: string | null;
  allowedDomains: ReadonlyArray<string>;
}): Promise<LlmBrowseResolution> {
  const browse = await browseProductPageForDownloads({
    url: input.url,
    manufacturer: input.manufacturer,
    model: input.model,
    productName: input.productName,
    allowedDomains: input.allowedDomains,
  });
  if (!browse || !browse.pageAvailable || browse.downloads.length === 0) {
    return {
      picked: null,
      fetchOutcome: "none",
      pdfFinalUrl: null,
      blockedBy: null,
      allDownloads: browse?.downloads ?? [],
      attempts: [],
    };
  }

  const ranked = rankSpecCandidatesFromBrowse(browse.downloads, input.allowedDomains);
  if (ranked.length === 0) {
    return {
      picked: null,
      fetchOutcome: "none",
      pdfFinalUrl: null,
      blockedBy: null,
      allDownloads: browse.downloads,
      attempts: [],
    };
  }

  const attempts: LlmBrowseAttempt[] = [];
  for (const candidate of ranked.slice(0, MAX_VERIFY_ATTEMPTS)) {
    const fetched = await fetchDocumentWithCap(candidate.url);
    if (fetched.kind === "pdf") {
      attempts.push({
        url: candidate.url,
        kind: candidate.kind,
        label: candidate.label,
        outcome: "pdf",
        finalUrl: fetched.finalUrl,
      });
      return {
        picked: candidate,
        fetchOutcome: "pdf",
        pdfFinalUrl: fetched.finalUrl,
        blockedBy: null,
        allDownloads: browse.downloads,
        attempts,
      };
    }
    if (fetched.kind === "blocked") {
      attempts.push({
        url: candidate.url,
        kind: candidate.kind,
        label: candidate.label,
        outcome: "blocked",
        blockedBy: fetched.provider,
      });
      continue;
    }
    if (fetched.kind === "html") {
      attempts.push({
        url: candidate.url,
        kind: candidate.kind,
        label: candidate.label,
        outcome: "html",
      });
      continue;
    }
    attempts.push({
      url: candidate.url,
      kind: candidate.kind,
      label: candidate.label,
      outcome: "error",
    });
  }

  // No candidate verified — return the most informative non-PDF outcome.
  const lastBlocked = attempts.find((a) => a.outcome === "blocked");
  return {
    picked: ranked[0] ?? null,
    fetchOutcome: lastBlocked ? "blocked" : ranked.length > 0 ? "html" : "none",
    pdfFinalUrl: null,
    blockedBy: lastBlocked?.blockedBy ?? null,
    allDownloads: browse.downloads,
    attempts,
  };
}
