import { Buffer } from "node:buffer";
import path from "node:path";

import {
  isEmailBidUploadFile,
  isZipBidUploadFile,
} from "@/lib/fixture-intake/bid-upload";
import { extractSupportedBidFilesFromZip } from "@/lib/fixture-intake/bid-upload-server";
import {
  extractOutlookMsg,
  type OutlookMsgAttachment,
  type OutlookMsgExtraction,
} from "@/lib/fixture-intake/outlook-msg-server";

type EmailHeaders = Map<string, string>;

type EmailPart = {
  headers: EmailHeaders;
  body: string;
};

type EmailExtraction = {
  packageName: string;
  bodyText: string;
  attachments: File[];
};

const MAX_EMAIL_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const MAX_EMAIL_RECURSION_DEPTH = 5;
const MAX_EMAIL_LINK_DOWNLOADS = 12;
const MAX_EMAIL_LINK_BYTES = 50 * 1024 * 1024;
const EMAIL_LINK_FETCH_TIMEOUT_MS = 20_000;

export async function extractBidEmailPackageFiles(file: File): Promise<File[]> {
  return dedupeEmailPackageFiles(await extractBidEmailPackageFilesInternal(file, 0));
}

async function extractBidEmailPackageFilesInternal(file: File, depth: number): Promise<File[]> {
  if (depth > MAX_EMAIL_RECURSION_DEPTH) return [];

  if (isOutlookMsgFile(file)) {
    return extractBidOutlookMsgPackageFiles(file, depth);
  }

  const extraction = extractEmailParts(file.name, Buffer.from(await file.arrayBuffer()).toString("utf8"));
  const files: File[] = [];
  const bodyName = `${extraction.packageName}/email-body.txt`;

  if (extraction.bodyText.trim()) {
    files.push(
      new File([extraction.bodyText], bodyName, {
        type: "text/plain",
        lastModified: file.lastModified,
      })
    );
  }

  files.push(
    ...(await expandEmailPackageAttachments(extraction.attachments, depth + 1))
  );
  files.push(
    ...(await downloadLinkedBidFiles(extraction.bodyText, extraction.packageName, file.lastModified))
  );
  return files;
}

async function extractBidOutlookMsgPackageFiles(file: File, depth: number): Promise<File[]> {
  const packageName = safePackagePath(file.name.replace(/\.msg$/i, "")) || "outlook-bid";
  const message = extractOutlookMsg(new Uint8Array(await file.arrayBuffer()));
  return filesFromOutlookMessage(message, packageName, file.lastModified, depth);
}

async function filesFromOutlookMessage(
  message: OutlookMsgExtraction,
  packageName: string,
  lastModified: number,
  depth: number
): Promise<File[]> {
  const files: File[] = [];
  const headerLines = [
    message.subject ? `Subject: ${message.subject}` : null,
    message.from ? `From: ${message.from}` : null,
    message.to ? `To: ${message.to}` : null,
    message.cc ? `Cc: ${message.cc}` : null,
    message.date ? `Date: ${message.date}` : null,
  ].filter((line): line is string => Boolean(line));
  const bodyText = [...headerLines, "", message.bodyText].join("\n").trim();

  if (bodyText) {
    files.push(
      new File([bodyText], `${packageName}/email-body.txt`, {
        type: "text/plain",
        lastModified,
      })
    );
  }

  for (const attachment of message.attachments) {
    files.push(...(await filesFromOutlookAttachment(attachment, packageName, lastModified, depth + 1)));
  }
  files.push(...(await downloadLinkedBidFiles(bodyText, packageName, lastModified)));

  return files;
}

