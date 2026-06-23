import type { SearchResult, SearchResultSourceTypeGuess } from "@/lib/services/spec-searcher/types";

const SOURCE_PRIORITY: Record<SearchResultSourceTypeGuess, number> = {
  manufacturer_pdf: 100,
  manufacturer_ordering_guide: 95,
  manufacturer_product_page: 85,
  distributor_page: 45,
  catalog_aggregator: 35,
  unknown: 20,
};

export function rankSearchResults(results: SearchResult[]): SearchResult[] {
  return [...results].sort((a, b) => {
    const scoreA = scoreResult(a);
    const scoreB = scoreResult(b);
    return scoreB - scoreA || a.rank - b.rank;
  });
}

function scoreResult(result: SearchResult): number {
  let score = SOURCE_PRIORITY[result.sourceTypeGuess] ?? 10;
  score += result.confidence * 20;
  const url = typeof result.url === "string" ? result.url : "";
  if (/spec|cut[\s-]?sheet|datasheet|submittal/i.test(url)) score += 10;
  if (/spectral|installation|brochure|test-report|lm-79/i.test(url)) score -= 40;
  if (/reseller|ebay|amazon|alibaba/i.test(url)) score -= 30;
  if (/[?&](?:search|s|q|query)=/i.test(url)) score -= 35;
  if (/\/search(?:\/|$|\?)/i.test(url)) score -= 35;
  return score;
}

export function guessResultSourceType(url: string, snippet: string): SearchResultSourceTypeGuess {
  const lower = `${url} ${snippet}`.toLowerCase();
  if (/\.pdf|spec_sheet|cut-sheet|datasheet/.test(lower)) return "manufacturer_pdf";
  if (/ordering guide|configurator|catalog number/.test(lower)) return "manufacturer_ordering_guide";
  if (/distributor|supply|wholesale|graybar|ced/.test(lower)) return "distributor_page";
  if (/products\/detail|product-page|\/products\//.test(lower)) return "manufacturer_product_page";
  if (/lightingcatalog|specifier|linecard/.test(lower)) return "catalog_aggregator";
  return "unknown";
}
