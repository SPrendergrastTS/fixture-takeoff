import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isManufacturerHtmlErrorPage,
  isLikelySpecDocumentUrl,
  isPdfBuffer,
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

const execFileAsync = promisify(execFile);
const MAX_CURL_HTML_BYTES = 800_000;
const MAX_CURL_SPEC_PDF_BYTES = 8 * 1024 * 1024;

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
      const curlFetched = await fetchSearchResultSourceWithSystemCurl(safe, domain, fetchedAt);
      if (curlFetched) return curlFetched;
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
      html: html.slice(0, MAX_CURL_HTML_BYTES),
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
  const allowedHost = hostnameFromUrl(safe);
  const isAllowedFlatManufacturerPage =
    allowedHost !== null &&
    isAllowedManufacturerHost(allowedHost, allowedDomains) &&
    !isDirectPdf &&
    !/\.[a-z0-9]{2,5}(?:\?|#|$)/i.test(new URL(safe).pathname);
  const isProductPage =
    (/product-ranges|\/products\/|\/product\/|\/group_/i.test(lower) ||
      (lower.includes("linealight.com") && /\/en\//i.test(lower)) ||
      isAllowedFlatManufacturerPage) &&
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

async function fetchSearchResultSourceWithSystemCurl(
  url: string,
  domain: string,
  fetchedAt: string
): Promise<FetchedSource | null> {
  if (process.platform !== "win32") return null;

  const dir = await mkdtemp(path.join(os.tmpdir(), "takeoff-fetch-"));
  const target = path.join(dir, "source.bin");
  const marker = "__TAKEOFF_CURL_META__";
  try {
    const { stdout } = await execFileAsync(
      "curl.exe",
      [
        "--ssl-no-revoke",
        "-L",
        "--max-time",
        "45",
        "-H",
        "Accept: application/pdf,application/xhtml+xml,application/octet-stream,text/html,*/*;q=0.8",
        "-o",
        target,
        "-w",
        `\n${marker}%{url_effective}\t%{http_code}\t%{content_type}`,
        url,
      ],
      { windowsHide: true, timeout: 50_000, maxBuffer: 1024 * 1024 }
    );
    const bytes = await readFile(target);
    if (!bytes.length) return null;

    const meta = parseCurlMeta(stdout, marker);
    const finalUrl = meta.finalUrl || url;
    const finalDomain = hostnameFromUrl(finalUrl) ?? domain;
    const contentType = meta.contentType.toLowerCase();
    const pdfBytes = trimLeadingBytesBeforePdfHeader(bytes);
    if (contentType.includes("application/pdf") || isPdfBuffer(pdfBytes)) {
      if (pdfBytes.length > MAX_CURL_SPEC_PDF_BYTES) {
        return emptySource(finalUrl, finalDomain, fetchedAt, "error");
      }
      const pdfText = await extractTextFromPdfBytes(new Uint8Array(pdfBytes));
      return {
        url: finalUrl,
        domain: finalDomain,
        title: "",
        mimeType: "application/pdf",
        text: pdfText.slice(0, 120_000),
        pdfText,
        fetchedAt,
        fetchStatus: "ok",
        sourceType: guessSourceType(finalUrl, pdfText, "application/pdf"),
      };
    }

    const htmlBytes =
      bytes.length > MAX_CURL_HTML_BYTES ? bytes.subarray(0, MAX_CURL_HTML_BYTES) : bytes;
    const html = htmlBytes.toString("utf8");
    if (meta.status >= 400) {
      return emptySource(finalUrl, finalDomain, fetchedAt, "skipped");
    }
    if (isManufacturerHtmlErrorPage(html, { status: meta.status })) {
      return emptySource(finalUrl, finalDomain, fetchedAt, "skipped");
    }

    const text = stripHtml(html);
    return {
      url: finalUrl,
      domain: finalDomain,
      title: extractTitle(html),
      mimeType: "text/html",
      text: text.slice(0, 120_000),
      html: html.slice(0, MAX_CURL_HTML_BYTES),
      fetchedAt,
      fetchStatus: "ok",
      sourceType: guessSourceType(finalUrl, text, "text/html"),
    };
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function parseCurlMeta(
  stdout: string,
  marker: string
): { finalUrl: string; status: number; contentType: string } {
  const index = stdout.lastIndexOf(marker);
  if (index === -1) return { finalUrl: "", status: 0, contentType: "" };
  const raw = stdout.slice(index + marker.length).trim();
  const [finalUrl = "", statusText = "0", contentType = ""] = raw.split("\t");
  return {
    finalUrl: finalUrl.trim(),
    status: Number.parseInt(statusText, 10) || 0,
    contentType: contentType.trim(),
  };
}

function trimLeadingBytesBeforePdfHeader(bytes: Buffer): Buffer {
  if (isPdfBuffer(bytes)) return bytes;
  const pdfStart = bytes.indexOf(Buffer.from("%PDF"));
  if (pdfStart > 0 && pdfStart < 1024) {
    return bytes.subarray(pdfStart);
  }
  return bytes;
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
  if (/lp-ms|4531|mini-spot|mini_spot|ledstar-mini/i.test(lower)) {
    return `${origin}/product-ranges/light-projects/light-projects-interior_exterior/ledstar_ultimate/ledstar_ultimate_mini/ledstar-ultimate-mini-spotlight/`;
  }
  if (/4532|midi-standard|ledstar-midi/i.test(lower)) {
    return `${origin}/product-ranges/light-projects/light-projects-interior_exterior/ledstar_ultimate/ledstar_ultimate_midi/ledstar-ultimate-midi-standard-spotlight/`;
  }
  if (/(?:design)?lightprojects\.co\.uk\/downloads\/specs\//.test(lower)) {
    return `${origin}/product-ranges/light-projects/light-projects-interior_exterior/ledstar_ultimate/ledstar_ultimate_mini/ledstar-ultimate-mini-spotlight/`;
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
