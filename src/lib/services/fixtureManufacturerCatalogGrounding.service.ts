/**
 * Brand-agnostic catalog grounding: does an OEM URL + document text actually
 * support THIS schedule row's order code (including spaced / segmented formats)?
 *
 * Used by proof capture, cross-fixture rescue, and Phase D verification so we
 * never treat "a PDF from the same manufacturer" as a match for a different SKU.
 */

import { isHeadlessOemDiscovery } from "@/lib/services/fixtureManufacturerHeadlessDiscovery";
import {
  catalogModelsFuzzyEquivalent,
  coerceManufacturerSearchDocumentUrls,
  fetchDocumentWithCap,
  isConfiguredCatalogOnManufacturerDocument,
  isExactCatalogOnManufacturerDocument,
  isLikelySpecDocumentUrl,
  matchScheduleConfigTokensOnDocument,
  normalizeManufacturerCatalogUrl,
  oemProductUrlPlausible,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import type { OpenAiFixtureManufacturerSearch } from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

export type CatalogGroundingInput = {
  scheduleModel: string;
  resolvedModel?: string | null;
  urls: ReadonlyArray<string | null | undefined>;
  textSources?: ReadonlyArray<string | null | undefined>;
};

/** True when URLs and/or document text ground the schedule or resolved catalog code. */
export function catalogDocumentGroundsFixture(input: CatalogGroundingInput): boolean {
  const schedule = input.scheduleModel.trim();
  const resolved = input.resolvedModel?.trim() || null;
  const urls = input.urls.filter(Boolean) as string[];
  const texts = (input.textSources ?? []).filter(Boolean) as string[];

  if (!schedule && !resolved) return false;

  const tryModel = (model: string): boolean => {
    if (!model) return false;
    if (isConfiguredCatalogOnManufacturerDocument(model, urls, ...texts)) return true;
    if (isExactCatalogOnManufacturerDocument(model, ...texts, ...urls)) return true;
    const tokenMatch = matchScheduleConfigTokensOnDocument(model, urls, ...texts);
    return tokenMatch.matched;
  };

  if (schedule && tryModel(schedule)) return true;
  if (resolved && tryModel(resolved)) return true;
  if (
    schedule &&
    resolved &&
    catalogModelsFuzzyEquivalent(schedule, resolved) &&
    tryModel(resolved)
  ) {
    return true;
  }
  return false;
}

export function catalogGroundingForLine(input: {
  line: Pick<FixtureScheduleLineDraft, "model" | "catalogNumber">;
  resolvedModel?: string | null;
  urls: ReadonlyArray<string | null | undefined>;
  textSources?: ReadonlyArray<string | null | undefined>;
}): boolean {
  const scheduleModel = scheduleModelNumber(input.line) ?? "";
  return catalogDocumentGroundsFixture({
    scheduleModel,
    resolvedModel: input.resolvedModel,
    urls: input.urls,
    textSources: input.textSources,
  });
}

/** Snapshot row identity so concurrent enrichment cannot mutate tag/model mid-proof. */
export function snapshotLineForProofCapture<
  T extends Pick<
    FixtureScheduleLineDraft,
    | "tag"
    | "manufacturer"
    | "model"
    | "catalogNumber"
    | "productName"
    | "description"
    | "lampType"
    | "wattage"
    | "load"
    | "wattsPerFoot"
    | "voltage"
    | "mounting"
    | "dimming"
    | "colorTemp"
    | "lumens"
    | "driver"
    | "roomOrArea"
    | "remarks"
    | "extraFields"
    | "scheduleImageStoredFileId"
    | "scheduleImageStoredFileIds"
  >,
>(line: T): T {
  return {
    ...line,
    tag: line.tag.trim(),
    model: scheduleModelNumber(line) ?? line.model,
    extraFields: line.extraFields ? { ...line.extraFields } : line.extraFields,
    scheduleImageStoredFileIds: line.scheduleImageStoredFileIds
      ? [...line.scheduleImageStoredFileIds]
      : line.scheduleImageStoredFileIds,
  };
}

/**
 * Drop search URLs that do not resolve (404, DNS, etc.). Keeps bot-blocked URLs
 * so the UI can explain manual paste — but they are not treated as reachable proof.
 */
export async function sanitizeReachableSearchUrls(
  search: OpenAiFixtureManufacturerSearch,
  options?: {
    preserveBlockedUrls?: boolean;
    productName?: string | null;
    scheduleModel?: string | null;
    manufacturer?: string | null;
  }
): Promise<{
  search: OpenAiFixtureManufacturerSearch;
  dropped: string[];
  blocked: string[];
}> {
  const preserveBlockedUrls =
    options?.preserveBlockedUrls ??
    search.notes?.toLowerCase().includes("user-provided") ??
    isHeadlessOemDiscovery(search) ??
    false;
  const urlContext = {
    productName: options?.productName ?? search.filledFields?.productName ?? null,
    scheduleModel: options?.scheduleModel ?? search.filledFields?.model ?? null,
  };
  const coerced = coerceManufacturerSearchDocumentUrls(search);
  const dropped: string[] = [];
  const blocked: string[] = [];
  let productPageUrl = coerced.productPageUrl;

  const rejectFamilyMismatch = (safe: string): boolean => {
    if (!oemProductUrlPlausible(safe, urlContext)) {
      dropped.push(safe);
      return true;
    }
    return false;
  };

  const check = async (url: string | null | undefined): Promise<string | null> => {
    const safe = normalizeManufacturerCatalogUrl(url ?? "");
    if (!safe) return null;
    if (rejectFamilyMismatch(safe)) return null;
    const fetched = await fetchDocumentWithCap(safe);
    if (fetched.kind === "error") {
      dropped.push(safe);
      return null;
    }
    if (fetched.kind === "blocked") {
      blocked.push(safe);
      if (preserveBlockedUrls) return safe;
      return null;
    }
    return fetched.finalUrl || safe;
  };

  const checkSpec = async (url: string | null | undefined): Promise<string | null> => {
    const safe = normalizeManufacturerCatalogUrl(url ?? "");
    if (!safe) return null;
    if (rejectFamilyMismatch(safe)) return null;
    const fetched = await fetchDocumentWithCap(safe);
    if (fetched.kind === "error") {
      dropped.push(safe);
      return null;
    }
    if (fetched.kind === "blocked") {
      blocked.push(safe);
      if (preserveBlockedUrls) return safe;
      return null;
    }
    const finalUrl = fetched.finalUrl || safe;
    if (fetched.kind === "pdf" || isLikelySpecDocumentUrl(finalUrl)) {
      return finalUrl;
    }
    if (fetched.kind === "html" && !productPageUrl) {
      productPageUrl = finalUrl;
    }
    return null;
  };

  const [checkedProductPageUrl, specSheetUrl, productImageUrl] = await Promise.all([
    check(coerced.productPageUrl),
    checkSpec(coerced.specSheetUrl),
    check(coerced.productImageUrl),
  ]);

  productPageUrl = checkedProductPageUrl ?? productPageUrl;

  return {
    search: {
      ...coerced,
      productPageUrl,
      specSheetUrl,
      productImageUrl,
      modelMatchOnPage: false,
      notes: [
        coerced.notes,
        dropped.length > 0
          ? `Agent dropped unreachable or mismatched URL(s): ${dropped.slice(0, 2).join(", ")}${dropped.length > 2 ? "…" : ""}`
          : null,
        blocked.length > 0 && !preserveBlockedUrls
          ? `Agent could not verify OEM URL(s) — site blocked automated access (${blocked.slice(0, 1).join("")}). Paste the correct link manually.`
          : null,
      ]
        .filter(Boolean)
        .join(" — ")
        .slice(0, 500) || coerced.notes,
    },
    dropped,
    blocked,
  };
}
