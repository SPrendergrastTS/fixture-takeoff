/**
 * Reject OEM spec PDFs that belong to a different product family than the schedule row.
 */

import {
  catalogCompactKey,
  extractWeEfCatalogCodes,
  isExactCatalogOnManufacturerDocument,
  isLikelySpecDocumentUrl,
  matchScheduleConfigTokensOnDocument,
  weEfCatalogInSpecText,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { sanitizeFixtureIdentifier } from "@/schemas/fixtureSchedule";
import type { FetchedSource } from "@/lib/services/spec-searcher/types";

type SpecSheetIdentityInput = {
  scheduleModel: string | null | undefined;
  productName?: string | null;
  specText: string | null | undefined;
  specUrl?: string | null;
};

type SafeSpecSheetIdentityInput = {
  scheduleModel: string;
  productName: string;
  specText: string;
  specUrl: string;
};

/** Accessory / supplementary PDFs (cowls, mount tubes) — not fixture ordering guides. */
const ACCESSORY_SPEC_URL_HINT =
  /(?:^|[/_-])accessories(?:[\s_-]|$)|247-2000|247-\d{4}.*accessories|cowl|mount[\s_-]?tube|eyelid[\s_-]?cowl/i;

const ACCESSORY_ONLY_BODY_HINT =
  /\b(?:accessories|half\s+tube\s+cowl|full\s+tube\s+cowl|mount\s+tube|eyelid\s+cowl)\b/i;

const LUMINAIRE_FAMILY = /\b(FLC\d{3}|FRC\d{3}|FPL\d{3}|FTB\d{3}|FSC\d{3}|FMC\d{3})\b/i;
const LUMINAIRE_FAMILY_RE = /\b(FLC\d{3}|FRC\d{3}|FPL\d{3}|FTB\d{3}|FSC\d{3}|FMC\d{3})\b/gi;
const WEEF_CATALOG_RE = /\b(\d{3}-\d{4}(?:_us)?)\b/gi;

function safeString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function safeIdentityInput(input: SpecSheetIdentityInput): SafeSpecSheetIdentityInput {
  return {
    scheduleModel: safeString(input.scheduleModel),
    productName: typeof input.productName === "string" ? input.productName : "",
    specText: safeString(input.specText),
    specUrl: typeof input.specUrl === "string" ? input.specUrl : "",
  };
}

function luminaireFamilyTokens(...sources: Array<string | null | undefined>): Set<string> {
  const families = new Set<string>();
  for (const source of sources) {
    if (!source?.trim()) continue;
    LUMINAIRE_FAMILY_RE.lastIndex = 0;
    for (const match of source.matchAll(LUMINAIRE_FAMILY_RE)) {
      const family = match[1]?.toUpperCase();
      if (family) families.add(family);
    }
  }
  LUMINAIRE_FAMILY_RE.lastIndex = 0;
  return families;
}

function primaryLuminaireFamilyFromSpec(specText: string): string | null {
  const head = specText.slice(0, 800);
  const titleMatch = LUMINAIRE_FAMILY.exec(head);
  return titleMatch?.[1]?.toUpperCase() ?? null;
}

function weEfCatalogNumbers(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  WEEF_CATALOG_RE.lastIndex = 0;
  for (const match of text.matchAll(WEEF_CATALOG_RE)) {
    const catalog = match[1]?.toLowerCase();
    if (!catalog || seen.has(catalog)) continue;
    seen.add(catalog);
    out.push(catalog);
  }
  WEEF_CATALOG_RE.lastIndex = 0;
  return out;
}

function isWeEfFamilySpecSheet(specText: string): boolean {
  const head = specText.slice(0, 4000);
  return /\bWE-EF\b/i.test(head) && LUMINAIRE_FAMILY.test(head);
}

/** Reject WE-EF / luminaire family sheets for a different product line (FLC230 vs FLC220). */
export function isSiblingLuminaireFamilySpecSheet(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const specText = safeInput.specText.trim();
  if (!specText) return false;

  const scheduleFamilies = luminaireFamilyTokens(
    safeInput.productName,
    safeInput.scheduleModel,
    safeInput.productName ? "" : safeInput.scheduleModel
  );
  const primarySpecFamily = primaryLuminaireFamilyFromSpec(specText);
  if (scheduleFamilies.size > 0 && primarySpecFamily && !scheduleFamilies.has(primarySpecFamily)) {
    return true;
  }

  const scheduleCatalogs = weEfCatalogNumbers(safeInput.scheduleModel);
  if (scheduleCatalogs.length === 0 || !isWeEfFamilySpecSheet(specText)) {
    return false;
  }

  if (isExactCatalogOnManufacturerDocument(safeInput.scheduleModel, specText)) {
    return false;
  }

  const specCatalogs = weEfCatalogNumbers(specText.slice(0, 6000));
  const scheduleCatalog = scheduleCatalogs[0]!;
  const specHasScheduleCatalog = specCatalogs.some(
    (catalog) => catalog.replace(/_us$/i, "") === scheduleCatalog.replace(/_us$/i, "")
  );
  if (specHasScheduleCatalog) return false;

  if (
    primarySpecFamily &&
    scheduleFamilies.size > 0 &&
    scheduleFamilies.has(primarySpecFamily)
  ) {
    return false;
  }

  if (primarySpecFamily && scheduleFamilies.size > 0 && !scheduleFamilies.has(primarySpecFamily)) {
    return true;
  }

  return false;
}

/** True when PDF text shows a segment-style ordering guide for the main fixture. */
export function hasOrderingGuideSignals(text: string): boolean {
  const head = text.slice(0, 12_000);
  return (
    /\bEXAMPLE\s+SPECIFICATION\b/i.test(head) ||
    (/\bCABLE\s+TYPE\b/i.test(head) &&
      /\b(?:BEAM|FINISH|LUMENS|COLOUR|COLOR\s+TEMPERATURE)\b/i.test(head)) ||
    /\b4531\b/.test(head) ||
    /\b4532\b/.test(head) ||
    /\b450080\d{2}\b/i.test(head)
  );
}

/** Supplementary accessory sheets that reference the product family but are not ordering guides. */
export function isSupplementaryAccessorySpecSheet(text: string, url?: string | null): boolean {
  const lowerUrl = (url ?? "").toLowerCase();
  if (ACCESSORY_SPEC_URL_HINT.test(lowerUrl)) return true;

  const head = text.slice(0, 4000);
  if (/fullspecsheet/i.test(lowerUrl) && /\bSpecification\s+Sheet\b/i.test(head)) return false;
  if (isWeEfFamilySpecSheet(text)) return false;
  if (!ACCESSORY_ONLY_BODY_HINT.test(head)) return false;

  return !hasOrderingGuideSignals(text);
}

const MIN_USABLE_SPEC_TEXT_CHARS = 40;

/** Reject blank PDFs and HTML error bodies masquerading as OEM evidence. */
export function hasUsableSpecSheetText(
  source: Pick<FetchedSource, "fetchStatus" | "mimeType" | "pdfText" | "text" | "html"> | null | undefined
): boolean {
  if (!source || source.fetchStatus !== "ok") return false;

  const text = (source.pdfText ?? source.text ?? "").trim();
  if (text.length >= MIN_USABLE_SPEC_TEXT_CHARS) return true;
  if (text.length > 0 && hasOrderingGuideSignals(text)) return true;

  return false;
}

function isPlaceholderScheduleModel(model: string): boolean {
  return !sanitizeFixtureIdentifier(model);
}

function productNameTokensInSpec(
  productName: string,
  specText: string,
  specUrl?: string | null
): boolean {
  const haystack = `${specText} ${specUrl ?? ""}`.toLowerCase();
  const words = productName
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ""))
    .filter((word) => word.length >= 4);
  if (words.length === 0) return false;

  const slug = words.join("-");
  if (slug.length >= 4 && haystack.includes(slug)) return true;

  const matched = words.filter((word) => haystack.includes(word));
  if (words.length === 1) return matched.length === 1;
  return matched.length >= 2;
}