async function filesFromOutlookAttachment(
  attachment: OutlookMsgAttachment,
  packageName: string,
  lastModified: number,
  depth: number
): Promise<File[]> {
  const filename = `${packageName}/attachments/${safeAttachmentFilename(attachment.filename)}`;
  if (attachment.embeddedMessage) {
    const nestedPackageName =
      filename.replace(/\.(?:eml|msg)$/i, "") || `${packageName}/attachments/embedded-email`;
    return filesFromOutlookMessage(
      attachment.embeddedMessage,
      nestedPackageName,
      lastModified,
      depth
    );
  }

  const attachmentFile = new File([arrayBufferForFile(attachment.bytes)], filename, {
    type: attachment.mimeType,
    lastModified,
  });
  return expandEmailPackageFile(attachmentFile, depth);
}

async function expandEmailPackageAttachments(
  attachments: File[],
  depth: number
): Promise<File[]> {
  const out: File[] = [];
  for (const attachment of attachments) {
    out.push(...(await expandEmailPackageFile(attachment, depth)));
  }
  return out;
}

async function expandEmailPackageFile(file: File, depth: number): Promise<File[]> {
  if (depth <= MAX_EMAIL_RECURSION_DEPTH && isEmailBidUploadFile(file)) {
    return extractBidEmailPackageFilesInternal(file, depth);
  }

  if (isZipBidUploadFile(file)) {
    const extracted = await extractSupportedBidFilesFromZip(file);
    if (extracted.length === 0) return isSupportedEmailBidAttachment(file) ? [file] : [];
    return expandEmailPackageAttachments(extracted, depth + 1);
  }

  return isSupportedEmailBidAttachment(file) ? [file] : [];
}

async function downloadLinkedBidFiles(
  bodyText: string,
  packageName: string,
  lastModified: number
): Promise<File[]> {
  const out: File[] = [];
  const seen = new Set<string>();

  for (const item of linksFromEmailText(bodyText)) {
    if (out.length >= MAX_EMAIL_LINK_DOWNLOADS) break;
    const safe = safeDownloadUrl(item.url);
    if (!safe || seen.has(safe.href)) continue;
    if (!isLikelyBidDocumentLink(safe, item.context)) continue;
    seen.add(safe.href);

    const downloaded = await fetchLinkedBidDocument(safe, packageName, lastModified).catch(
      () => []
    );
    out.push(...downloaded);
  }

  return dedupeEmailPackageFiles(out).slice(0, MAX_EMAIL_LINK_DOWNLOADS);
}

function linksFromEmailText(text: string): Array<{ url: string; context: string }> {
  const links: Array<{ url: string; context: string }> = [];
  const pattern = /https?:\/\/[^\s<>"')]+/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const url = match[0]!.replace(/[.,;:!?]+$/g, "");
    const start = Math.max(0, match.index - 160);
    const end = Math.min(text.length, match.index + match[0]!.length + 160);
    links.push({ url, context: text.slice(start, end) });
  }
  return links;
}

function safeDownloadUrl(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return null;
  if (isPrivateOrLocalHost(parsed.hostname)) return null;
  return parsed;
}

function isLikelyBidDocumentLink(url: URL, context: string): boolean {
  const text = `${url.href} ${context}`.toLowerCase();
  if (/\.(?:pdf|csv|tsv|txt|md|xlsx|xlsm|zip)(?:[?#]|$)/i.test(url.pathname)) return true;
  return /\b(quote|quotation|proposal|bid|pricing|schedule|attachment|attachments|download|document|documents|squ\d+)\b/i.test(
    text
  );
}

async function fetchLinkedBidDocument(
  url: URL,
  packageName: string,
  lastModified: number
): Promise<File[]> {
  const response = await fetchWithTimeout(url.href);
  if (!response.ok) return [];
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_EMAIL_LINK_BYTES) return [];

  if (/html/i.test(contentType)) {
    const html = decodeBytes(bytes);
    const nestedLinks = linksFromEmailText(htmlToText(html)).filter((item) => {
      const safe = safeDownloadUrl(item.url);
      return safe ? isLikelyDirectDocumentUrl(safe) : false;
    });
    const nested: File[] = [];
    for (const item of nestedLinks.slice(0, MAX_EMAIL_LINK_DOWNLOADS)) {
      const safe = safeDownloadUrl(item.url);
      if (!safe) continue;
      nested.push(...(await fetchLinkedBidDocument(safe, packageName, lastModified).catch(() => [])));
      if (nested.length >= MAX_EMAIL_LINK_DOWNLOADS) break;
    }
    return nested;
  }

  const filename = linkedDocumentFilename(url, response.headers.get("content-disposition"), contentType);
  const file = new File([arrayBufferForFile(bytes)], `${packageName}/downloads/${filename}`, {
    type: contentType || mimeTypeForDownloadedFile(filename),
    lastModified,
  });
  return expandEmailPackageFile(file, 1);
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMAIL_LINK_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal, redirect: "follow" });
  } finally {
    clearTimeout(timer);
  }
}

