import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import {
  hostnameFromUrl,
  isResellerHostname,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import type {
  DetectedTable,
  DocumentFileInput,
  FixtureContact,
  PdfExtractionUnit,
  PdfPageText,
} from "@/lib/services/fixture-intake/types";
import {
  ensurePdfJsWorkerSrc,
  pageTextItemsToTsv,
  scorePageForLightingFixtureSchedule,
  toPdfUint8Array,
} from "@/lib/services/fixtureSchedulePdf.service";

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

const MIN_SCHEDULE_PAGE_SCORE = 4;
const MAX_PDF_PAGES = 200;
const IGNORED_LINK_DOMAIN_RE =
  /(?:adobe|amazonaws|bing|cloudflare|docusign|dropbox|facebook|google|linkedin|microsoft|sharepoint|twitter|x\.com|youtube)\./i;

type PdfLinkAnnotation = {
  subtype?: string;
  url?: string;
  unsafeUrl?: string;
};

type LoadedPdfPages = {
  linkContacts: FixtureContact[];
  pages: PdfPageText[];
};

export async function extractPdfDocument(
  file: DocumentFileInput
): Promise<PdfExtractionUnit> {
  const bytes = await readFileBytes(file);
  const { pages, linkContacts } = await loadPdfPages(file, bytes);
  const schedulePages = pages.filter(
    (page) => scorePageForLightingFixtureSchedule(page.text) >= MIN_SCHEDULE_PAGE_SCORE
  );
  const tableSourcePages = schedulePages.length > 0 ? schedulePages : pages;
  const detectedTables = detectTablesFromPages(file, tableSourcePages);
  const contacts = dedupeContacts([...extractContactsFromPages(file, pages), ...linkContacts]);

  return {
    fileId: file.id,
    filename: file.filename,
    pages,
    detectedTables,
    imageCandidates: pages.map((p) => ({
      pageNumber: p.pageNumber,
      note: "TODO: vision/OCR crop for fixture symbols and sketches",
    })),
    contacts,
    ocrPending: pages.some((p) => p.text.trim().length < 40),
  };
}

async function readFileBytes(file: DocumentFileInput): Promise<Uint8Array> {
  if (file.content) {
    return toPdfUint8Array(file.content);
  }
  if (file.localPath) {
    const buf = await readFile(file.localPath);
    return toPdfUint8Array(buf);
  }
  throw new Error(`PDF intake requires content or localPath for file ${file.id}`);
}

async function loadPdfPages(
  file: DocumentFileInput,
  bytes: Uint8Array
): Promise<LoadedPdfPages> {
  ensurePdfJsWorkerSrc();

  const doc = await getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  const pageCount = Math.min(doc.numPages, MAX_PDF_PAGES);
  const pages: PdfPageText[] = [];
  const linkContacts: FixtureContact[] = [];

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    try {
      const annotations = (await page.getAnnotations({
        intent: "display",
      })) as PdfLinkAnnotation[];
      linkContacts.push(...extractContactsFromLinkAnnotations(file, pageNumber, annotations));
    } catch {
      // Link annotations are useful hints, but text/table extraction should not fail without them.
    }
    const tableTsv = pageTextItemsToTsv(
      textContent.items as Array<{ str?: string; transform?: number[] }>
    );
    const text = tableTsv.replace(/\t/g, " ").replace(/\s+/g, " ").trim();
    pages.push({ pageNumber, text, tableTsv });
  }

  await doc.cleanup();
  return { pages, linkContacts };
}

export function detectTablesFromPages(
  file: DocumentFileInput,
  pages: PdfPageText[]
): DetectedTable[] {
  const tables: DetectedTable[] = [];

  for (const page of pages) {
    const lines = page.tableTsv
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    let headerIndex = -1;
    for (let i = 0; i < Math.min(lines.length, 30); i += 1) {
      if (
        /\b(type|tag|mark|manufacturer|mfr|model|catalog|description|qty|quantity|fixture|price|cost|lead|delivery|alternate|total)\b/i.test(
          lines[i]!
        )
      ) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) continue;

    const headers = splitRow(lines[headerIndex]!);
    if (headers.length < 3) continue;

    const rows = lines
      .slice(headerIndex + 1)
      .map(splitRow)
      .filter((row) => row.some((cell) => cell.trim()));

    if (rows.length === 0) continue;

    tables.push({
      sourceFileId: file.id,
      pageNumber: page.pageNumber,
      headerRowIndex: headerIndex,
      headers,
      rows,
    });
  }

  return tables;
}

function splitRow(line: string): string[] {
  if (line.includes("\t")) {
    return line.split("\t").map((cell) => cell.trim()).filter(Boolean);
  }
  return line
    .split(/\s{2,}/)
    .map((cell) => cell.trim())
    .filter(Boolean);
}

function extractContactsFromPages(
  file: DocumentFileInput,
  pages: PdfPageText[]
): FixtureContact[] {
  const text = pages.map((page) => page.text).join("\n");
  return extractContactsFromText(file, text);
}

