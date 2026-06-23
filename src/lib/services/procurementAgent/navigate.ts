/**
 * Navigation actions — find product pages and spec PDFs on OEM sites.
 */

import { acuityHeadlessSearchFromLine } from "@/lib/services/fixtureManufacturerAcuityHeadlessSearch.service";
import { deterministicManufacturerProductSearch } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { browseProductPageHeadless } from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import { configureAndCaptureSpec } from "@/lib/services/fixtureManufacturerConfigurator.service";
import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import {
  materializeUrlTemplate,
  type UrlTemplate,
} from "@/lib/services/fixtureManufacturerUrlTemplate.service";
import { bestSitemapMatch } from "@/lib/services/fixtureManufacturerBrandSitemap.service";
import {
  hasManufacturerSpecSheetUrl,
  pickPrimaryDocumentUrl,
  ensureManufacturerSearchHasSpecSheet,
  searchFixtureOnManufacturerSite,
  searchFixtureOnManufacturerSiteWithRetry,
  type BrandSearchAnchor,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import {
  productNameSearchQueries,
  safeHttpsUrl,
  scheduleModelHasPlaceholder,
} from "@/lib/services/fixtureManufacturerWeb.service";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import {
  awaitBrandSitemap,
  type BrandBatchContext,
} from "@/lib/services/procurementAgent/batchSetup";
import type {
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import type { ProcurementAction } from "@/schemas/procurementAgent";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

export function pickBestSearch(
  current: OpenAiFixtureManufacturerSearch | null,
  next: OpenAiFixtureManufacturerSearch | null
): OpenAiFixtureManufacturerSearch | null {
  if (!next) return current;
  if (!current) return next;
  if (hasManufacturerSpecSheetUrl(next) && !hasManufacturerSpecSheetUrl(current)) return next;
  if (hasManufacturerSpecSheetUrl(current) && !hasManufacturerSpecSheetUrl(next)) return current;
  const curPrimary = pickPrimaryDocumentUrl(current);
  const nextPrimary = pickPrimaryDocumentUrl(next);
  if (nextPrimary && !curPrimary) return next;
  if ((next.confidence ?? 0) > (current.confidence ?? 0)) return next;
  return current;
}

async function tryHeadlessSpecFromProductPage(
  search: OpenAiFixtureManufacturerSearch,
  site: OfficialManufacturerSite
): Promise<OpenAiFixtureManufacturerSearch> {
  const product = safeHttpsUrl(search.productPageUrl);
  if (!product || search.specSheetUrl?.trim()) return search;
  const browse = await browseProductPageHeadless({
    url: product,
    allowedDomains: site.allowedDomains,
  });
  if (browse.pdfUrl) {
    return { ...search, specSheetUrl: browse.pdfUrl, confidence: Math.max(search.confidence ?? 0, 0.88) };
  }
  return search;
}

function searchFromTemplate(
  line: FixtureScheduleLineDraft,
  site: OfficialManufacturerSite,
  template: UrlTemplate | null,
  kind: "product" | "spec"
): OpenAiFixtureManufacturerSearch | null {
  if (!template) return null;
  const model = scheduleModelNumber(line) ?? scheduleProductName(line) ?? "";
  if (!model.trim()) return null;
  const urls = materializeUrlTemplate(template, {
    model,
    productName: scheduleProductName(line),
    manufacturer: line.manufacturer,
  });
  const url = urls[0];
  if (!url) return null;
  return {
    officialManufacturerDomain: site.officialDomain,
    productPageUrl: kind === "product" ? url : null,
    specSheetUrl: kind === "spec" ? url : null,
    productImageUrl: null,
    confidence: 0.75,
    modelMatchOnPage: false,
    filledFields: {},
    notes: `Peer URL template (${kind}).`,
    rejectionReason: null,
  };
}

export async function runProcurementNavigateAction(input: {
  action: ProcurementAction;
  line: FixtureScheduleLineDraft;
  site: OfficialManufacturerSite;
  search: OpenAiFixtureManufacturerSearch | null;
  brandAnchor?: BrandSearchAnchor | null;
  organizationId?: string | null;
  batchContext?: BrandBatchContext | null;
  scratchpad?: BrandScratchpad | null;
}): Promise<OpenAiFixtureManufacturerSearch | null> {
  const { action, line, site } = input;
  const search = input.search;

  switch (action) {
    case "ai_web_search": {
      const ai = await searchFixtureOnManufacturerSiteWithRetry(
        line,
        site,
        input.brandAnchor,
        input.organizationId
      );
      return pickBestSearch(search, ai);
    }
    case "deterministic_search": {
      const det = await deterministicManufacturerProductSearch(line, site);
      return pickBestSearch(search, det);
    }
    case "product_name_search": {
      if (hasManufacturerSpecSheetUrl(search)) return search;
      const productName = scheduleProductName(line);
      if (!productName) return search;
      const nameLine: FixtureScheduleLineDraft = {
        ...line,
        model: scheduleModelHasPlaceholder(scheduleModelNumber(line) ?? "")
          ? undefined
          : line.model,
      };
      let best = search;
      for (const query of productNameSearchQueries(productName)) {
        const byName = await searchFixtureOnManufacturerSite(
          nameLine,
          site,
          input.brandAnchor,
          input.organizationId,
          {
            searchHint: `Find official product page and spec sheet PDF for "${query}" on site:${site.officialDomain}. Try site search, product index, and downloadable cut sheets.`,
          }
        );
        best = pickBestSearch(best, byName);
        if (hasManufacturerSpecSheetUrl(best)) return best;
      }
      return best;
    }
    case "brand_anchor_retry": {
      if (hasManufacturerSpecSheetUrl(search) || !input.brandAnchor) return search;
      const retry = await searchFixtureOnManufacturerSiteWithRetry(
        line,
        site,
        input.brandAnchor,
        input.organizationId
      );
      return pickBestSearch(search, retry);
    }
    case "acuity_headless_search": {
      const headless = await acuityHeadlessSearchFromLine({ line, site });
      return pickBestSearch(search, headless);
    }
    case "ensure_spec_from_product_page": {
      if (!search) return search;
      const withSpec = await ensureManufacturerSearchHasSpecSheet(search, site);
      if (withSpec.specSheetUrl?.trim()) return withSpec;
      return tryHeadlessSpecFromProductPage(withSpec, site);
    }
    case "headless_spec_browse": {
      if (!search?.productPageUrl?.trim()) return search;
      return tryHeadlessSpecFromProductPage(search, site);
    }
    case "llm_indexed_pdf_search": {
      const productUrl = search?.productPageUrl?.trim();
      if (!productUrl && !scheduleModelNumber(line)) return search;
      const resolved = await resolveSpecSheetViaLlmBrowse({
        url: productUrl ?? `https://${site.officialDomain}/`,
        manufacturer: line.manufacturer?.trim() ?? site.officialDomain,
        model: scheduleModelNumber(line),
        productName: scheduleProductName(line),
        allowedDomains: site.allowedDomains,
      });
      if (resolved.pdfFinalUrl) {
        const candidate: OpenAiFixtureManufacturerSearch = {
          officialManufacturerDomain: site.officialDomain,
          productPageUrl: productUrl ?? null,
          specSheetUrl: resolved.pdfFinalUrl,
          productImageUrl: null,
          confidence: 0.86,
          modelMatchOnPage: false,
          filledFields: {},
          notes: "LLM indexed PDF discovery.",
          rejectionReason: null,
        };
        return pickBestSearch(search, candidate);
      }
      return search;
    }
    case "peer_url_template": {
      const ctx = input.batchContext;
      if (!ctx) return search;
      for (const template of [ctx.specUrlTemplate, ctx.productUrlTemplate]) {
        const candidate = searchFromTemplate(line, site, template, template === ctx.specUrlTemplate ? "spec" : "product");
        if (candidate && pickPrimaryDocumentUrl(candidate)) {
          return pickBestSearch(search, candidate);
        }
      }
      return search;
    }
    case "sitemap_lookup": {
      if (input.batchContext) {
        await awaitBrandSitemap(input.batchContext);
      }
      const pad = input.scratchpad ?? input.batchContext?.scratchpad;
      if (!pad?.sitemap?.entries.length) return search;
      const hit = bestSitemapMatch(pad.sitemap, {
        productName: scheduleProductName(line),
        model: scheduleModelNumber(line),
      });
      if (hit?.entry.url) {
        const url = hit.entry.url;
        const candidate: OpenAiFixtureManufacturerSearch = {
          officialManufacturerDomain: site.officialDomain,
          productPageUrl: url,
          specSheetUrl: url.toLowerCase().endsWith(".pdf") ? url : null,
          productImageUrl: null,
          confidence: 0.78,
          modelMatchOnPage: false,
          filledFields: {},
          notes: "Sitemap index match.",
          rejectionReason: null,
        };
        return pickBestSearch(search, candidate);
      }
      return search;
    }
    case "configurator_pdf": {
      const productUrl = search?.productPageUrl?.trim();
      if (!productUrl || search?.specSheetUrl?.trim()) return search;
      const outcome = await configureAndCaptureSpec({
        url: productUrl,
        line,
        allowedDomains: site.allowedDomains,
        officialDomain: site.officialDomain,
      });
      if (!outcome.pdfUrl) return search;
      const candidate: OpenAiFixtureManufacturerSearch = {
        officialManufacturerDomain: site.officialDomain,
        productPageUrl: productUrl,
        specSheetUrl: outcome.pdfUrl,
        productImageUrl: search?.productImageUrl ?? null,
        confidence: Math.max(search?.confidence ?? 0, 0.9),
        modelMatchOnPage: search?.modelMatchOnPage ?? false,
        filledFields: search?.filledFields ?? {},
        notes: `Configurator PDF capture (${outcome.selectionsApplied}/${outcome.groupsDetected} selections).`,
        rejectionReason: null,
      };
      return pickBestSearch(search, candidate);
    }
    case "capture_proof":
    case "verify":
      return search;
    default:
      return search;
  }
}
