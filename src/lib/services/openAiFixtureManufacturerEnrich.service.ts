import { getOpenAiApiKey } from "@/lib/env";
import { deterministicManufacturerProductSearch } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { buildScheduleRowKnowledgeBlock } from "@/lib/services/fixtureManufacturerModelResolution.service";
import {
  allowedDomainsForBrand,
  coerceManufacturerSearchDocumentUrls,
  deriveOfficialDomainFromSearchUrls,
  discoverSpecSheetPdfUrlFromHtml,
  fetchHtmlWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isLikelySpecDocumentUrl,
  isManufacturerConfiguratorUrl,
  isResellerHostname,
  lookupKnownManufacturerDomain,
  manufacturerDomainGuess,
  modelSearchTokens,
  oemSiteSearchQueries,
  registrableDomain,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  officialManufacturerSiteSchema,
  openAiFixtureManufacturerSearchSchema,
  openAiManufacturerSiteResolveSchema,
  type OfficialManufacturerSite,
  type OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import {
  listScheduleSpecGaps,
  SCHEDULE_GAP_FIELD_KEYS,
  type ScheduleGapFieldKey,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import { getFixtureManufacturerRulesPromptBlock } from "@/lib/services/fixtureAgentMemory.service";
import { chatCompletionJson } from "@/lib/services/openAiChat";
import {
  fixtureManufacturerFilledFieldsSchema,
  type FixtureManufacturerFilledFields,
} from "@/schemas/fixtureManufacturerEnrichment";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const DEFAULT_MODEL = "gpt-4o";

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

function manufacturerSearchJsonSchema(): Record<string, unknown> {
  const ns = { type: ["string", "null"] };
  const fieldKeys = [
    "productName",
    "description",
    "catalogNumber",
    "model",
    "lampType",
    "wattage",
    "load",
    "wattsPerFoot",
    "voltage",
    "mounting",
    "dimming",
    "colorTemp",
    "lumens",
    "driver",
  ] as const;
  const fieldObj = {
    type: "object",
    additionalProperties: false,
    required: [...fieldKeys],
    properties: Object.fromEntries(fieldKeys.map((k) => [k, ns])),
  };
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "officialManufacturerDomain",
      "productPageUrl",
      "specSheetUrl",
      "productImageUrl",
      "confidence",
      "modelMatchOnPage",
      "filledFields",
      "notes",
      "rejectionReason",
    ],
    properties: {
      officialManufacturerDomain: ns,
      productPageUrl: ns,
      specSheetUrl: ns,
      productImageUrl: ns,
      confidence: { type: "number" },
      modelMatchOnPage: { type: "boolean" },
      filledFields: fieldObj,
      notes: ns,
      rejectionReason: ns,
    },
  };
}

function manufacturerSiteResolveJsonSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "officialManufacturerDomain",
      "homepageUrl",
      "confidence",
      "notes",
      "rejectionReason",
    ],
    properties: {
      officialManufacturerDomain: { type: ["string", "null"] },
      homepageUrl: { type: ["string", "null"] },
      confidence: { type: "number" },
      notes: { type: ["string", "null"] },
      rejectionReason: { type: ["string", "null"] },
    },
  };
}

/**
 * Resolve the manufacturer's official website once per brand (web_search).
 */