function isLikelyDirectDocumentUrl(url: URL): boolean {
  return /\.(?:pdf|csv|tsv|txt|md|zip)(?:[?#]|$)/i.test(url.pathname);
}

function linkedDocumentFilename(
  url: URL,
  contentDisposition: string | null,
  contentType: string
): string {
  const dispositionName =
    contentDisposition &&
    (headerParameter(contentDisposition, "filename") ??
      headerParameter(contentDisposition, "filename*"));
  const urlName = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) ?? "");
  const basename = safeAttachmentFilename(dispositionName || urlName || "download");
  if (/\.[a-z0-9]{2,8}$/i.test(basename)) return basename;

  const extension = extensionForMimeType(contentType);
  return `${basename}${extension}`;
}

function extensionForMimeType(contentType: string): string {
  const normalized = contentType.toLowerCase();
  if (normalized.includes("pdf")) return ".pdf";
  if (normalized.includes("csv")) return ".csv";
  if (normalized.includes("tab-separated-values")) return ".tsv";
  if (normalized.includes("zip")) return ".zip";
  if (normalized.includes("markdown")) return ".md";
  return ".txt";
}

function mimeTypeForDownloadedFile(filename: string): string {
  const normalized = filename.toLowerCase();
  if (normalized.endsWith(".pdf")) return "application/pdf";
  if (normalized.endsWith(".csv")) return "text/csv";
  if (normalized.endsWith(".tsv")) return "text/tab-separated-values";
  if (normalized.endsWith(".zip")) return "application/zip";
  if (normalized.endsWith(".md")) return "text/markdown";
  return "text/plain";
}

