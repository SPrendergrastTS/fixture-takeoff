import { getOpenAiApiKey } from "@/lib/env";
import { deterministicManufacturerProductSearch, rankManufacturerProductUrlCandidates } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { buildScheduleRowKnowledgeBlock } from "@/lib/services/fixtureManufacturerModelResolution.service";
import {
  allowedDomainsForBrand,
  coerceManufacturerSearchDocumentUrls,
  deriveOfficialDomainFromSearchUrls,
  discoverSpecSheetPdfUrlFromHtml,
  fetchDocumentWithCap,
  fetchHtmlWithCap,
  hostnameFromUrl,
  isLikelySpecDocumentUrl,
  isManufacturerConfiguratorUrl,
  isResellerHostname,
  lookupKnownManufacturerDomain,
  manufacturerDomainGuess,
  normalizeManufacturerCatalogUrl,
  oemProductUrlPlausible,
  oemSiteSearchQueries,
  productNameSearchQueries,
  catalogSearchQueryVariants,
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
  isDuplicateIdentityExtraFieldKey,
  SCHEDULE_GAP_FIELD_KEYS,
  type ScheduleGapFieldKey,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import { getFixtureManufacturerRulesPromptBlock } from "@/lib/services/fixtureAgentMemory.service";
import { chatCompletionJson } from "@/lib/services/openAiChat";
import {
  fixtureManufacturerFilledFieldsSchema,
  type FixtureManufacturerFilledFields,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  canonicalExtraFieldKey,
  canonicalFieldFromHeader,
  normalizeExtraFieldValue,
} from "@/schemas/fixtureScheduleColumns";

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
      "alternateProductPageUrls",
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
      alternateProductPageUrls: {
        type: "array",
        items: { type: "string" },
        maxItems: 4,
      },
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

  const apiKey = await getOpenAiApiKey();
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
  } catch (error) {
    throw new Error(
      `OpenAI manufacturer site resolution request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI manufacturer site resolution failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    throw new Error(
      `OpenAI manufacturer site resolution returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const text = extractResponseText(data);
  if (!text) throw new Error("OpenAI manufacturer site resolution returned no output text.");
  try {
    const parsed = openAiManufacturerSiteResolveSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
    }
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
  } catch (error) {
    throw new Error(
      `OpenAI manufacturer site resolution output could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    );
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
    let merged = await ensureManufacturerSearchHasSpecSheet(
      mergeSearchWithOfficialSite(candidate, site),
      site
    );
    merged = (await expandSearchWithCandidatePages(merged, line, site)) ?? merged;
    if (hasManufacturerSpecSheetUrl(merged)) {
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
              searchHint: `Site search with "${query}" — try OEM site search boxes with spaces/dashes stripped, family prefix, and product name. Find the product page and spec sheet PDF on site:${site.officialDomain}.`,
            }
          : undefined
      )
    );
    if (candidate && hasManufacturerSpecSheetUrl(candidate)) {
      return candidate;
    }
    if (candidate && (!best || (candidate.confidence ?? 0) > (best.confidence ?? 0))) {
      best = candidate;
    }
  }

  if (productName) {
    for (const query of productNameSearchQueries(productName)) {
      if (oemSiteSearchQueries(model, productName).some((q) => q.toUpperCase() === query.toUpperCase())) {
        continue;
      }
      const retry = await consider(
        await searchFixtureOnManufacturerSite(line, site, brandAnchor, organizationId, {
          searchHint: `Search site:${site.officialDomain} for product family "${query}". Combine with catalog/model "${model || line.tag}" using compact forms (no spaces/dashes) when the site search fails on the full order string.`,
        })
      );
      if (retry && hasManufacturerSpecSheetUrl(retry)) {
        return retry;
      }
      if (retry && (!best || (retry.confidence ?? 0) > (best.confidence ?? 0))) {
        best = retry;
      }
    }
  }

  if (!best || !hasManufacturerSpecSheetUrl(best)) {
    const ruleBased = await consider(await deterministicManufacturerProductSearch(line, site));
    if (ruleBased && hasManufacturerSpecSheetUrl(ruleBased)) {
      return ruleBased;
    }
    if (ruleBased && (!best || (ruleBased.confidence ?? 0) > (best.confidence ?? 0))) {
      best = ruleBased;
    }
  }

  if (best && !hasManufacturerSpecSheetUrl(best)) {
    best = (await expandSearchWithRankedCandidates(best, line, site)) ?? best;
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

  const apiKey = await getOpenAiApiKey();
  const model = scheduleModelForSearch(line);
  const productName = scheduleProductName(line);
  const domainHint = site?.officialDomain ?? manufacturerDomainGuess(manufacturer);

  const memoryBlock = await getFixtureManufacturerRulesPromptBlock(organizationId);
  const modelQueryHints =
    model && site
      ? catalogSearchQueryVariants(model)
          .slice(0, 5)
          .map((q) => `"${q}"`)
          .join(", ")
      : "";
  const searchQueryHint =
    site && productName && model
      ? [
          `Run web_search on site:${site.officialDomain} using the product name AND catalog/model in multiple formats.`,
          `Try "${productName}" with "${model}", then compact variants (${modelQueryHints || `"${model}"`}) with spaces/dashes removed, family prefix only, and product name alone.`,
        ].join(" ")
      : site && productName
        ? [
            `Run web_search for product name on site:${site.officialDomain}.`,
            `Try "${productName}" and shorter phrases (${productNameSearchQueries(productName).slice(0, 3).map((q) => `"${q}"`).join(", ")}).`,
          ].join(" ")
        : site && model
          ? [
              `Run web_search for catalog/model on site:${site.officialDomain}.`,
              `Try "${model}" plus compact variants: ${modelQueryHints || `"${model}"`} (strip spaces and dashes; try first segment / family code).`,
            ].join(" ")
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
    "When the first product page lacks a spec PDF, check Downloads / Resources / Literature on that page (usually 1–2 clicks deep). Return alternateProductPageUrls for other plausible product pages from search results.",
    "On WE-EF (we-ef.com) product pages, look for the Family Spec Sheet download — often hosted on api.we-ef.com (v3/public/luminaires/.../pdf/... or /api/v2/luminaire/{id}/pdf), not only on the product HTML URL.",
    "Return JSON with:",
    "- officialManufacturerDomain: registrable domain you verified (e.g. peerlesslighting.com)",
    "- productPageUrl: https URL to the product detail page on that domain — MUST load a real product page (not 404)",
    "- specSheetUrl: https URL to PDF spec/cut sheet on that domain when available, else null — MUST be reachable",
    "- alternateProductPageUrls: up to 4 other likely OEM product page URLs when unsure which page is correct (wrong first guess is common). Do NOT crawl the whole site — only list pages you found via site search or product index.",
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
  } catch (error) {
    throw new Error(
      `OpenAI manufacturer fixture search request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI manufacturer fixture search failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    throw new Error(
      `OpenAI manufacturer fixture search returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const text = extractResponseText(data);
  if (!text) throw new Error("OpenAI manufacturer fixture search returned no output text.");
  try {
    const parsed = openAiFixtureManufacturerSearchSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
    }
    const merged = mergeSearchWithOfficialSite(parsed.data, site);
    if (!site) return merged;
    return (await expandSearchWithCandidatePages(merged, line, site)) ?? merged;
  } catch (error) {
    throw new Error(
      `OpenAI manufacturer fixture search output could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    );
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

export function hasManufacturerSpecSheetUrl(
  search: OpenAiFixtureManufacturerSearch | null | undefined
): boolean {
  return Boolean(safeHttpsUrl(search?.specSheetUrl));
}

function collectCandidateProductPageUrls(
  search: OpenAiFixtureManufacturerSearch | null | undefined
): string[] {
  if (!search) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const url = safeHttpsUrl(raw);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push(url);
  };
  add(search.productPageUrl);
  for (const url of search.alternateProductPageUrls ?? []) add(url);
  return out;
}

/** Probe a small set of OEM product pages for a reachable spec PDF — no site-wide crawl. */
export async function probeProductPagesForSpecSheet(
  line: Pick<
    FixtureScheduleLineDraft,
    "tag" | "manufacturer" | "model" | "catalogNumber" | "productName"
  >,
  site: OfficialManufacturerSite,
  candidateUrls: readonly string[],
  limit = 5
): Promise<OpenAiFixtureManufacturerSearch | null> {
  const model = scheduleModelNumber(line) ?? "";
  const productName = scheduleProductName(line);
  const urlContext = { productName, scheduleModel: model };
  let bestProductPage: string | null = null;

  for (const raw of candidateUrls.slice(0, limit)) {
    const normalized = normalizeManufacturerCatalogUrl(raw) ?? safeHttpsUrl(raw);
    if (!normalized) continue;
    if (!oemProductUrlPlausible(normalized, urlContext)) continue;

    if (normalized.toLowerCase().includes(".pdf")) {
      const fetched = await fetchDocumentWithCap(normalized);
      if (fetched.kind === "pdf") {
        const finalUrl = normalizeManufacturerCatalogUrl(fetched.finalUrl || normalized) ?? normalized;
        return openAiFixtureManufacturerSearchSchema.parse({
          officialManufacturerDomain: site.officialDomain,
          productPageUrl: finalUrl,
          specSheetUrl: finalUrl,
          productImageUrl: null,
          confidence: 0.72,
          modelMatchOnPage: false,
          filledFields: {},
          notes: "Direct PDF candidate probe.",
          rejectionReason: null,
        });
      }
      continue;
    }

    try {
      const { html, finalUrl } = await fetchHtmlWithCap(normalized);
      if (html.length < 400 || /\b404\b|not found/i.test(html.slice(0, 2000))) continue;
      const pageUrl = normalizeManufacturerCatalogUrl(finalUrl) ?? finalUrl;
      const spec = discoverSpecSheetPdfUrlFromHtml(html, pageUrl, site.allowedDomains);
      if (spec) {
        return openAiFixtureManufacturerSearchSchema.parse({
          officialManufacturerDomain: site.officialDomain,
          productPageUrl: pageUrl,
          specSheetUrl: spec,
          productImageUrl: null,
          confidence: 0.74,
          modelMatchOnPage: false,
          filledFields: {},
          notes: "Spec PDF found on alternate OEM product page.",
          rejectionReason: null,
        });
      }
      if (!bestProductPage) bestProductPage = pageUrl;
    } catch {
      continue;
    }
  }

  if (!bestProductPage) return null;
  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: site.officialDomain,
    productPageUrl: bestProductPage,
    specSheetUrl: null,
    productImageUrl: null,
    confidence: 0.55,
    modelMatchOnPage: false,
    filledFields: {},
    notes: "Product page candidate without spec PDF yet.",
    rejectionReason: null,
  });
}