function extractContactsFromLinkAnnotations(
  file: DocumentFileInput,
  pageNumber: number,
  annotations: PdfLinkAnnotation[]
): FixtureContact[] {
  const contacts: FixtureContact[] = [];

  for (const annotation of annotations) {
    if (annotation.subtype && annotation.subtype !== "Link") continue;
    const url = annotation.url ?? annotation.unsafeUrl;
    if (!url) continue;

    const domain = manufacturerDomainFromUrl(url);
    if (!domain) continue;

    const company = manufacturerCompanyFromDomain(domain);
    const roleGuess: FixtureContact["roleGuess"] =
      company || guessContactRole(domain) === "manufacturer" ? "manufacturer" : "unknown";
    const evidence = appendEvidence([], {
      field: "contact.domain",
      value: domain,
      sourceFileId: file.id,
      sourceFileName: file.filename,
      pageNumber,
      evidenceText: `PDF link: ${url}`,
      confidence: company ? 0.82 : 0.62,
    });

    contacts.push({
      ...(company ? { company } : {}),
      domain,
      roleGuess,
      confidence: company ? 0.78 : 0.58,
      evidence,
    });
  }

  return dedupeContacts(contacts);
}

function manufacturerDomainFromUrl(url: string): string | null {
  const host = hostnameFromUrl(url);
  if (!host || isResellerHostname(host) || IGNORED_LINK_DOMAIN_RE.test(host)) return null;
  const domain = registrableDomain(host);
  return domain && !IGNORED_LINK_DOMAIN_RE.test(domain) ? domain : null;
}

function registrableDomain(host: string): string {
  const clean = host.replace(/^www\./i, "").toLowerCase();
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return clean;

  const suffix2 = parts.slice(-2).join(".");
  if (/^(?:co|com|org|net|ac|gov)\.[a-z]{2}$/.test(suffix2) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

function extractContactsFromText(
  file: DocumentFileInput,
  text: string
): FixtureContact[] {
  const contacts: FixtureContact[] = [];
  const emails = [...new Set(text.match(EMAIL_RE) ?? [])];
  for (const email of emails.slice(0, 12)) {
    const domain = email.split("@")[1]?.toLowerCase() ?? "";
    const evidence = appendEvidence([], {
      field: "contact.email",
      value: email,
      sourceFileId: file.id,
      sourceFileName: file.filename,
      evidenceText: email,
      confidence: 0.75,
    });
    contacts.push({
      email,
      domain,
      roleGuess: guessContactRole(domain),
      confidence: 0.7,
      evidence,
    });
  }

  const phones = [...new Set(text.match(PHONE_RE) ?? [])];
  for (const phone of phones.slice(0, 8)) {
    contacts.push({
      phone,
      roleGuess: "unknown",
      confidence: 0.55,
      evidence: appendEvidence([], {
        field: "contact.phone",
        value: phone,
        sourceFileId: file.id,
        sourceFileName: file.filename,
        evidenceText: phone,
        confidence: 0.55,
      }),
    });
  }
  return dedupeContacts(contacts);
}

function guessContactRole(domain: string): FixtureContact["roleGuess"] {
  if (!domain) return "unknown";
  if (
    /traxon-ecue|bega|xal|we-ef|led-linear|linealight|lightprojects|designlightprojects|zerolighting|stoanelighting|prulite|lumenpulse|lumascape|orlight|selux|trilux/i.test(
      domain
    )
  ) {
    return "manufacturer";
  }
  if (/acuitybrands|lithonia|peerless|gotham|holophane|marklighting|invue|healthcarelighting/i.test(domain)) {
    return "manufacturer";
  }
  if (/rep|sales|agency|lighting/i.test(domain)) return "rep";
  if (/supply|electric|distributor|wholesale/i.test(domain)) return "distributor";
  return "unknown";
}

function manufacturerCompanyFromDomain(domain: string): string | undefined {
  const normalized = domain.replace(/^www\./, "").toLowerCase();
  if (normalized.endsWith("traxon-ecue.com")) return "Traxon e:cue";
  if (normalized.endsWith("bega.com")) return "BEGA";
  if (normalized.endsWith("xal.com")) return "XAL";
  if (normalized.endsWith("we-ef.com")) return "WE-EF";
  if (normalized.endsWith("led-linear.com")) return "LED Linear";
  if (normalized.endsWith("linealight.com")) return "Linea Light";
  if (normalized.endsWith("lightprojects.co.uk") || normalized.endsWith("designlightprojects.co.uk")) {
    return "Light Projects";
  }
  if (normalized.endsWith("zerolighting.com")) return "Zero Lighting";
  if (normalized.endsWith("stoanelighting.com")) return "Stoane Lighting";
  if (normalized.endsWith("prulite.com") || normalized.endsWith("prudentiallighting.com")) {
    return "Prudential Lighting";
  }
  if (normalized.endsWith("lumenpulse.com")) return "Lumenpulse";
  if (normalized.endsWith("lumascape.com")) return "Lumascape";
  if (normalized.endsWith("orlight.com")) return "Orlight";
  if (normalized.endsWith("selux.com")) return "Selux";
  return undefined;
}

function contactIdentity(contact: FixtureContact): string {
  if (contact.email) return `email:${contact.email.toLowerCase()}`;
  if (contact.phone) return `phone:${contact.phone.replace(/\D+/g, "")}`;
  return [
    contact.company?.toLowerCase() ?? "",
    contact.domain?.toLowerCase() ?? "",
    contact.roleGuess,
  ].join("|");
}

function dedupeContacts(contacts: FixtureContact[]): FixtureContact[] {
  const out: FixtureContact[] = [];
  const seen = new Set<string>();
  for (const contact of contacts) {
    const key = contactIdentity(contact);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(contact);
  }
  return out;
}

export { pageTextItemsToTsv };