function decodeBytes(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "127.0.0.1" || host === "::1") return true;
  if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host)) return true;
  const ipv4 = host.match(/^(\d{1,3})(?:\.(\d{1,3})){3}$/);
  if (!ipv4) return false;
  const parts = host.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.some((part) => !Number.isFinite(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return (
    a === 10 ||
    (a === 172 && b != null && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    a === 127 ||
    a === 0
  );
}

function extractEmailParts(filename: string, rawEmail: string): EmailExtraction {
  const packageName = safePackagePath(filename.replace(/\.eml$/i, "")) || "email-bid";
  const root = parseEntity(rawEmail);
  const leafParts = flattenLeafParts(root);
  const bodyCandidates: string[] = [];
  const htmlCandidates: string[] = [];
  const attachments: File[] = [];

  for (const part of leafParts) {
    const contentType = headerValue(part.headers, "content-type") ?? "text/plain";
    const mediaType = contentType.split(";")[0]?.trim().toLowerCase() || "text/plain";
    const disposition = headerValue(part.headers, "content-disposition") ?? "";
    const filenameParam =
      headerParameter(disposition, "filename") ??
      headerParameter(disposition, "filename*") ??
      headerParameter(contentType, "name") ??
      headerParameter(contentType, "name*");
    const decodedFilename = filenameParam ? decodeHeaderValue(filenameParam) : null;
    const isAttachment = /\battachment\b/i.test(disposition) || Boolean(decodedFilename);

    if (isAttachment && decodedFilename) {
      const attachment = fileFromEmailPart({
        part,
        filename: `${packageName}/attachments/${safeAttachmentFilename(decodedFilename)}`,
        mediaType,
      });
      if (attachment && isSupportedEmailBidAttachment(attachment)) {
        attachments.push(attachment);
      }
      continue;
    }

    if (mediaType === "text/plain") {
      const text = decodePartText(part);
      if (text.trim()) bodyCandidates.push(text.trim());
      continue;
    }

    if (mediaType === "text/html") {
      const text = htmlToText(decodePartText(part));
      if (text.trim()) htmlCandidates.push(text.trim());
    }
  }

  const headerSummary = emailHeaderSummary(root.headers);
  const bodyText = [
    ...headerSummary,
    "",
    ...(bodyCandidates.length > 0 ? bodyCandidates : htmlCandidates),
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { packageName, bodyText, attachments };
}

function parseEntity(raw: string): EmailPart & { children: Array<EmailPart & { children: EmailPart[] }> } {
  const { headers, body } = splitHeadersAndBody(raw);
  const contentType = headerValue(headers, "content-type") ?? "";
  const boundary = headerParameter(contentType, "boundary");
  if (!boundary) return { headers, body, children: [] };

  return {
    headers,
    body: "",
    children: splitMultipartBody(body, boundary).map(parseEntity),
  };
}

function flattenLeafParts(
  part: EmailPart & { children?: Array<EmailPart & { children?: EmailPart[] }> }
): EmailPart[] {
  if (!part.children || part.children.length === 0) return [{ headers: part.headers, body: part.body }];
  return part.children.flatMap(flattenLeafParts);
}

function splitHeadersAndBody(raw: string): EmailPart {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const splitAt = normalized.search(/\n\n/);
  const headerText = splitAt >= 0 ? normalized.slice(0, splitAt) : normalized;
  const body = splitAt >= 0 ? normalized.slice(splitAt + 2) : "";
  const unfolded: string[] = [];

  for (const line of headerText.split("\n")) {
    if (/^[ \t]/.test(line) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] = `${unfolded[unfolded.length - 1]} ${line.trim()}`;
    } else {
      unfolded.push(line);
    }
  }

  const headers = new Map<string, string>();
  for (const line of unfolded) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    const previous = headers.get(key);
    headers.set(key, previous ? `${previous}, ${value}` : value);
  }

  return { headers, body };
}

function splitMultipartBody(body: string, boundary: string): string[] {
  const boundaryLine = `--${boundary}`;
  const closeLine = `--${boundary}--`;
  const parts: string[] = [];
  let current: string[] = [];
  let inside = false;

  for (const line of body.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === boundaryLine || trimmed === closeLine) {
      if (inside && current.length > 0) {
        parts.push(current.join("\n").replace(/^\n+|\n+$/g, ""));
      }
      current = [];
      inside = trimmed !== closeLine;
      if (trimmed === closeLine) break;
      continue;
    }
    if (inside) current.push(line);
  }

  return parts;
}

function fileFromEmailPart(input: {
  part: EmailPart;
  filename: string;
  mediaType: string;
}): File | null {
  const bytes = decodePartBytes(input.part);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_EMAIL_ATTACHMENT_BYTES) return null;
  return new File([arrayBufferForFile(bytes)], input.filename, {
    type: input.mediaType,
    lastModified: Date.now(),
  });
}

function isSupportedEmailBidAttachment(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith(".pdf") ||
    name.endsWith(".csv") ||
    name.endsWith(".tsv") ||
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    type.includes("pdf") ||
    type === "text/csv" ||
    type === "text/tab-separated-values" ||
    type === "text/plain" ||
    type === "text/markdown" ||
    isEmailBidUploadFile(file) ||
    isZipBidUploadFile(file)
  );
}

function isOutlookMsgFile(file: Pick<File, "name" | "type">): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return name.endsWith(".msg") || type === "application/vnd.ms-outlook";
}