function catalogModelMatchesSpec(
  scheduleModel: string,
  productName: string | undefined,
  specText: string,
  specUrl?: string | null
): boolean {
  const compact = catalogCompactKey(scheduleModel);
  if (compact.length < 5) return false;
  const hay = `${specText} ${specUrl ?? ""}`.toLowerCase();
  const dashForm = scheduleModel.replace(/\s+/g, "").toLowerCase();
  if (dashForm.length >= 5 && hay.includes(dashForm)) return true;
  const weEfCatalogs = extractWeEfCatalogCodes(scheduleModel);
  if (weEfCatalogs.length > 0) {
    return weEfCatalogs.some((catalog) => weEfCatalogInSpecText(catalog, specText));
  }
  if (hay.includes(compact.toLowerCase().slice(0, Math.min(10, compact.length)))) return true;
  if (
    productName &&
    productNameTokensInSpec(productName, specText, specUrl) &&
    /\d{3,}/.test(scheduleModel) &&
    hay.includes(scheduleModel.match(/\d{3,4}/)?.[0] ?? "")
  ) {
    return true;
  }
  return false;
}

/** True when fetched spec text/URL plausibly documents this schedule fixture (not a sibling SKU). */
export function specSheetMatchesScheduleFixture(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const scheduleModel = safeInput.scheduleModel.trim();
  const specText = safeInput.specText.trim();
  const productName = safeInput.productName.trim();

  if (isPlaceholderScheduleModel(scheduleModel)) {
    if (productName && specText && productNameTokensInSpec(productName, specText, safeInput.specUrl)) {
      return true;
    }
    if (productName && !specText) {
      return acceptSpecSheetByUrlOnly(safeInput);
    }
    if (!productName) return acceptSpecSheetByUrlOnly(safeInput);
    return false;
  }

  if (!scheduleModel) return true;
  if (!specText) return acceptSpecSheetByUrlOnly(safeInput);

  if (isSiblingLuminaireFamilySpecSheet(safeInput)) return false;

  if (isExactCatalogOnManufacturerDocument(scheduleModel, specText)) return true;

  if (isWeEfFamilySpecSheet(specText)) {
    const scheduleFamilies = luminaireFamilyTokens(safeInput.productName, safeInput.scheduleModel);
    const primarySpecFamily = primaryLuminaireFamilyFromSpec(specText);
    if (scheduleFamilies.size > 0 && primarySpecFamily && scheduleFamilies.has(primarySpecFamily)) {
      const scheduleCatalogs = extractWeEfCatalogCodes(safeInput.scheduleModel);
      if (scheduleCatalogs.length === 0) return true;
      return scheduleCatalogs.some((catalog) => weEfCatalogInSpecText(catalog, specText));
    }
    return false;
  }

  if (catalogModelMatchesSpec(scheduleModel, productName || undefined, specText, safeInput.specUrl)) {
    return true;
  }

  if (isSupplementaryAccessorySpecSheet(specText, safeInput.specUrl)) return false;

  const compact = catalogCompactKey(scheduleModel);
  if (compact.startsWith("4531") && isLightProjectsMiniSchedule(safeInput)) {
    return lightProjectsMiniSpecMatches(safeInput);
  }
  if (compact.startsWith("4532") && isLightProjectsSpotBigSchedule(safeInput)) {
    return lightProjectsSpotBigSpecMatches(safeInput);
  }
  if (/^45008/.test(compact)) {
    return lightProjectsLedstar1SpecMatches(safeInput);
  }

  const tokenMatch = matchScheduleConfigTokensOnDocument(scheduleModel, [safeInput.specUrl], specText);
  if (tokenMatch.matchedCount >= 3) return true;

  const url = safeInput.specUrl.toLowerCase();
  if (compact.length >= 8 && url.includes(compact.slice(0, Math.min(12, compact.length)).toLowerCase())) {
    return true;
  }

  return tokenMatch.matchedCount >= 2;
}

