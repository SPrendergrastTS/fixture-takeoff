import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isLikelySpecDocumentUrl,
  normalizeManufacturerCatalogUrl,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  discoverEvidenceViaHeadlessPreview,
  readManufacturerUrlHeadless,
  readSpecPdfViaProductPageHeadless,
} from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import { extractTextFromPdfBytes } from "@/lib/services/fixtureSchedulePdf.service";
import type { FetchedSource, SearchResultSourceTypeGuess } from "@/lib/services/spec-searcher/types";

export async function fetchSearchResultSource(url: string): Promise<FetchedSource> {
  const safe = normalizeManufacturerCatalogUrl(url) ?? safeHttpsUrl(url);
  const fetchedAt = new Date().toISOString();

  if (!safe) {
    return emptySource(url, "", fetchedAt, "error");
  }

  const domain = hostnameFromUrl(safe) ?? "";

  try {
    const fetched = await fetchDocumentWithCap(safe);

    if (fetched.kind === "blocked") {
      return {
        url: safe,
        domain,
        title: "",
        mimeType: "text/html",
        text: "",
        fetchedAt,
        fetchStatus: "blocked",
        sourceType: guessSourceType(fetched.finalUrl, "", "text/html"),
      };
    }

    if (fetched.kind === "error") {
      return emptySource(safe, domain, fetchedAt, "error");
    }

    if (fetched.kind === "pdf") {
      const pdfText = await extractTextFromPdfBytes(new Uint8Array(fetched.bytes));
      const finalUrl = fetched.finalUrl;
      return {
        url: finalUrl,
        domain: hostnameFromUrl(finalUrl) ?? domain,
        title: "",
        mimeType: "application/pdf",
        text: pdfText.slice(0, 120_000),
        pdfText,
        fetchedAt,
        fetchStatus: "ok",
        sourceType: guessSourceType(finalUrl, pdfText, "application/pdf"),
      };
    }

    const html = fetched.html;
    const text = stripHtml(html);
    const finalUrl = fetched.finalUrl;
    return {
      url: finalUrl,
      domain: hostnameFromUrl(finalUrl) ?? domain,
      title: extractTitle(html),
      mimeType: "text/html",
      text: text.slice(0, 120_000),
      html: html.slice(0, 120_000),
      fetchedAt,
      fetchStatus: "ok",
      sourceType: guessSourceType(finalUrl, text, "text/html"),
    };
  } catch {
    return emptySource(safe, domain, fetchedAt, "error");
  }
}

/** Fetch OEM source; when HTTP is bot-blocked, retry direct spec PDFs via headless Chromium. */
export type OfficialSourceFetchBudget = {
  remainingHeadlessPdfAttempts: number;
};