export async function resolveOfficialManufacturerSite(
  manufacturer: string,
  organizationId?: string | null
): Promise<OfficialManufacturerSite | null> {
  const name = manufacturer.trim();
  if (!name) return null;

  const known = lookupKnownManufacturerDomain(name);
  if (known && !isResellerHostname(known)) {
    return officialManufacturerSiteSchema.parse({
      manufacturer: name,
      officialDomain: known,
      allowedDomains: allowedDomainsForBrand(name, known),
      homepageUrl: `https://${known}/`,
      confidence: 0.95,
      notes: "Known lighting manufacturer domain.",
    });
  }

  const apiKey = getOpenAiApiKey();
  const domainHint = manufacturerDomainGuess(name);

  const memoryBlock = await getFixtureManufacturerRulesPromptBlock(organizationId);
  const systemPrompt = [
    "You find the OFFICIAL website of a lighting equipment manufacturer (not distributors).",
    "Use web_search. Ignore Amazon, eBay, Graybar, Grainger, electrical wholesalers, LightingDirect, 1000bulbs, and similar resellers.",
    "Return JSON:",
    "- officialManufacturerDomain: registrable domain only (e.g. peerlesslighting.com)",
    "- homepageUrl: https URL to the manufacturer's homepage or US product landing page",
    "- confidence: 0-1 (>= 0.85 only when you verified the real manufacturer site)",
    "- notes: brief evidence",
    "- rejectionReason: if only reseller sites appear, explain",
    memoryBlock,
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = [
    `Manufacturer name from fixture schedule: ${name}`,
    domainHint ? `Domain hint (verify, do not trust blindly): ${domainHint}` : "",
    "Find the manufacturer's own corporate/product site only.",
  ]
    .filter(Boolean)
    .join("\n");

  const body: Record<string, unknown> = {
    model: DEFAULT_MODEL,
    tools: [{ type: "web_search_preview" }],
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "manufacturer_site_resolve",
        strict: true,
        schema: manufacturerSiteResolveJsonSchema(),
      },
    },
  };

  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return null;
  }

  const text = extractResponseText(data);
  if (!text) return null;
  try {
    const parsed = openAiManufacturerSiteResolveSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    const domainRaw = parsed.data.officialManufacturerDomain?.trim() || null;
    const homepage = safeHttpsUrl(parsed.data.homepageUrl);
    let domain = domainRaw?.replace(/^www\./, "") ?? null;
    if (homepage) {
      const host = hostnameFromUrl(homepage);
      if (host && !isResellerHostname(host)) {
        domain = registrableDomain(host);
      }
    }
    if (!domain || isResellerHostname(domain)) return null;
    return officialManufacturerSiteSchema.parse({
      manufacturer: name,
      officialDomain: domain,
      allowedDomains: allowedDomainsForBrand(name, domain),
      homepageUrl: homepage ?? `https://www.${domain}/`,
      confidence: parsed.data.confidence,
      notes: parsed.data.notes ?? null,
    });
  } catch {
    return null;
  }
}

export function mergeSearchWithOfficialSite(
  search: OpenAiFixtureManufacturerSearch,
  site: OfficialManufacturerSite | undefined
): OpenAiFixtureManufacturerSearch {
  if (!site) {
    const derived = deriveOfficialDomainFromSearchUrls(search);
    if (derived && !isResellerHostname(derived)) {
      return { ...search, officialManufacturerDomain: derived };
    }
    return search;
  }

  const aiDomain = search.officialManufacturerDomain?.replace(/^www\./, "").toLowerCase() ?? "";
  const derived = deriveOfficialDomainFromSearchUrls(search);
  const allowed = site.allowedDomains;
  const domainInFamily = (d: string) =>
    allowed.some((a) => registrableDomain(d) === registrableDomain(a));

  // Display the resolved brand site (e.g. gothamlighting.com), not the parent catalog
  // domain (acuitybrands.com) when both are allowed — URLs may still point at Acuity.
  let domain = site.officialDomain;
  if (
    aiDomain &&
    !isResellerHostname(aiDomain) &&
    domainInFamily(registrableDomain(aiDomain)) &&
    registrableDomain(aiDomain) === registrableDomain(site.officialDomain)
  ) {
    domain = registrableDomain(aiDomain);
  } else if (derived && !isResellerHostname(derived) && domainInFamily(derived)) {
    const derivedReg = registrableDomain(derived);
    if (derivedReg === registrableDomain(site.officialDomain)) {
      domain = derivedReg;
    }
  }

  return {
    ...search,
    officialManufacturerDomain: domain,
    confidence: Math.max(search.confidence ?? 0, (site.confidence ?? 0) * 0.5),
  };
}

function urlOnAllowedDomains(url: string | null, allowedDomains: readonly string[]): boolean {
  if (!url) return false;
  const host = hostnameFromUrl(url);
  return Boolean(host && isAllowedManufacturerHost(host, allowedDomains));
}

function scheduleModelForSearch(
  line: Pick<FixtureScheduleLineDraft, "model" | "catalogNumber">
): string {
  return scheduleModelNumber(line) ?? "";
}

export type BrandSearchAnchor = Pick<
  OpenAiFixtureManufacturerSearch,
  "productPageUrl" | "specSheetUrl" | "productImageUrl" | "notes"
