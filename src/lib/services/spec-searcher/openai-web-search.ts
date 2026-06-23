import { getOpenAiApiKey } from "@/lib/env";
import {
  allowedDomainsForBrand,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isResellerHostname,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { extractCitationUrls } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import {
  buildOemSiteRestrictedQueries,
  buildWebSpecSearchQueries,
  combinatorialSpecPdfQueries,
} from "@/lib/services/spec-searcher/spec-search-query-builder";
import { guessResultSourceType } from "@/lib/services/spec-searcher/result-ranker";
import type { AiPromptTrace, SearchResult } from "@/lib/services/spec-searcher/types";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const SEARCH_MODEL = "gpt-4o";
const SEARCH_TIMEOUT_MS = 90_000;
const MAX_OPENAI_SEARCH_QUERIES = 8;

/** Extra site-restricted queries — model + product on OEM domain only (never manufacturer name alone). */
export function buildOpenAiManufacturerSearchQueries(input: {
  manufacturer: string;
  model?: string | null;
  description?: string | null;
  manufacturerDomain?: string | null;
  baseQueries: readonly string[];
}): string[] {
  const out = new Set<string>();
  for (const q of input.baseQueries) {
    const trimmed = q.trim();
    if (trimmed) out.add(trimmed);
  }

  for (const q of combinatorialSpecPdfQueries(input.manufacturer, input.description)) {
    out.add(q);
  }

  for (const q of buildWebSpecSearchQueries({
    fixture: {
      fixtureId: "openai",
      modelNumberRaw: input.model ?? undefined,
      description: input.description ?? undefined,
    },
    manufacturer: input.manufacturer,
  })) {
    out.add(q);
  }

  for (const q of buildOemSiteRestrictedQueries({
    manufacturerDomain: input.manufacturerDomain,
    model: input.model,
    productName: input.description,
  })) {
    out.add(q);
  }

  return [...out].slice(0, MAX_OPENAI_SEARCH_QUERIES);
}

export function mapCitationUrlsToSearchResults(input: {
  urls: readonly string[];
  snippet: string;
  manufacturer?: string;
  manufacturerDomain?: string | null;
  allowedDomains?: readonly string[];
}): SearchResult[] {
  const allowed =
    input.allowedDomains ??
    (input.manufacturerDomain && input.manufacturer
      ? allowedDomainsForBrand(input.manufacturer, input.manufacturerDomain)
      : input.manufacturerDomain
        ? [input.manufacturerDomain]
        : []);

  const out: SearchResult[] = [];
  const seen = new Set<string>();

  for (const raw of input.urls) {
    const url = safeHttpsUrl(raw);
    if (!url) continue;
    const host = hostnameFromUrl(url)?.replace(/^www\./, "").toLowerCase();
    if (!host || isResellerHostname(host)) continue;
    if (allowed.length > 0 && !isAllowedManufacturerHost(host, allowed)) continue;
    const primaryDomain = input.manufacturerDomain?.replace(/^www\./, "").toLowerCase();
    if (
      (primaryDomain === "lightprojects.co.uk" ||
        primaryDomain === "designlightprojects.co.uk") &&
      host === "lightprojects.co.uk"
    ) {
      const urlLower = url.toLowerCase();
      const scheduleMini = /4531|lp-ms|mini-spot|4531000/i.test(urlLower);
      const wrongFamily = /ledstar1|450080|45008-/i.test(urlLower) && !/4531/i.test(urlLower);
      if (!scheduleMini || wrongFamily) continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);

    const snippet = input.snippet.trim() || url;
    const sourceTypeGuess = guessResultSourceType(url, snippet);
    out.push({
      title: decodeURIComponent(url.split("/").pop() ?? "OEM source").replace(/[-_+]/g, " "),
      url,
      snippet,
      domain: host,
      rank: out.length + 1,
      sourceTypeGuess,
      confidence: sourceTypeGuess === "manufacturer_pdf" ? 0.88 : 0.74,
    });
  }

  return out;
}

export function buildOpenAiManufacturerSearchPromptTrace(input: {
  manufacturer: string;
  model?: string | null;
  description?: string | null;
  manufacturerDomain?: string | null;
  queries: readonly string[];
  intakeScheduleLines?: readonly string[];
}): AiPromptTrace & {
  systemPrompt: string;
  userPrompt: string;
  queryList: string[];
  allowedDomains: string[];
} {
  const allowedDomains = input.manufacturerDomain
    ? allowedDomainsForBrand(input.manufacturer, input.manufacturerDomain)
    : [];
  const queryList = buildOpenAiManufacturerSearchQueries({
    manufacturer: input.manufacturer,
    model: input.model,
    description: input.description,
    manufacturerDomain: input.manufacturerDomain,
    baseQueries: input.queries,
  });

  const systemPrompt = [
    "You are a lighting procurement assistant finding the OFFICIAL spec sheet / ordering guide PDF for ONE schedule fixture row.",
    "Use the web_search tool to run EVERY requested query - at least the first six.",
    "The schedule and project evidence below came from the user's persisted project files - find the PDF that matches THIS fixture, not a sibling product family.",
    "Ignore Amazon, eBay, Graybar, Grainger, electrical wholesalers, LightingDirect, 1000bulbs, and similar resellers.",
    allowedDomains.length > 0
      ? `Prefer URLs on these official domains and their CDNs: ${allowedDomains.join(", ")} (include api.we-ef.com for WE-EF).`
      : "Prefer the manufacturer's own corporate website only.",
    "Prioritize direct PDF URLs (filetype:pdf, /pdf/, /downloads/specs/, api.we-ef.com/.../pdf).",
    "When no direct PDF appears in results, cite the official product page URL - the agent will follow Downloads / Specifications links from that page.",
    "Reject accessory-only sheets and wrong product families (e.g. FLC230 PDF when schedule says FLC220).",
    "Do not invent URL paths - only URLs that appear in web_search results count.",
  ].join(" ");

  const userPrompt = [
    `Manufacturer: ${input.manufacturer}`,
    input.model ? `Schedule luminaire code / model: ${input.model}` : "",
    input.description ? `Product range / name: ${input.description}` : "",
    input.manufacturerDomain ? `Official domain hint: ${input.manufacturerDomain}` : "",
    input.intakeScheduleLines && input.intakeScheduleLines.length > 0
      ? [
          "",
          "Schedule and project evidence:",
          ...input.intakeScheduleLines.map((line) => `- ${line}`),
        ]
      : [],
    "",
    "Run web_search for EACH of these queries (at least the first four):",
    ...queryList.map((q, i) => `${i + 1}. ${q}`),
    "",
    "Return official spec sheet / ordering guide PDF URLs that match the schedule evidence above.",
    "Also include the manufacturer's product page URL when it clearly matches the product name or model, even if the PDF is not in search snippets.",
  ]
    .flat()
    .filter(Boolean)
    .join("\n");

  return {
    model: SEARCH_MODEL,
    tools: ["web_search_preview"],
    systemPrompt,
    userPrompt,
    queryList,
    allowedDomains,
    inputSummary: {
      manufacturer: input.manufacturer,
      model: input.model ?? null,
      description: input.description ?? null,
      manufacturerDomain: input.manufacturerDomain ?? null,
      intakeScheduleLineCount: input.intakeScheduleLines?.length ?? 0,
    },
  };
}

/**
 * Tier-2 OEM discovery: run OpenAI web_search for manufacturer product/spec URLs.
 * Only citation URLs from the response are returned (no invented paths).
 */
export async function searchManufacturerSourcesWithOpenAi(input: {
  manufacturer: string;
  model?: string | null;
  description?: string | null;
  manufacturerDomain?: string | null;
  queries: readonly string[];
  intakeScheduleLines?: readonly string[];
}): Promise<SearchResult[]> {
  const apiKey = await getOpenAiApiKey();

  const promptTrace = buildOpenAiManufacturerSearchPromptTrace(input);
  const { allowedDomains, queryList, systemPrompt, userPrompt } = promptTrace;
  if (queryList.length === 0) return [];
  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: SEARCH_MODEL,
        tools: [{ type: "web_search_preview" }],
        input: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `OpenAI web search request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI web search failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    throw new Error(
      `OpenAI web search returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const citationUrls = extractCitationUrls(data);
  const snippet = [
    input.manufacturer,
    input.model ?? "",
    input.description ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return mapCitationUrlsToSearchResults({
    urls: citationUrls,
    snippet,
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain,
    allowedDomains,
  });
}