async function expandSearchWithCandidatePages(
  search: OpenAiFixtureManufacturerSearch | null,
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "productName"
  >,
  site: OfficialManufacturerSite
): Promise<OpenAiFixtureManufacturerSearch | null> {
  if (!search || hasManufacturerSpecSheetUrl(search)) return search;

  const candidates = collectCandidateProductPageUrls(search);
  if (candidates.length === 0) return search;

  const probed = await probeProductPagesForSpecSheet(line, site, candidates, 4);
  if (probed && hasManufacturerSpecSheetUrl(probed)) {
    return mergeSearchWithOfficialSite(
      {
        ...search,
        productPageUrl: probed.productPageUrl ?? search.productPageUrl,
        specSheetUrl: probed.specSheetUrl,
        confidence: Math.max(search.confidence ?? 0, probed.confidence ?? 0),
        notes: [search.notes, probed.notes].filter(Boolean).join(" "),
      },
      site
    );
  }
  return search;
}

async function expandSearchWithRankedCandidates(
  search: OpenAiFixtureManufacturerSearch | null,
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "productName" | "description" | "scheduleDescription"
  >,
  site: OfficialManufacturerSite
): Promise<OpenAiFixtureManufacturerSearch | null> {
  if (search && hasManufacturerSpecSheetUrl(search)) return search;

  const ranked = await rankManufacturerProductUrlCandidates(line, site);
  const skip = new Set(collectCandidateProductPageUrls(search));
  const fresh = ranked.filter((url) => !skip.has(url));
  if (fresh.length === 0) return search;

  const probed = await probeProductPagesForSpecSheet(line, site, fresh, 5);
  if (!probed) return search;
  if (hasManufacturerSpecSheetUrl(probed)) return mergeSearchWithOfficialSite(probed, site);
  if (!search) return mergeSearchWithOfficialSite(probed, site);
  return pickBestSearchResult(search, probed);
}

