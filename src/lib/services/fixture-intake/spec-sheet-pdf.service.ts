import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { readManufacturerUrlHeadless } from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isLikelySpecDocumentUrl,
  isPdfBuffer,
  normalizeWeEfSpecSheetPdfUrl,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";

const execFileAsync = promisify(execFile);

export function normalizeSpecSheetPdfUrl(url: string): string | null {
  return normalizeWeEfSpecSheetPdfUrl(safeHttpsUrl(url) ?? url);
}

export async function fetchSpecSheetPdfBytes(url: string): Promise<Buffer | null> {
  const safe = normalizeSpecSheetPdfUrl(url);
  if (!safe) return null;
  const likelySpecUrl = isLikelySpecDocumentUrl(safe);

  const fetched = await fetchDocumentWithCap(safe);
  if (fetched.kind === "pdf") {
    return fetched.bytes;
  }
  if (!likelySpecUrl) return null;

  const host = hostnameFromUrl(safe);
  const curlPdf = await downloadPdfWithSystemCurl(safe);
  if (curlPdf) return curlPdf;

  if (!host || (fetched.kind !== "blocked" && fetched.kind !== "error")) {
    return null;
  }

  const headless = await readManufacturerUrlHeadless({
    url: safe,
    allowedDomains: [host],
  });
  if (headless.kind === "pdf" && headless.bytes?.length) {
    return Buffer.from(headless.bytes);
  }

  return null;
}

export function specSheetFileNameFromUrl(url: string): string {
  const safe = normalizeSpecSheetPdfUrl(url) ?? url;
  return (
    safe
      .split("/")
      .pop()
      ?.replace(/\?.*$/, "")
      .replace(/[^\w.-]+/g, "_") || "spec-sheet.pdf"
  );
}

async function downloadPdfWithSystemCurl(url: string): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;

  const dir = await mkdtemp(path.join(os.tmpdir(), "takeoff-spec-"));
  const target = path.join(dir, "spec-sheet.pdf");
  try {
    await execFileAsync(
      "curl.exe",
      [
        "--ssl-no-revoke",
        "-L",
        "--fail",
        "--max-time",
        "45",
        "-H",
        "Accept: application/pdf,application/octet-stream,*/*;q=0.8",
        "-o",
        target,
        curlSafeUrl(url),
      ],
      { windowsHide: true, timeout: 50_000, maxBuffer: 1024 * 1024 }
    );
    const bytes = await readFile(target);
    if (!bytes.length) return null;
    const pdfBytes = trimLeadingBytesBeforePdfHeader(bytes);
    if (!isPdfBuffer(pdfBytes)) return null;
    return pdfBytes;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function curlSafeUrl(url: string): string {
  return url.replace(/\[/g, "%5B").replace(/\]/g, "%5D");
}

function trimLeadingBytesBeforePdfHeader(bytes: Buffer): Buffer {
  if (isPdfBuffer(bytes)) return bytes;
  const pdfStart = bytes.indexOf(Buffer.from("%PDF"));
  if (pdfStart > 0 && pdfStart < 1024) {
    return bytes.subarray(pdfStart);
  }
  return bytes;
}