/** Prudential slug URLs like /downloads/specs/{compact-model}.pdf are guesses and usually 404. */
export function isFabricatedPruliteSpecUrl(
  url: string | null | undefined,
  scheduleModel?: string | null
): boolean {
  const lower = safeString(url).toLowerCase();
  if (!/prulite\.com|prudentiallighting\.com/i.test(lower)) return false;
  if (!/\/downloads\/specs\//i.test(lower)) return false;
  const compact = catalogCompactKey(scheduleModel ?? "").toLowerCase();
  if (compact.length < 8) return false;
  const fileName = lower.split("/").pop()?.replace(/\.pdf(?:\?.*)?$/i, "") ?? "";
  if (fileName === compact) return true;
  const scheduleCompact = (scheduleModel ?? "").trim().replace(/\s+/g, "").toLowerCase();
  return scheduleCompact.length >= 8 && fileName.includes(scheduleCompact.slice(0, 12));
}

function acceptSpecSheetByUrlOnly(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const url = safeInput.specUrl.toLowerCase();
  if (!url || isSupplementaryAccessorySpecSheet("", url)) return false;
  if (!isLikelySpecDocumentUrl(url)) {
    return false;
  }
  if (isFabricatedPruliteSpecUrl(url, safeInput.scheduleModel)) return false;

  const scheduleModel = safeInput.scheduleModel.trim().replace(/\s+/g, "").toLowerCase();
  if (scheduleModel && scheduleModel !== "n/a" && url.includes(scheduleModel)) {
    return true;
  }

  const scheduleFamilies = luminaireFamilyTokens(safeInput.productName, safeInput.scheduleModel);
  if (scheduleFamilies.size > 0 && /api\.we-ef\.com|we-ef\.com/i.test(url)) {
    const urlFamilies = luminaireFamilyTokens(url);
    if (urlFamilies.size > 0) {
      for (const family of urlFamilies) {
        if (!scheduleFamilies.has(family)) return false;
      }
      return true;
    }
    for (const family of scheduleFamilies) {
      if (url.includes(family.toLowerCase())) return true;
    }
    return false;
  }

  const compact = catalogCompactKey(safeInput.scheduleModel);
  const compactLower = compact.toLowerCase();
  if (compact.startsWith("4531") && isLightProjectsMiniSchedule(input)) {
    return /4531/.test(url) || /lp-ms/i.test(url);
  }
  if (compact.startsWith("4532") && isLightProjectsSpotBigSchedule(input)) {
    return /4532/.test(url) || /lp-sb/i.test(url);
  }
  if (/^45008/.test(compact)) {
    return /45008|ledstar1/i.test(url);
  }

  if (compact.length >= 8 && url.includes(compactLower.slice(0, Math.min(12, compact.length)))) {
    return true;
  }

  const product = safeInput.productName.trim();
  if (product && productNameTokensInSpec(product, "", url)) return true;

  return false;
}

function isLightProjectsMiniSchedule(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const context = `${safeInput.productName} ${safeInput.scheduleModel}`.toLowerCase();
  return /mini\s*spot|minispot|led\s*star\s*mini/i.test(context) || catalogCompactKey(safeInput.scheduleModel).startsWith("4531");
}

function isLightProjectsSpotBigSchedule(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const context = `${safeInput.productName} ${safeInput.scheduleModel}`.toLowerCase();
  return /spot\s*big|spotbig/i.test(context) || catalogCompactKey(safeInput.scheduleModel).startsWith("4532");
}

function lightProjectsMiniSpecMatches(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const head = safeInput.specText.slice(0, 3000);
  const url = safeInput.specUrl.toLowerCase();

  if (isSupplementaryAccessorySpecSheet(safeInput.specText, url)) return false;

  if (/ledstar1_spot|45008000|45008030/i.test(url) && !/4531|lp-ms/i.test(url)) {
    return false;
  }

  const wrongFamily =
    /\b450080\d{2}\b/i.test(head) ||
    /\bLEDSTAR1\b/i.test(head) ||
    /LEDSTAR1\s+(?:MK\d+\s+)?SPOT/i.test(head);
  const urlProvesFamily = /lp-ms/i.test(url) || /4531/.test(url);
  const rightFamily =
    /\b4531\b/i.test(head) ||
    /MINI\s*SPOT/i.test(head) ||
    urlProvesFamily ||
    (/LEDSTAR\s+MINI/i.test(head) && hasOrderingGuideSignals(safeInput.specText));

  if (wrongFamily && !rightFamily) return false;
  if (rightFamily) {
    if (urlProvesFamily) return true;
    return hasOrderingGuideSignals(safeInput.specText);
  }

  return urlProvesFamily;
}

function lightProjectsSpotBigSpecMatches(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const head = safeInput.specText.slice(0, 3000);
  const url = safeInput.specUrl.toLowerCase();

  if (/ledstar1_spot|45008000|lp-ms/i.test(url) && !/4532|lp-sb/i.test(url)) {
    return false;
  }

  const wrongFamily = /\b450080\d{2}\b/i.test(head) || /\bLEDSTAR1\b/i.test(head);
  const rightFamily = /\b4532\b/i.test(head) || /SPOT\s*BIG/i.test(head) || /lp-sb/i.test(url);

  if (wrongFamily && !rightFamily) return false;
  if (rightFamily) return true;

  return /4532/.test(url) || /lp-sb/i.test(url);
}

function lightProjectsLedstar1SpecMatches(input: SpecSheetIdentityInput): boolean {
  const safeInput = safeIdentityInput(input);
  const head = safeInput.specText.slice(0, 3000);
  const url = safeInput.specUrl.toLowerCase();

  if (/lp-ms|4531/i.test(url) && !/45008|ledstar1/i.test(url)) return false;

  const wrongFamily = /\b4531\b/i.test(head) && /MINI/i.test(head);
  const rightFamily = /\b450080\d{2}\b/i.test(head) || /LEDSTAR1/i.test(head);

  if (wrongFamily && !rightFamily) return false;
  return rightFamily || /45008|ledstar1/i.test(url);
}

/** Rank direct Light Projects PDF guesses — model-specific URLs before sibling-family sheets. */
export function scoreLightProjectsSpecUrlForSchedule(
  url: string | null | undefined,
  scheduleModel?: string | null,
  productName?: string | null
): number {
  const lower = safeString(url).toLowerCase();
  const compact = scheduleModel ? catalogCompactKey(scheduleModel).toLowerCase() : "";
  let score = 0;

  if (compact.length >= 8) {
    if (lower.includes(compact.slice(0, 12))) score += 120;
    else if (lower.includes(compact.slice(0, 8))) score += 100;
  }

  const context = `${productName ?? ""} ${scheduleModel ?? ""}`.toLowerCase();
  if (compact.startsWith("4531") || /mini\s*spot|minispot|led\s*star\s*mini/i.test(context)) {
    if (/lp-ms/i.test(lower)) score += 85;
    if (/4531/.test(lower)) score += 90;
    if (/ledstar1|45008000|45008030/i.test(lower)) score -= 100;
    if (/accessories|247-2000|cowl|mount[\s_-]?tube|eyelid/i.test(lower)) score -= 150;
  }
  if (compact.startsWith("4532") || /spot\s*big|spotbig/i.test(context)) {
    if (/lp-sb/i.test(lower)) score += 85;
    if (/4532/.test(lower)) score += 90;
    if (/ledstar1|lp-ms|45008000/i.test(lower)) score -= 100;
  }
  if (/product-ranges/i.test(lower)) score += 40;
  if (/\.pdf(?:\?|#|$)/i.test(lower)) score += 20;

  return score;
}

export function rankLightProjectsDirectUrlGuesses(
  urls: readonly string[],
  productName?: string | null,
  model?: string | null
): string[] {
  return [...urls].sort(
    (a, b) =>
      scoreLightProjectsSpecUrlForSchedule(b, model, productName) -
      scoreLightProjectsSpecUrlForSchedule(a, model, productName)
  );
}