function pickBestSearchResult(
  current: OpenAiFixtureManufacturerSearch,
  next: OpenAiFixtureManufacturerSearch
): OpenAiFixtureManufacturerSearch {
  if (hasManufacturerSpecSheetUrl(next) && !hasManufacturerSpecSheetUrl(current)) return next;
  if ((next.confidence ?? 0) > (current.confidence ?? 0)) return next;
  return current;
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

export type ManufacturerDocExtractionResult = {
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

function objectRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function stringValue(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

function fieldValueByCanonicalExtra(
  fields: Record<string, unknown>,
  canonicalKey: string
): string {
  for (const [rawKey, rawValue] of Object.entries(fields)) {
    if (canonicalExtraFieldKey(rawKey) !== canonicalKey) continue;
    const value = stringValue(rawValue);
    if (value) return normalizeExtraFieldValue(canonicalKey, value).slice(0, 200);
  }
  return "";
}

function promoteCanonicalAdditionalField(
  filled: FixtureManufacturerFilledFields,
  key: string,
  rawValue: unknown
): boolean {
  const value = stringValue(rawValue);
  if (!value) return false;

  const canonical = canonicalFieldFromHeader(key);
  if (!canonical) return false;
  if (canonical !== "productName" && !SCHEDULE_GAP_FIELD_KEYS.includes(canonical as ScheduleGapFieldKey)) {
    return false;
  }

  const target = canonical as keyof FixtureManufacturerFilledFields;
  if (filled[target]?.trim()) return true;
  filled[target] = value.slice(0, 200);
  return true;
}

export function normalizeManufacturerDocExtractionResult(
  result: ManufacturerDocExtractionResult,
  extraGaps: string[]
): {
  filled: FixtureManufacturerFilledFields;
  filledExtra: Record<string, string>;
  oemAdditional: Record<string, string>;
  configurationNotes: string | null;
} {
  const parsed = fixtureManufacturerFilledFieldsSchema.safeParse(result.filledFields ?? {});
  const filled: FixtureManufacturerFilledFields = parsed.success ? { ...parsed.data } : {};
  const extraSource = objectRecord(result.filledExtraFields);
  const additionalSource = objectRecord(result.additionalTechnicalFields);
  const filledExtra: Record<string, string> = {};
  const filledExtraCanonicals = new Set<string>();

  for (const [key, rawValue] of Object.entries(extraSource)) {
    promoteCanonicalAdditionalField(filled, key, rawValue);
  }
  for (const [key, rawValue] of Object.entries(additionalSource)) {
    promoteCanonicalAdditionalField(filled, key, rawValue);
  }

  for (const key of extraGaps) {
    const canonicalKey = canonicalExtraFieldKey(key);
    const value =
      fieldValueByCanonicalExtra(extraSource, canonicalKey) ||
      fieldValueByCanonicalExtra(additionalSource, canonicalKey);
    if (!value) continue;
    filledExtra[key] = value;
    filledExtraCanonicals.add(canonicalKey);
  }

  const oemAdditional: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(additionalSource)) {
    const k = key.trim();
    const value = stringValue(rawValue);
    if (!k || k.length > 80 || !value) continue;
    if (isDuplicateIdentityExtraFieldKey(k)) continue;
    if (promoteCanonicalAdditionalField(filled, k, rawValue)) continue;

    const canonicalKey = canonicalExtraFieldKey(k);
    if (filledExtraCanonicals.has(canonicalKey)) continue;
    oemAdditional[canonicalKey] = normalizeExtraFieldValue(canonicalKey, value).slice(0, 200);
  }

  const notes =
    typeof result.configurationNotes === "string" && result.configurationNotes.trim()
      ? result.configurationNotes.trim().slice(0, 500)
      : null;

  return {
    filled,
    filledExtra,
    oemAdditional,
    configurationNotes: notes,
  };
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

  return normalizeManufacturerDocExtractionResult(result, extraGaps);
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