>;

/** When search returns a product page only, scrape it for a linked spec sheet PDF. */
export async function ensureManufacturerSearchHasSpecSheet(
  search: OpenAiFixtureManufacturerSearch,
  site: OfficialManufacturerSite
): Promise<OpenAiFixtureManufacturerSearch> {
  const coerced = coerceManufacturerSearchDocumentUrls(search);
  if (coerced.specSheetUrl?.trim() && isLikelySpecDocumentUrl(coerced.specSheetUrl)) {
    return coerced;
  }
  const product = safeHttpsUrl(coerced.productPageUrl);
  if (!product || product.toLowerCase().endsWith(".pdf")) return coerced;
  try {
    const { html, finalUrl } = await fetchHtmlWithCap(product);
    const spec = discoverSpecSheetPdfUrlFromHtml(html, finalUrl, site.allowedDomains);
    if (spec) {
      return { ...coerced, specSheetUrl: spec };
    }
  } catch {
    /* optional spec discovery */
  }
  return coerced;
}

/** Pick best search result; retry with product name and shorter model tokens. */
export async function searchFixtureOnManufacturerSiteWithRetry(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "productName"
  >,
  site: OfficialManufacturerSite,
  brandAnchor?: BrandSearchAnchor | null,
  organizationId?: string | null
): Promise<OpenAiFixtureManufacturerSearch | null> {
  const model = scheduleModelForSearch(line);
  const productName = scheduleProductName(line);

  const consider = async (
    candidate: OpenAiFixtureManufacturerSearch | null
  ): Promise<OpenAiFixtureManufacturerSearch | null> => {
    if (!candidate) return null;
    const merged = await ensureManufacturerSearchHasSpecSheet(
      mergeSearchWithOfficialSite(candidate, site),
      site
    );
    const primary = pickPrimaryDocumentUrl(merged);
    if (primary && urlOnAllowedDomains(primary, site.allowedDomains)) {
      return merged;
    }
    return merged;
  };

  let best: OpenAiFixtureManufacturerSearch | null = null;

  for (const query of oemSiteSearchQueries(model, productName)) {
    const queryLine = { ...line, model: query };
    const candidate = await consider(
      await searchFixtureOnManufacturerSite(
        queryLine,
        site,
        brandAnchor,
        organizationId,
        query !== model
          ? {
              searchHint: `Site search with "${query}" — OEM search boxes often match family codes before full order strings. Find the product page and spec sheet PDF on site:${site.officialDomain}.`,
            }
          : undefined
      )
    );
    if (
      candidate &&
      pickPrimaryDocumentUrl(candidate) &&
      urlOnAllowedDomains(pickPrimaryDocumentUrl(candidate), site.allowedDomains)
    ) {
      return candidate;
    }
    if (candidate && (!best || (candidate.confidence ?? 0) > (best.confidence ?? 0))) {
      best = candidate;
    }
  }

  if (productName) {
    for (const token of modelSearchTokens(productName).slice(0, 4)) {
      if (oemSiteSearchQueries(model, productName).some((q) => q.toUpperCase() === token.toUpperCase())) {
        continue;
      }
      const retry = await consider(
        await searchFixtureOnManufacturerSite(line, site, brandAnchor, organizationId, {
          searchHint: `Search the OEM site for product family "${token}" AND order code "${model || line.tag}". Use site:${site.officialDomain} queries combining both when possible.`,
        })
      );
      if (
        retry &&
        pickPrimaryDocumentUrl(retry) &&
        urlOnAllowedDomains(pickPrimaryDocumentUrl(retry), site.allowedDomains)
      ) {
        return retry;
      }
      if (retry && (!best || (retry.confidence ?? 0) > (best.confidence ?? 0))) {
        best = retry;
      }
    }
  }

  if (!best || !pickPrimaryDocumentUrl(best)) {
    const ruleBased = await consider(await deterministicManufacturerProductSearch(line, site));
    if (ruleBased && pickPrimaryDocumentUrl(ruleBased)) {
      return ruleBased;
    }
    if (ruleBased && (!best || (ruleBased.confidence ?? 0) > (best.confidence ?? 0))) {
      best = ruleBased;
    }
  }

  return best;
}

/**
 * Find fixture on the manufacturer's official website (no distributors/resellers).
 */