export async function fetchOfficialSearchResultSource(
  url: string,
  allowedDomains: readonly string[] = [],
  budget?: OfficialSourceFetchBudget
): Promise<FetchedSource> {
  const fetched = await fetchSearchResultSource(url);
  if (fetched.fetchStatus === "ok") return fetched;
  if (allowedDomains.length === 0) return fetched;
  if (!budget || budget.remainingHeadlessPdfAttempts <= 0) return fetched;
  if (fetched.fetchStatus !== "blocked" && fetched.fetchStatus !== "error") return fetched;

  const safe = safeHttpsUrl(url);
  if (!safe) return fetched;
  const lower = safe.toLowerCase();
  const isDirectPdf =
    isLikelySpecDocumentUrl(safe) ||
    lower.includes("/getasset/") ||
    /\.pdf(?:\?|#|$)/i.test(lower) ||
    lower.includes("/downloads/specs/");
  const isProductPage =
    (/product-ranges|\/products\/|\/product\/|\/group_/i.test(lower) ||
      (lower.includes("linealight.com") && /\/en\//i.test(lower))) &&
    !isDirectPdf;
  if (!isDirectPdf && !isProductPage) return fetched;

  budget.remainingHeadlessPdfAttempts -= 1;

  if (isDirectPdf) {
    const headless = await readManufacturerUrlHeadless({ url: safe, allowedDomains });
    if (headless.kind === "pdf") {
      try {
        const pdfText = await extractTextFromPdfBytes(new Uint8Array(headless.bytes));
        const finalUrl = headless.finalUrl;
        return {
          url: finalUrl,
          domain: hostnameFromUrl(finalUrl) ?? fetched.domain,
          title: "",
          mimeType: "application/pdf",
          text: pdfText.slice(0, 120_000),
          pdfText,
          fetchedAt: fetched.fetchedAt,
          fetchStatus: "ok",
          sourceType: guessSourceType(finalUrl, pdfText, "application/pdf"),
        };
      } catch {
        return fetched;
      }
    }

    const productPageUrl = guessProductPageForDirectSpecPdf(safe);
    if (productPageUrl && budget.remainingHeadlessPdfAttempts > 0) {
      budget.remainingHeadlessPdfAttempts -= 1;
      const sessionPdf = await readSpecPdfViaProductPageHeadless({
        productPageUrl,
        specSheetUrl: safe,
        allowedDomains,
      });
      if (sessionPdf.kind === "pdf") {
        try {
          const pdfText = await extractTextFromPdfBytes(new Uint8Array(sessionPdf.bytes));
          const finalUrl = sessionPdf.finalUrl;
          return {
            url: finalUrl,
            domain: hostnameFromUrl(finalUrl) ?? fetched.domain,
            title: "",
            mimeType: "application/pdf",
            text: pdfText.slice(0, 120_000),
            pdfText,
            fetchedAt: fetched.fetchedAt,
            fetchStatus: "ok",
            sourceType: guessSourceType(finalUrl, pdfText, "application/pdf"),
          };
        } catch {
          return fetched;
        }
      }
    }

    return fetched;
  }

  const preview = await discoverEvidenceViaHeadlessPreview({
    url: safe,
    allowedDomains,
  });
  if (preview?.kind === "spec_pdf" && preview.pdfUrl && preview.pdfBytes?.length) {
    try {
      const pdfText = await extractTextFromPdfBytes(new Uint8Array(preview.pdfBytes));
      return {
        url: preview.pdfUrl,
        domain: hostnameFromUrl(preview.pdfUrl) ?? fetched.domain,
        title: "",
        mimeType: "application/pdf",
        text: pdfText.slice(0, 120_000),
        pdfText,
        fetchedAt: fetched.fetchedAt,
        fetchStatus: "ok",
        sourceType: guessSourceType(preview.pdfUrl, pdfText, "application/pdf"),
      };
    } catch {
      return fetched;
    }
  }

  return fetched;
}

export async function buildFetchedPdfSource(url: string, bytes: Buffer): Promise<FetchedSource> {
  const safe = safeHttpsUrl(url) ?? url;
  const pdfText = await extractTextFromPdfBytes(new Uint8Array(bytes));
  return {
    url: safe,
    domain: hostnameFromUrl(safe) ?? "",
    title: "",
    mimeType: "application/pdf",
    text: pdfText.slice(0, 120_000),
    pdfText,
    fetchedAt: new Date().toISOString(),
    fetchStatus: "ok",
    sourceType: guessSourceType(safe, pdfText, "application/pdf"),
  };
}

/** Product page to warm session cookies before downloading a direct spec PDF URL. */
function guessProductPageForDirectSpecPdf(specPdfUrl: string): string | null {
  let origin: string;
  try {
    origin = new URL(specPdfUrl).origin;
  } catch {
    return null;
  }
  const lower = specPdfUrl.toLowerCase();
  if (/lp-ms|4531|mini-spot|mini_spot/.test(lower)) {
    return `${origin}/product-ranges/light-projects/light-projects-mini-spot/`;
  }
  if (/lp-sb|4532|spot-big|spot_big/.test(lower)) {
    return `${origin}/product-ranges/light-projects/light-projects-spot-big/`;
  }
  if (/designlightprojects\.co\.uk\/downloads\/specs\//.test(lower)) {
    return `${origin}/product-ranges/light-projects/light-projects-mini-spot/`;
  }
  if (/api\.we-ef\.com/.test(lower)) {
    return "https://www.we-ef.com/";
  }
  return null;
}

function emptySource(
  url: string,
  domain: string,
  fetchedAt: string,
  status: FetchedSource["fetchStatus"]
): FetchedSource {
  return {
    url,
    domain,
    title: "",
    mimeType: "text/plain",
    text: "",
    fetchedAt,
    fetchStatus: status,
    sourceType: "unknown",
  };
}

function guessSourceType(
  url: string,
  text: string,
  mimeType: string
): SearchResultSourceTypeGuess {
  if (mimeType === "application/pdf") {
    if (/ordering guide|catalog number|how to order/i.test(text)) {
      return "manufacturer_ordering_guide";
    }
    return "manufacturer_pdf";
  }
  if (isLikelySpecDocumentUrl(url) && url.toLowerCase().endsWith(".pdf")) {
    return "manufacturer_pdf";
  }
  if (/distributor|supply|wholesale|graybar|ced/i.test(url)) return "distributor_page";
  if (/product|detail|family|series/i.test(url)) return "manufacturer_product_page";
  return "unknown";
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(html: string): string {
  const match = /<title[^>]*>([^<]+)<\/title>/i.exec(html);
  return match?.[1]?.trim() ?? "";
}

/** Alias for PDF-only fetch path. */
export const fetchPdfSource = fetchSearchResultSource;
