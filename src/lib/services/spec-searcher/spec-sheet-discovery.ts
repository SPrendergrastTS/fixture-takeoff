import {
  allowedDomainsForBrand,
  discoverSpecSheetPdfUrlFromHtml,
  isManufacturerHtmlErrorPage,
  isManufacturerSearchResultsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  extractProductLinksFromHtml,
  scoreProductUrlForTokens,
} from "@/lib/services/fixtureManufacturerDeterministicSearch.service";
import type { FetchedSource } from "@/lib/services/spec-searcher/types";

function isErrorHtmlSource(fetched: FetchedSource): boolean {
  return (
    fetched.fetchStatus === "ok" &&
    fetched.mimeType === "text/html" &&
    isManufacturerHtmlErrorPage(fetched.html ?? fetched.text ?? "")
  );
}

export async function enrichSourceWithDiscoveredSpecSheet(input: {
  fetched: FetchedSource;
  manufacturer: string;
  manufacturerDomain?: string | null;
  rankTokens?: readonly string[];
  productName?: string | null;
  fetchSource: (url: string) => Promise<FetchedSource>;
}): Promise<{
  source: FetchedSource;
  productPageUrl?: string;
  specSheetUrl?: string;
}> {
  const { fetched } = input;

  if (fetched.fetchStatus !== "ok") {
    return { source: fetched };
  }
  if (fetched.mimeType === "application/pdf" || !fetched.html?.trim()) {
    return { source: fetched };
  }

  const allowed = allowedDomainsForBrand(
    input.manufacturer,
    input.manufacturerDomain ?? fetched.domain
  );
  const tokens = input.rankTokens ?? [];
  const onSearchPage = isManufacturerSearchResultsUrl(fetched.url);

  const resolveFromHtml = async (
    html: string,
    pageUrl: string
  ): Promise<{
    source: FetchedSource;
    productPageUrl?: string;
    specSheetUrl?: string;
  } | null> => {
    const pdfUrl = discoverSpecSheetPdfUrlFromHtml(html, pageUrl, allowed);
    if (!pdfUrl) return null;

    const pdfFetched = await input.fetchSource(pdfUrl);
    if (pdfFetched.fetchStatus !== "ok") return null;

    return {
      source: pdfFetched,
      productPageUrl: pageUrl,
      specSheetUrl: pdfFetched.url,
    };
  };

  if (!onSearchPage) {
    const direct = await resolveFromHtml(fetched.html, fetched.url);
    if (direct) return direct;
    if (isErrorHtmlSource(fetched)) {
      return { source: fetched };
    }
    return { source: fetched, productPageUrl: fetched.url };
  }

  if (tokens.length > 0) {
    const links = extractProductLinksFromHtml(fetched.html, fetched.url, allowed)
      .filter((link) => !/\.pdf(?:\?|#|$)/i.test(link))
      .sort(
        (a, b) =>
          scoreProductUrlForTokens(b, tokens, input.productName) -
          scoreProductUrlForTokens(a, tokens, input.productName)
      );

    let bestProductPage: string | undefined;
    for (const link of links.slice(0, 10)) {
      const pageFetched = await input.fetchSource(link);
      if (pageFetched.fetchStatus !== "ok" || !pageFetched.html?.trim()) continue;

      const resolved = await resolveFromHtml(pageFetched.html, pageFetched.url);
      if (resolved) return resolved;

      if (isQualifyingProductPageUrl(pageFetched.url)) {
        bestProductPage = pageFetched.url;
      }
    }

    if (bestProductPage) {
      return { source: fetched, productPageUrl: bestProductPage };
    }
  }

  const searchPdf = await resolveFromHtml(fetched.html, fetched.url);
  if (searchPdf) return searchPdf;

  return { source: fetched };
}

function isQualifyingProductPageUrl(url: string): boolean {
  if (isManufacturerSearchResultsUrl(url)) return false;
  if (/\.pdf(?:\?|#|$)/i.test(url)) return false;
  return true;
}