export async function searchFixtureOnManufacturerSite(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "productName" | "scheduleDescription"
  >,
  site?: OfficialManufacturerSite,
  brandAnchor?: BrandSearchAnchor | null,
  organizationId?: string | null,
  options?: { searchHint?: string }
): Promise<OpenAiFixtureManufacturerSearch | null> {
  const manufacturer = line.manufacturer?.trim();
  if (!manufacturer) return null;

  const apiKey = getOpenAiApiKey();
  const model = scheduleModelForSearch(line);
  const productName = scheduleProductName(line);
  const domainHint = site?.officialDomain ?? manufacturerDomainGuess(manufacturer);

  const memoryBlock = await getFixtureManufacturerRulesPromptBlock(organizationId);
  const searchQueryHint =
    site && productName && model
      ? `Run web_search with BOTH product name and order code, e.g. site:${site.officialDomain} "${productName}" "${model}".`
      : site && productName
        ? `Run web_search for product name, e.g. site:${site.officialDomain} "${productName}".`
        : site && model
          ? `Run web_search for order code, e.g. site:${site.officialDomain} "${model}".`
          : "";
  const missingProductNameHint =
    !productName && model
      ? [
          `Schedule row has order code "${model}" but NO product family name on the schedule.`,
          `Locate the fixture on site:${site?.officialDomain ?? domainHint} and return the OEM product series / family name in filledFields.productName`,
          `(e.g. "FLC220 LED" or "LC6 Pendant" — not the full order code).`,
        ].join(" ")
      : "";

  const systemPrompt = [
    "You are a lighting procurement specialist locating fixtures on MANUFACTURER websites only.",
    "The uploaded schedule PDF is scope evidence — it may contain typos, outdated catalog numbers, or missing specs.",
    "Your job: find the correct product on the OEM site, decode the order code from the spec sheet or configurator, and return accurate procurement data.",
    "Use web_search. You must NOT use distributor, marketplace, or reseller sites",
    "(Amazon, eBay, Graybar, Grainger, electrical wholesalers, LightingDirect, 1000bulbs, etc.).",
    site
      ? [
          `You MUST search ONLY on these official domains: ${site.allowedDomains.join(", ")} (use site:domain queries).`,
          searchQueryHint,
          `Prefer product and spec URLs on ${site.officialDomain} first.`,
          "Use acuitybrands.com only when the exact product is not available on the brand site.",
        ]
          .filter(Boolean)
          .join(" ")
      : "Only accept pages on the lighting manufacturer's own domain (or their official product configurator subdomain).",
    "Find the exact product for this fixture using ALL schedule-row fields (product name, description, wattage, CCT, mounting, location, extra columns, model #).",
    "The schedule model # may have typos, extra/missing characters, spacing, or XXX placeholders — locate the correct OEM catalog / order code on the manufacturer site.",
    "ALWAYS prioritize the official spec sheet PDF (cut sheet + ordering guide) as the primary source. Product HTML pages are fallback only when no PDF exists.",
    "When the schedule model # is slightly wrong (spacing, dashes, one segment off), still return the best-matching OEM catalog code and list unconfirmed segments — do not discard a close match.",
    "Prefer spec sheet PDF + ordering guide when available; else product page; else official /configure configurator.",
    "Set modelMatchOnPage true when the exact or corrected catalog code is on the OEM document, OR when a configurator validates the schedule's option segments.",
    "A product family name alone (e.g. FLC220) is NOT enough on static spec sheets without the configured order code.",
    "List any configuration segments you cannot confirm in rejectionReason (they become human-review items).",
    "Schedule PDF model strings may be wrong, outdated, or discontinued — never invent specs from a similar family product.",
    "Most manufacturers publish spec sheet PDFs with an ordering guide / catalog-number configuration table explaining each segment and valid options. Decode the schedule model using that guide.",
    "Rarely, configuration tables appear on the product HTML page instead of a PDF — only then use the product page as the primary source.",
    "When a spec sheet PDF is available, prefer it as specSheetUrl and use its ordering guide to interpret the schedule model.",
    "On WE-EF (we-ef.com) product pages, look for the Family Spec Sheet download — often hosted on api.we-ef.com (v3/public/luminaires/.../pdf/... or /api/v2/luminaire/{id}/pdf), not only on the product HTML URL.",
    "Return JSON with:",
    "- officialManufacturerDomain: registrable domain you verified (e.g. peerlesslighting.com)",
    "- productPageUrl: https URL to the product detail page on that domain — MUST load a real product page (not 404)",
    "- specSheetUrl: https URL to PDF spec/cut sheet on that domain when available, else null — MUST be reachable",
    "- productImageUrl: direct https URL to a product hero PHOTO (not a logo, icon, or PDF thumbnail). Required when productPageUrl is set.",
    "- confidence: 0-1 (only >= 0.85 when the exact schedule catalog appears on the OEM spec or product page)",
    "- modelMatchOnPage: true when the exact configured catalog/order code appears on the OEM document, OR when an official /configure page validates the schedule's option-code segments (excluding XXX placeholders)",
    "- filledFields: accurate OEM specs for this configuration — fill gaps and correct schedule errors when verified",
    "- When schedule model name (product family) is missing, set filledFields.productName to the OEM product series name from the manufacturer site",
    "- Prefer filling empty schedule fields; when schedule and OEM disagree and you verified the catalog, return the OEM value",
    "- In notes, briefly list any additional technical data found (CRI, IP, beam, certifications) not captured in filledFields",
    "- notes: brief note citing what you found",
    "- rejectionReason: if you cannot find an official manufacturer page, explain why",
    "If you only find reseller listings, set confidence <= 0.5 and rejectionReason explaining that.",
    memoryBlock,
  ]
    .filter(Boolean)
    .join("\n");

  const gaps = listScheduleSpecGaps(line);
  const gapLabels: Record<ScheduleGapFieldKey, string> = {
    description: "description",
    lampType: "lamp",
    wattage: "wattage",
    load: "load",
    wattsPerFoot: "W/FT",
    voltage: "voltage",
    mounting: "mounting",
    dimming: "dimming",
    colorTemp: "CCT",
    lumens: "lumens",
    driver: "driver",
  };

  const userPrompt = [
    buildScheduleRowKnowledgeBlock(line),
    site
      ? `Official domains (required): ${site.allowedDomains.join(", ")}`
      : domainHint
        ? `Likely official domain hint: ${domainHint}`
        : "",
    site?.homepageUrl ? `Homepage: ${site.homepageUrl}` : "",
    gaps.length > 0
      ? `Schedule gaps to fill from manufacturer page (filledFields only): ${gaps.map((g) => gapLabels[g]).join(", ")}`
      : "Schedule row already has all key specs — return null in filledFields unless the manufacturer page adds missing detail.",
    !productName && model
      ? "Schedule model name is MISSING — you MUST return filledFields.productName with the OEM product family / series name."
      : "",
    !model && !productName && line.scheduleDescription?.trim()
      ? [
          "Schedule has no model # or product name — use the schedule description, location, and spec columns to find the matching OEM product on the manufacturer site.",
          `Description: ${line.scheduleDescription.trim().slice(0, 240)}`,
        ].join(" ")
      : "",
    brandAnchor?.productPageUrl || brandAnchor?.specSheetUrl
      ? [
          "Another fixture from this same manufacturer was already verified on the official site in this extraction run.",
          brandAnchor.productPageUrl
            ? `Reference product page: ${brandAnchor.productPageUrl}`
            : "",
          brandAnchor.specSheetUrl
            ? `Reference spec sheet: ${brandAnchor.specSheetUrl}`
            : "",
          "Search the same official domain for THIS fixture's product name and model # — do not return null unless the product truly is not on the manufacturer site.",
        ]
          .filter(Boolean)
          .join("\n")
      : "",
    options?.searchHint ?? "",
    missingProductNameHint,
    "Return manufacturer-site URLs only.",
  ]
    .filter(Boolean)
    .join("\n");

  const body: Record<string, unknown> = {
    model: DEFAULT_MODEL,
    tools: [{ type: "web_search_preview" }],
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "fixture_manufacturer_search",
        strict: true,
        schema: manufacturerSearchJsonSchema(),
      },
    },
  };

  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return null;
  }

  const text = extractResponseText(data);
  if (!text) return null;
  try {
    const parsed = openAiFixtureManufacturerSearchSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    return mergeSearchWithOfficialSite(parsed.data, site);
  } catch {
    return null;
  }
}

