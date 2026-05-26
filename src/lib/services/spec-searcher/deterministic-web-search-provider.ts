import {
  allowedDomainsForBrand,
  hostnameFromUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { rankManufacturerProductUrlCandidates } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import { fixtureProductName } from "@/lib/services/spec-searcher/fixture-intake-context";
import { resolveManufacturer } from "@/lib/services/spec-searcher/manufacturer-resolver";
import { planSearchQueries } from "@/lib/services/spec-searcher/query-planner";
import { guessResultSourceType } from "@/lib/services/spec-searcher/result-ranker";
import type {
  SearchResult,
  SpecSearchInput,
  WebSearchProvider,
} from "@/lib/services/spec-searcher/types";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";

function toSearchResult(url: string, index: number, snippet: string): SearchResult | null {
  try {
    const domain = hostnameFromUrl(url)?.replace(/^www\./, "") ?? "";
    if (!domain) return null;
    const sourceTypeGuess = guessResultSourceType(url, snippet);
    return {
      title: decodeURIComponent(url.split("/").pop() ?? "OEM source").replace(/[-_+]/g, " "),
      url,
      snippet,
      domain,
      rank: index + 1,
      sourceTypeGuess,
      confidence: sourceTypeGuess === "manufacturer_pdf" ? 0.88 : 0.76,
    };
  } catch {
    return null;
  }
}

function buildOfficialSite(
  resolution: ReturnType<typeof resolveManufacturer>
): OfficialManufacturerSite | null {
  if (!resolution.domain) return null;
  const officialDomain = resolution.domain.replace(/^www\./, "");
  return {
    manufacturer: resolution.manufacturer,
    officialDomain,
    allowedDomains: allowedDomainsForBrand(resolution.manufacturer, officialDomain),
    confidence: resolution.confidence,
  };
}

/** OEM sitemap / site-search provider for spec searcher (no third-party search API). */
export function createDeterministicWebSearchProvider(
  fixtures: SpecSearchInput[]
): WebSearchProvider {
  const queryResults = new Map<string, SearchResult[]>();
  let preloadPromise: Promise<void> | null = null;

  async function preload() {
    for (const fixture of fixtures) {
      const resolution = resolveManufacturer(fixture);
      const site = buildOfficialSite(resolution);
      if (!site) continue;

      const model = fixture.modelNumberRaw?.trim() ?? "";
      const description = fixture.description?.trim() ?? "";
      const productName = fixtureProductName(fixture) ?? (description || null);
      if (!model && !description && !productName) continue;

      const line = {
        tag: fixture.tag ?? "",
        manufacturer: fixture.manufacturerRaw ?? resolution.manufacturer,
        model,
        catalogNumber: model || null,
        productName,
        description: description || productName,
        scheduleDescription: description || productName,
      };

      let urls: string[] = [];
      try {
        urls = await rankManufacturerProductUrlCandidates(line, site);
      } catch {
        urls = [];
      }

      const snippet = [resolution.manufacturer, model || description].filter(Boolean).join(" ");
      const results = urls
        .slice(0, 10)
        .map((url, index) => toSearchResult(url, index, snippet))
        .filter((result): result is SearchResult => result !== null);

      for (const query of planSearchQueries({
        fixture,
        manufacturerDomain: site.officialDomain,
      })) {
        if ((queryResults.get(query)?.length ?? 0) === 0) {
          queryResults.set(query, results);
        }
      }
    }
  }

  return {
    name: "deterministic-oem",
    async searchWeb(query: string) {
      if (!preloadPromise) preloadPromise = preload();
      await preloadPromise;
      return queryResults.get(query) ?? [];
    },
  };
}