function decodePartText(part: EmailPart): string {
  const bytes = decodePartBytes(part);
  const contentType = headerValue(part.headers, "content-type") ?? "";
  const charset = headerParameter(contentType, "charset") ?? "utf-8";
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function decodePartBytes(part: EmailPart): Uint8Array {
  const encoding = (headerValue(part.headers, "content-transfer-encoding") ?? "")
    .trim()
    .toLowerCase();
  if (encoding === "base64") {
    return Buffer.from(part.body.replace(/\s+/g, ""), "base64");
  }
  if (encoding === "quoted-printable") {
    return decodeQuotedPrintable(part.body);
  }
  return Buffer.from(part.body, "utf8");
}

function decodeQuotedPrintable(value: string): Uint8Array {
  const normalized = value.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    const hex = normalized.slice(index + 1, index + 3);
    if (char === "=" && /^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
      continue;
    }
    bytes.push(char.charCodeAt(0) & 0xff);
  }
  return Buffer.from(bytes);
}

function headerValue(headers: EmailHeaders, name: string): string | null {
  return headers.get(name.toLowerCase()) ?? null;
}

function headerParameter(header: string, name: string): string | null {
  const target = name.toLowerCase();
  for (const param of splitHeaderParameters(header).slice(1)) {
    const separator = param.indexOf("=");
    if (separator <= 0) continue;
    const key = param.slice(0, separator).trim().toLowerCase();
    if (key !== target) continue;
    const raw = param.slice(separator + 1).trim().replace(/^"|"$/g, "");
    return key.endsWith("*") ? decodeRfc5987Value(raw) : raw;
  }
  return null;
}

function splitHeaderParameters(header: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of header) {
    if (char === '"') quoted = !quoted;
    if (char === ";" && !quoted) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function decodeRfc5987Value(value: string): string {
  const match = value.match(/^[^']*'[^']*'(.+)$/);
  const encoded = match?.[1] ?? value;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

function decodeHeaderValue(value: string): string {
  return value.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_match, _charset, mode, encoded) => {
    if (String(mode).toLowerCase() === "b") {
      return Buffer.from(String(encoded), "base64").toString("utf8");
    }
    const qp = String(encoded).replace(/_/g, " ");
    return Buffer.from(decodeQuotedPrintable(qp)).toString("utf8");
  });
}

function emailHeaderSummary(headers: EmailHeaders): string[] {
  const summary: string[] = [];
  for (const [label, key] of [
    ["Subject", "subject"],
    ["From", "from"],
    ["To", "to"],
    ["Date", "date"],
  ] as const) {
    const value = headerValue(headers, key);
    if (value?.trim()) summary.push(`${label}: ${decodeHeaderValue(value.trim())}`);
  }
  return summary;
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(
      /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href, label) => {
        const cleanLabel = String(label).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const cleanHref = decodeHtmlEntities(String(href).trim());
        if (!cleanHref) return cleanLabel;
        return cleanLabel ? `${cleanLabel} ${cleanHref}` : cleanHref;
      }
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, (entity) => decodeHtmlEntities(entity))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) =>
      String.fromCharCode(Number.parseInt(String(hex), 16))
    )
    .replace(/&#(\d+);/g, (_match, raw) =>
      String.fromCharCode(Number.parseInt(String(raw), 10))
    );
}

function safeAttachmentFilename(filename: string): string {
  const basename = path.basename(filename.replace(/\\/g, "/"));
  return safePathSegment(basename) || "attachment";
}

function safePackagePath(value: string): string {
  return value
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => safePathSegment(part))
    .filter(Boolean)
    .join("/");
}

function safePathSegment(value: string): string {
  return value
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .at(-1)
    ?.replace(/[^\w .@()+-]+/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 120)
    .trim() ?? "";
}

function arrayBufferForFile(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function dedupeEmailPackageFiles(files: File[]): File[] {
  const seen = new Set<string>();
  const out: File[] = [];
  for (const file of files) {
    const key = `${file.name}\0${file.size}\0${file.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(file);
  }
  return out;
}