export function pickPrimaryDocumentUrl(
  search: OpenAiFixtureManufacturerSearch | null | undefined
): string | null {
  if (!search) return null;
  return (
    safeHttpsUrl(search.specSheetUrl) ??
    safeHttpsUrl(search.productPageUrl)
  );
}

const GAP_FIELD_LABELS: Record<ScheduleGapFieldKey, string> = {
  description: "description",
  lampType: "lamp / light source",
  wattage: "wattage",
  load: "load",
  wattsPerFoot: "watts per foot (W/FT)",
  voltage: "voltage",
  mounting: "mounting",
  dimming: "dimming / controls",
  colorTemp: "color temperature (CCT)",
  lumens: "lumens",
  driver: "driver / ballast",
};

function clipManufacturerDocumentText(text: string, maxLen: number): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxLen) return normalized;
  const marker = "\n\n… [truncated] …\n\n";
  const budget = maxLen - marker.length;
  const headLen = Math.floor(budget * 0.55);
  const tailLen = budget - headLen;
  return `${normalized.slice(0, headLen)}${marker}${normalized.slice(-tailLen)}`;
}

function scheduleContextForExtraction(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "scheduleDescription"
  >
): string[] {
  const model = scheduleModelForSearch(line);
  const rows = [
    `TYPE tag: ${line.tag}`,
    line.manufacturer ? `Manufacturer: ${line.manufacturer}` : "",
    model ? `Schedule model / catalog #: ${model}` : "",
    line.scheduleDescription ? `Schedule description (reference): ${line.scheduleDescription}` : "",
    line.lampType ? `Schedule lamp (reference): ${line.lampType}` : "",
    line.wattage ? `Schedule wattage (reference): ${line.wattage}` : "",
    line.load ? `Schedule load (reference): ${line.load}` : "",
    line.wattsPerFoot ? `Schedule W/FT (reference): ${line.wattsPerFoot}` : "",
    line.voltage ? `Schedule voltage (reference): ${line.voltage}` : "",
    line.mounting ? `Schedule mounting (reference): ${line.mounting}` : "",
    line.dimming ? `Schedule dimming (reference): ${line.dimming}` : "",
    line.colorTemp ? `Schedule CCT (reference): ${line.colorTemp}` : "",
    line.lumens ? `Schedule lumens (reference): ${line.lumens}` : "",
    line.driver ? `Schedule driver (reference): ${line.driver}` : "",
  ];
  return rows.filter(Boolean);
}

