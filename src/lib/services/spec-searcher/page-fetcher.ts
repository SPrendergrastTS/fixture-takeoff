import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isLikelySpecDocumentUrl,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { extractTextFromPdfBytes } from "@/lib/services/fixtureSchedulePdf.service";
import type { FetchedSource, SearchResultSourceTypeGuess } from "@/lib/services/spec-searcher/types";

export async function fetchSearchResultSource(url: string): Promise<FetchedSource> {
  const safe = safeHttpsUrl(url);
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
        sourceType: guessSourceType(fetched.finalUrl, ""),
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
        sourceType: guessSourceType(finalUrl, pdfText),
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
      sourceType: guessSourceType(finalUrl, text),
    };
  } catch {
    return emptySource(safe, domain, fetchedAt, "error");
  }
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

function guessSourceType(url: string, text: string): SearchResultSourceTypeGuess {
  if (isLikelySpecDocumentUrl(url) || url.toLowerCase().endsWith(".pdf")) {
    if (/ordering guide|catalog number|how to order/i.test(text)) {
      return "manufacturer_ordering_guide";
    }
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