type ManufacturerDocExtractionResult = {
  filledFields?: unknown;
  filledExtraFields?: unknown;
  additionalTechnicalFields?: unknown;
  configurationNotes?: string | null;
};

function extraFieldSpecHint(columnKey: string): string {
  const norm = columnKey.trim().toLowerCase();
  if (norm.includes("cri") || norm.includes("rendering")) {
    return "color rendering index (CRI)";
  }
  if (norm.includes("ip")) return "ingress protection (IP rating)";
  if (norm.includes("beam")) return "beam angle / distribution";
  if (norm.includes("efficacy")) return "efficacy (lm/W)";
  if (norm.includes("finish")) return "housing / finish";
  return columnKey.trim();
}

async function extractFilledFieldsFromManufacturerDocument(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "productName" | "extraFields"
  >,
  documentText: string,
  canonicalGaps: ScheduleGapFieldKey[],
  extraGaps: string[],
  source: "html" | "spec_pdf",
  options?: { sourceUrl?: string; harvestAll?: boolean }
): Promise<{
  filled: FixtureManufacturerFilledFields;
  filledExtra: Record<string, string>;
  oemAdditional: Record<string, string>;
  configurationNotes: string | null;
}> {
  if (!documentText.trim()) {
    return { filled: {}, filledExtra: {}, oemAdditional: {}, configurationNotes: null };
  }

  const harvestAll = options?.harvestAll ?? false;
  const missingProductName = !scheduleProductName(line);
  const canonicalTargets = harvestAll ? [...SCHEDULE_GAP_FIELD_KEYS] : canonicalGaps;
  const canonicalList = canonicalTargets.map((g) => GAP_FIELD_LABELS[g]).join(", ");
  const productNameTarget = missingProductName ? "product family / series name (productName)" : "";
  const extraList = extraGaps
    .map((k) => `${k} (${extraFieldSpecHint(k)})`)
    .join(", ");
  const maxLen = source === "spec_pdf" ? 56_000 : 28_000;
  const clipped = clipManufacturerDocumentText(documentText, maxLen);
  const configuratorPage =
    source === "html" && options?.sourceUrl
      ? isManufacturerConfiguratorUrl(options.sourceUrl)
      : false;

  const technicalHarvestBlock = [
    'Also return "additionalTechnicalFields": { "<label>": "<value>", ... }',
    "for ANY other useful procurement / technical data on the OEM document (CRI, IP, beam, efficacy, finish, housing, dimensions, certifications, listings, control protocol, etc.)",
    "that is not already in filledFields or filledExtraFields. Use concise human-readable keys.",
  ].join(" ");

  const jsonShape =
    '{ "filledFields": { ... }, "filledExtraFields": { ... }, "additionalTechnicalFields": { ... }, "configurationNotes": string|null }';

  const systemPrompt =
    source === "spec_pdf"
      ? [
          "You extract lighting fixture specifications from manufacturer spec sheet / cut sheet PDF text.",
          "The schedule model string is usually a configured catalog or order code — NOT a free-form description.",
          harvestAll
            ? "Extract ALL listed canonical specs from the OEM document for this configuration — correct schedule errors when the spec proves a different value."
            : "You MUST attempt to fill EVERY column listed below that is missing on the uploaded schedule.",
          "Search the entire document, especially:",
          "- catalog number / model number configuration or ordering guides",
          "- option code tables (finish, wattage, CCT, beam, driver, voltage, mounting, dimming, CRI, IP, etc.)",
          "- electrical data, photometry, and product description tables for the matching configuration",
          "Decode the schedule model by matching segments or tokens to the manufacturer's option legend.",
          `Return JSON: ${jsonShape}`,
          "filledFields: requested canonical keys; string values for THIS configuration.",
          missingProductName
            ? "filledFields.productName: OEM product family / series name (NOT the full order code) when the schedule row lacks a model name."
            : "",
          "filledExtraFields: requested extra schedule column keys (exact key spelling).",
          technicalHarvestBlock,
          "Use null only when the value is genuinely absent after searching ordering guides and spec tables.",
          "Do not guess unrelated products; values must be supported by the spec text for this model configuration.",
          "configurationNotes: brief note on how the model was decoded (option codes used), or null.",
          "Do not put schedule model/catalog identifiers in filledFields or filledExtraFields.",
        ].join("\n")
      : configuratorPage
        ? [
            "You extract lighting fixture specifications from an official OEM product CONFIGURATOR page.",
            "The schedule model is a configured order code built from option segments (may include XXX placeholders).",
            "Match each non-placeholder schedule segment to configurator options (product family, wattage, CCT, IP, optics, driver, etc.).",
            `Return JSON: ${jsonShape}`,
            "filledFields: canonical keys supported by the selected configuration.",
            missingProductName
              ? "filledFields.productName: OEM product family / series name when missing on the schedule."
              : "",
            technicalHarvestBlock,
            "configurationNotes: how schedule segments map to configurator options, or the resolved catalog string if shown.",
            "Only include values supported by the configurator page for THIS configuration.",
          ].join("\n")
        : [
            "You extract lighting fixture specifications from manufacturer product page HTML.",
            harvestAll
              ? "Extract ALL listed canonical specs and any other useful technical data from the page."
              : "Attempt every listed column missing on the schedule.",
            `Return JSON: ${jsonShape}`,
            missingProductName
              ? "filledFields.productName: OEM product family / series name when missing on the schedule."
              : "",
            technicalHarvestBlock,
            "Only include values explicitly present in the HTML. Use null when not found.",
          ].join("\n");

  const userPrompt = [
    buildScheduleRowKnowledgeBlock(line),
    canonicalTargets.length > 0
      ? `Canonical columns to extract: ${canonicalList}`
      : "",
    productNameTarget ? `Also extract: ${productNameTarget}` : "",
    extraGaps.length > 0 ? `Extra schedule columns to extract: ${extraList}` : "",
    options?.sourceUrl ? `Source URL: ${options.sourceUrl}` : "",
    "",
    clipped,
  ]
    .filter(Boolean)
    .join("\n");

  const result = await chatCompletionJson<ManufacturerDocExtractionResult>(
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    {
      temperature: 0.1,
      maxOutputTokens: source === "spec_pdf" ? 4000 : 2000,
      timeoutMs: source === "spec_pdf" ? 90_000 : 45_000,
    }
  );

  const parsed = fixtureManufacturerFilledFieldsSchema.safeParse(result.filledFields ?? {});
  const filledExtra: Record<string, string> = {};
  if (result.filledExtraFields && typeof result.filledExtraFields === "object") {
    for (const key of extraGaps) {
      const raw = (result.filledExtraFields as Record<string, unknown>)[key];
      if (typeof raw === "string" && raw.trim()) filledExtra[key] = raw.trim().slice(0, 200);
    }
  }
  const oemAdditional: Record<string, string> = {};
  if (result.additionalTechnicalFields && typeof result.additionalTechnicalFields === "object") {
    for (const [key, raw] of Object.entries(
      result.additionalTechnicalFields as Record<string, unknown>
    )) {
      const k = key.trim();
      if (!k || k.length > 80) continue;
      if (typeof raw === "string" && raw.trim()) oemAdditional[k] = raw.trim().slice(0, 200);
    }
  }
  const notes =
    typeof result.configurationNotes === "string" && result.configurationNotes.trim()
      ? result.configurationNotes.trim().slice(0, 500)
      : null;

  return {
    filled: parsed.success ? parsed.data : {},
    filledExtra,
    oemAdditional,
    configurationNotes: notes,
  };
}

/**
 * Extract gap fields from manufacturer spec sheet PDF text (ordering guide / configuration).
 */
export async function extractFilledFieldsFromManufacturerSpecText(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "extraFields"
  >,
  specText: string,
  canonicalGaps: ScheduleGapFieldKey[],
  extraGaps: string[],
  options?: { sourceUrl?: string }
): Promise<FixtureManufacturerFilledFields> {
  const { filled } = await extractFilledFieldsFromManufacturerDocument(
    line,
    specText,
    canonicalGaps,
    extraGaps,
    "spec_pdf",
    options
  );
  return filled;
}

export type SpecTextExtractionResult = {
  filledFields: FixtureManufacturerFilledFields;
  filledExtraFields: Record<string, string>;
  oemAdditionalFields: Record<string, string>;
  configurationNotes: string | null;
};

/** Spec sheet extraction with optional configuration decode notes for enrichment metadata. */
export async function extractSpecsFromManufacturerSpecText(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "extraFields"
  >,
  specText: string,
  canonicalGaps: ScheduleGapFieldKey[],
  extraGaps: string[],
  options?: { sourceUrl?: string; harvestAll?: boolean }
): Promise<SpecTextExtractionResult> {
  const { filled, filledExtra, oemAdditional, configurationNotes } =
    await extractFilledFieldsFromManufacturerDocument(
      line,
      specText,
      canonicalGaps,
      extraGaps,
      "spec_pdf",
      { sourceUrl: options?.sourceUrl, harvestAll: options?.harvestAll ?? false }
    );
  return {
    filledFields: filled,
    filledExtraFields: filledExtra,
    oemAdditionalFields: oemAdditional,
    configurationNotes,
  };
}

/**
 * Second pass: extract gap fields from captured manufacturer HTML (no web search).
 */
export async function extractFilledFieldsFromManufacturerHtml(
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "extraFields"
  >,
  html: string,
  canonicalGaps: ScheduleGapFieldKey[],
  extraGaps: string[],
  options?: { sourceUrl?: string }
): Promise<{
  filledFields: FixtureManufacturerFilledFields;
  filledExtraFields: Record<string, string>;
  oemAdditionalFields: Record<string, string>;
  configurationNotes?: string | null;
}> {
  const { filled, filledExtra, oemAdditional, configurationNotes } =
    await extractFilledFieldsFromManufacturerDocument(
      line,
      html,
      canonicalGaps,
      extraGaps,
      "html",
      { ...options, harvestAll: true }
    );
  return {
    filledFields: filled,
    filledExtraFields: filledExtra,
    oemAdditionalFields: oemAdditional,
    configurationNotes,
  };
}
