import {
  lookupKnownManufacturerDomain,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import { isLabelOnlyScheduleValue } from "@/lib/services/fixture-intake/bpr-lamp-metrics";
import { slugForFixtureIdPart } from "@/lib/fixture-intake/fixture-paths";
import {
  isModelLikeDescription,
  modelPrefixHintForModel,
} from "@/lib/fixture-intake/model-prefix-hints";
import { mergeLampAttributesFromFields } from "@/lib/services/fixture-intake/lamp-column-parser";
import { mapHeaderToField } from "@/lib/services/fixture-intake/excel-extractor";
import {
  parseScheduleRowsFromTableTsv,
  type ParsedScheduleTableRow,
} from "@/lib/services/fixtureScheduleTableParse.service";
import type { FixtureScheduleCanonicalField } from "@/schemas/fixtureScheduleColumns";
import type {
  DetectedTable,
  DocumentFileInput,
  DrawingTagStub,
  ExcelExtractionUnit,
  FixtureCandidate,
  FixtureContact,
  FixtureEvidence,
  PdfExtractionUnit,
  TechnicalAttributes,
} from "@/lib/services/fixture-intake/types";

const LUMINAIRE_TAG = /^L\d{1,2}[A-Z]{0,2}$/i;
const SCHEDULE_TAG_WITH_DIGIT = /^[A-Z]{1,6}[-\s]?\d{1,3}[A-Z]{0,4}$/i;
const LETTER_ONLY_TAG = /^[A-Z]{1,3}$/i;
const GENERIC_IDENTITY_VALUES = new Set([
  "all",
  "and",
  "as equal",
  "ceiling",
  "codes",
  "comparable",
  "considered",
  "contractor",
  "driver",
  "elevations",
  "for",
  "install",
  "installed",
  "manufacturer",
  "national",
  "plans",
  "product or manufacturer",
  "provided",
  "required",
  "sample",
  "source",
  "source is named",
  "systems",
  "team",
  "to compliance with requirements",
  "will be",
]);

export function detectFixtureCandidatesFromExtractions(input: {
  files: DocumentFileInput[];
  pdfUnits: PdfExtractionUnit[];
  excelUnits: ExcelExtractionUnit[];
}): FixtureCandidate[] {
  const fileById = new Map(input.files.map((f) => [f.id, f]));
  const bidProductLookup = bidProductLookupFromPdfUnits(input.pdfUnits);
  const candidates: FixtureCandidate[] = [];

  for (const unit of input.pdfUnits) {
    const file = fileById.get(unit.fileId);
    if (!file) continue;

    const quoteCandidates = [
      ...candidatesFromPricingEnginePdf(file, unit),
      ...candidatesFromXalQuotePdf(file, unit),
      ...candidatesFromQuotePdf(file, unit),
      ...candidatesFromLooseQuotePdf(file, unit),
    ];
    if (quoteCandidates.length > 0) {
      candidates.push(...quoteCandidates);
      continue;
    }

    const procurementCountCandidates = candidatesFromProcurementCountPdf(file, unit);
    if (procurementCountCandidates.length > 0) {
      candidates.push(...procurementCountCandidates);
      continue;
    }

    const legacyCandidates = candidatesFromLegacyScheduleParser(file, unit);
    if (legacyCandidates.length > 0) {
      candidates.push(...legacyCandidates);
      continue;
    }

    const tableCandidates: FixtureCandidate[] = [];
    for (const table of unit.detectedTables) {
      tableCandidates.push(...candidatesFromTable(file, table));
    }
    candidates.push(...tableCandidates);
    // Drawing tag stubs (L1, L2A, …) are not schedule rows — only use when table parse found nothing.
    if (tableCandidates.length === 0) {
      candidates.push(...candidatesFromPageText(file, unit));
    }
  }

  for (const unit of input.excelUnits) {
    const file = fileById.get(unit.fileId);
    if (!file) continue;
    for (const table of unit.detectedTables) {
      candidates.push(...candidatesFromTable(file, table));
    }
    candidates.push(...candidatesFromBidEmailText(file, unit, bidProductLookup));
  }

  return mergeCandidatesByTag(candidates);
}

function candidatesFromQuotePdf(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  if (!isQuoteLikePdf(file, unit)) return [];

  const out: FixtureCandidate[] = [];
  let currentTag: string | undefined;
  let currentHeader: QuoteTableHeader | undefined;

  for (const page of unit.pages) {
    const rows = tableRowsFromTsv(page.tableTsv);
    if (rows.length === 0) continue;

    const pageTag = quoteSectionTag(page.text);
    if (pageTag) currentTag = pageTag;

    currentHeader = quoteTableHeader(rows) ?? currentHeader;
    let tableStarted = currentHeader != null;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex]!;
      const rowText = row.join(" ").replace(/\s+/g, " ").trim();
      if (!rowText) continue;

      const headerMatch = quoteTableHeader([row]);
      if (headerMatch) {
        currentHeader = headerMatch;
        tableStarted = true;
        continue;
      }

      const sectionTag = quoteSectionTag(rowText);
      if (sectionTag) currentTag = sectionTag;
      if (!tableStarted && !currentTag) continue;
      if (!currentHeader) continue;

      const line = quoteLineFromRow(row, currentHeader, rows, rowIndex);
      if (!line) continue;
      const tag = line.tag ?? currentTag;
      if (!tag) continue;

      out.push(
        quoteCandidateFromLine({
          file,
          pageNumber: page.pageNumber,
          rowIndex,
          tag,
          line,
        })
      );
    }
  }

  return out;
}

function candidatesFromLooseQuotePdf(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  if (!isQuoteLikePdf(file, unit)) return [];

  const out: FixtureCandidate[] = [];

  for (const page of unit.pages) {
    const rows = tableRowsFromTsv(page.tableTsv);
    if (rows.length === 0) continue;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex]!;
      const tag = looseQuoteTagFromRow(row);
      if (!tag) continue;

      const line = looseQuoteLineFromRows(rows, rowIndex, tag);
      if (!line) continue;

      out.push(
        quoteCandidateFromLooseLine({
          file,
          line,
          pageNumber: page.pageNumber,
          tag,
        })
      );
    }
  }

  return out;
}

function candidatesFromLegacyScheduleParser(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  const out: FixtureCandidate[] = [];
  for (const page of unit.pages) {
    const parsed = parseScheduleRowsFromTableTsv(page.tableTsv);
    for (const row of parsed) {
      out.push(candidateFromParsedScheduleRow(file, page.pageNumber, row));
    }
  }
  return out;
}

function candidateFromParsedScheduleRow(
  file: DocumentFileInput,
  pageNumber: number,
  row: ParsedScheduleTableRow
): FixtureCandidate {
  const fields = row.fields ?? {};
  const fieldText = fields as Partial<Record<FixtureScheduleCanonicalField | "description", string>>;
  const descriptionFromCells =
    row.cells.length > 1
      ? row.cells
          .slice(1)
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(" ")
          .trim()
      : undefined;

  const evidence: FixtureEvidence[] = [
    ...appendEvidence([], {
      field: "tag",
      value: row.tag,
      sourceFileId: file.id,
      sourceFileName: file.filename,
      pageNumber,
      evidenceText: `Schedule row ${row.tag}`,
      confidence: 0.9,
    }),
  ];

  for (const [field, value] of Object.entries(fields)) {
    if (!value?.trim()) continue;
    evidence.push(
      ...appendEvidence([], {
        field,
        value: value.trim(),
        sourceFileId: file.id,
        sourceFileName: file.filename,
        pageNumber,
        evidenceText: `${field}: ${value.trim()}`,
        confidence: 0.88,
      })
    );
  }

  const attrs = mergeLampAttributesFromFields({
    fields,
    attrs: technicalAttributesFromCanonicalFields(fields),
    evidence,
    evidenceBase: {
      sourceFileId: file.id,
      sourceFileName: file.filename,
      pageNumber,
      evidenceText: `Schedule row ${row.tag}`,
      confidence: 0.86,
    },
  });
  const qtyRaw = fields.quantity;
  const quantity =
    qtyRaw && Number.isFinite(Number.parseInt(qtyRaw, 10))
      ? Number.parseInt(qtyRaw, 10)
      : undefined;

  return buildCandidate({
    tag: row.tag.trim().toUpperCase(),
    manufacturerRaw: fields.manufacturer,
    modelNumberRaw: fields.model ?? fields.catalogNumber,
    description:
      fields.productName ??
      fields.scheduleDescription ??
      fieldText.description ??
      descriptionFromCells,
    quantity,
    attrs,
    evidence,
  });
}

function technicalAttributesFromCanonicalFields(
  fields: Partial<Record<FixtureScheduleCanonicalField, string>>
): TechnicalAttributes {
  const fieldValue = (...names: string[]) => {
    for (const name of names) {
      const direct = fields[name as FixtureScheduleCanonicalField]?.trim();
      if (direct) return direct;

      const match = Object.entries(fields).find(
        ([key, value]) =>
          value?.trim() &&
          key.trim().replace(/\s+/g, " ").toLowerCase() ===
            name.trim().replace(/\s+/g, " ").toLowerCase()
      );
      const value = match?.[1]?.trim();
      if (value) return value;
    }
    return undefined;
  };
  const mounting = fields.mounting?.trim();
  const remarks = fields.remarks?.trim();
  const lumens = fields.lumens?.trim();
  const finish = fieldValue("finish", "Finish", "finish colour", "finish color");
  const attrs: TechnicalAttributes = {
    type: fields.lampType,
    mounting: mounting && !isLabelOnlyScheduleValue(mounting) ? mounting : undefined,
    wattage: fields.wattage ?? fields.load,
    lumens: lumens && /\d/.test(lumens) ? lumens : undefined,
    voltage: fields.voltage,
    driver: fields.driver,
    dimming: fields.dimming,
    colorTemp: fields.colorTemp,
    finish: finish && !isLabelOnlyScheduleValue(finish) ? finish : undefined,
    bidderCompany: fields.bidderCompany,
    bidderContact: fields.bidderContact,
    bidTimestamp: fields.bidTimestamp,
  };

  if (remarks && /^\d{2,3}\+?$/.test(remarks)) {
    attrs.cri = remarks.replace(/\+$/, "");
  }

  return attrs;
}

type QuoteTableHeader = {
  amountIndex: number;
  descriptionIndex: number;
  quantityIndex: number;
  unitPriceIndex: number;
};

type QuoteLine = {
  description: string;
  extendedPrice: string;
  quantityText: string;
  tag?: string;
  unitPrice: string;
};

type LooseQuoteLine = QuoteLine & {
  attrs: TechnicalAttributes;
  rowIndex: number;
};

type LooseQuoteCommercialTerms = {
  extendedPrice: string;
  quantityText: string;
  unitPrice: string;
  attrs: TechnicalAttributes;
};

type ProcurementCountHeader = {
  detailIndexes: number[];
  quantityIndex: number;
  tagIndex: number;
};

type ProcurementCountLine = {
  detail: string;
  quantityText: string;
  tag: string;
};

type BidProductLookupEntry = {
  description: string;
  quantity?: number;
};

type PricingEngineLine = {
  description: string;
  extendedPrice: string;
  modelNumberRaw: string;
  quantityText: string;
  tag: string;
  unitPrice: string;
};

type PricingEngineQuoteIdentity = {
  bidderName?: string;
  contact?: FixtureContact;
  manufacturerEvidenceText?: string;
  manufacturerRaw?: string;
};

type XalQuoteLine = {
  description: string;
  extendedPrice: string;
  modelNumberRaw: string;
  note?: string;
  quantityText: string;
  tag: string;
  unitPrice: string;
};

type XalQuoteProductRow = Omit<XalQuoteLine, "description" | "note" | "tag"> & {
  name: string;
};

function tableRowsFromTsv(tsv: string): string[][] {
  return tsv
    .split(/\r?\n/)
    .map((line) => line.split("\t").map((cell) => cell.trim()))
    .filter((row) => row.some(Boolean));
}

function bidProductLookupFromPdfUnits(
  units: PdfExtractionUnit[]
): Map<string, BidProductLookupEntry> {
  const lookup = new Map<string, BidProductLookupEntry>();

  for (const unit of units) {
    for (const page of unit.pages) {
      if (!isBegaProjectListText(page.text)) continue;
      const lines = page.tableTsv
        .split(/\r?\n/)
        .map((line) => line.replace(/\t/g, " ").replace(/\s+/g, " ").trim())
        .filter(Boolean);

      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!;
        const product = begaProjectListProductLine(line);
        if (!product) continue;
        const nextBlock = lines.slice(index + 1, index + 8);
        if (!nextBlock.some((item) => /\bgo to product description\b/i.test(item))) continue;
        const quantity = begaProjectListQuantity(nextBlock);
        setBidProductLookup(lookup, product.model, {
          description: `${product.description} ${product.model}`,
          quantity,
        });
      }
    }
  }

  return lookup;
}

function isBegaProjectListText(text: string): boolean {
  return /\bProject list\b/i.test(text) && /\bGo to product description\b/i.test(text);
}

function begaProjectListProductLine(
  line: string
): { description: string; model: string } | null {
  const match = /^(.+?)\s+([0-9][A-Z0-9.-]{3,}[A-Z0-9])$/.exec(line);
  const description = match?.[1]?.trim();
  const model = match?.[2]?.trim();
  if (!description || !model) return null;
  if (/^(?:unit price|discount group|quantity|gross list price|total)\b/i.test(description)) {
    return null;
  }
  return { description, model };
}

function begaProjectListQuantity(lines: string[]): number | undefined {
  for (const line of lines) {
    const match = /^Quantity\s+(\d+(?:[.,]\d+)?)/i.exec(line);
    if (!match?.[1]) continue;
    const quantity = Number.parseFloat(match[1].replace(",", "."));
    if (Number.isFinite(quantity)) return quantity;
  }
  return undefined;
}

function setBidProductLookup(
  lookup: Map<string, BidProductLookupEntry>,
  model: string,
  entry: BidProductLookupEntry
): void {
  for (const key of bidProductLookupKeys(model)) {
    if (!lookup.has(key)) lookup.set(key, entry);
  }
}

function bidProductLookupKeys(model: string): string[] {
  const normalized = normalizeBidProductModelKey(model);
  const strippedBegaSuffix = normalized.replace(/K\d+$/i, "");
  return [...new Set([normalized, strippedBegaSuffix].filter(Boolean))];
}

function normalizeBidProductModelKey(model: string): string {
  return model.toUpperCase().replace(/[^A-Z0-9.]/g, "");
}

function candidatesFromBidEmailText(
  file: DocumentFileInput,
  unit: ExcelExtractionUnit,
  productLookup: Map<string, BidProductLookupEntry>
): FixtureCandidate[] {
  const text = unit.sheets
    .flatMap((sheet) => sheet.rows.map((row) => row.join(" ")))
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || !/\bRef(?:erence)?\.?\s+/i.test(text) || !/\bx\b/i.test(text)) {
    return [];
  }

  const out: FixtureCandidate[] = [];
  const pattern =
    /\bRef(?:erence)?\.?\s+([A-Z0-9&/,\s]+?)\s+x\s+([A-Z][A-Z0-9 .&-]{1,40}?)\s+([A-Z0-9][A-Z0-9.-]{2,})(?:\s*=\s*((?:(?:[A-Z]{3}|[€£$])\s*)?\d[\d,.]*))?/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const tags = expandBidRefTags(match[1] ?? "");
    const manufacturerRaw = cleanBidIdentity(match[2] ?? "");
    const modelNumberRaw = cleanBidIdentity(match[3] ?? "");
    const unitPrice = cleanBidIdentity(match[4] ?? "");
    if (tags.length === 0 || !manufacturerRaw || !modelNumberRaw) continue;

    const lookup = bidProductLookupKeys(modelNumberRaw)
      .map((key) => productLookup.get(key))
      .find((entry): entry is BidProductLookupEntry => Boolean(entry));

    for (const tag of tags) {
      out.push(
        bidEmailRefCandidateFromMatch({
          file,
          manufacturerRaw,
          modelNumberRaw,
          tag,
          unitPrice,
          description: lookup?.description,
          quantity: tags.length === 1 ? lookup?.quantity : undefined,
          matchText: match[0] ?? "",
        })
      );
    }
  }

  return out;
}

function expandBidRefTags(raw: string): string[] {
  const tags: string[] = [];
  let currentPrefix = "";
  const tokens = raw
    .replace(/\band\b/gi, "&")
    .split(/[&/,]+/)
    .map((token) => token.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const full = /^L(\d{1,3})([A-Z]{0,3})$/i.exec(token);
    if (full?.[1]) {
      currentPrefix = `L${full[1]}`;
      tags.push(`${currentPrefix}${(full[2] ?? "").toUpperCase()}`);
      continue;
    }

    const numeric = /^(\d{1,3})([A-Z]{0,3})$/i.exec(token);
    if (numeric?.[1]) {
      currentPrefix = `L${numeric[1]}`;
      tags.push(`${currentPrefix}${(numeric[2] ?? "").toUpperCase()}`);
      continue;
    }

    const suffix = /^[A-Z]{1,3}$/i.exec(token);
    if (suffix && currentPrefix) {
      tags.push(`${currentPrefix}${token.toUpperCase()}`);
    }
  }

  return [...new Set(tags)].filter(isPlausibleScheduleTag);
}

function cleanBidIdentity(value: string): string {
  return value.replace(/\s+/g, " ").replace(/[.,;:]+$/g, "").trim();
}

function bidEmailRefCandidateFromMatch(input: {
  file: DocumentFileInput;
  manufacturerRaw: string;
  modelNumberRaw: string;
  tag: string;
  unitPrice: string;
  description?: string;
  quantity?: number;
  matchText: string;
}): FixtureCandidate {
  const evidenceBase = {
    sourceFileId: input.file.id,
    sourceFileName: input.file.filename,
    evidenceText: `Email bid reference ${input.tag}: ${input.matchText}`,
    confidence: 0.84,
  };
  let evidence: FixtureEvidence[] = [];

  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "tag",
    value: input.tag,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "manufacturerRaw",
    value: input.manufacturerRaw,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "modelNumberRaw",
    value: input.modelNumberRaw,
  });
  if (input.description) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "description",
      value: input.description,
    });
  }
  if (input.quantity != null) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "quantity",
      value: String(input.quantity),
    });
  }
  const attrs: TechnicalAttributes = {};
  if (input.unitPrice) {
    attrs.bidUnitPrice = input.unitPrice;
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "bidUnitPrice",
      value: input.unitPrice,
    });
  }

  return buildCandidate({
    tag: input.tag,
    manufacturerRaw: input.manufacturerRaw,
    modelNumberRaw: input.modelNumberRaw,
    description: input.description,
    quantity: input.quantity,
    attrs,
    evidence,
  });
}

function candidatesFromPricingEnginePdf(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  const out: FixtureCandidate[] = [];
  for (const page of unit.pages) {
    const rows = tableRowsFromTsv(page.tableTsv);
    if (!isPricingEnginePage(page.text, rows)) continue;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const line = pricingEngineLineFromRow(rows[rowIndex]!);
      if (!line) continue;
      out.push(
        pricingEngineCandidateFromLine({
          file,
          line,
          pageNumber: page.pageNumber,
          pageText: page.text,
          quoteIdentity: pricingEngineQuoteIdentity(file, unit, page.text, line),
          rowIndex,
        })
      );
    }
  }
  return out;
}

function isPricingEnginePage(text: string, rows: string[][]): boolean {
  return (
    /\bBUDGET PRICING\b/i.test(text) &&
    rows.some((row) => {
      const normalized = row.map((cell) => cell.toLowerCase());
      return (
        normalized.includes("pos") &&
        normalized.includes("ref") &&
        normalized.some((cell) => /^ic\s*code$/.test(cell)) &&
        normalized.includes("description") &&
        normalized.includes("qty") &&
        normalized.includes("total")
      );
    })
  );
}

function pricingEngineLineFromRow(row: string[]): PricingEngineLine | null {
  if (row.length < 6) return null;
  const posRef = /^(\d+)\s+([A-Z]\d{1,3}[A-Z]{0,4})$/i.exec(row[0]?.trim() ?? "");
  if (!posRef?.[2]) return null;

  const tag = posRef[2].toUpperCase();
  const modelNumberRaw = row[1]?.trim() ?? "";
  const description = row[2]?.trim() ?? "";
  const quantityText = row[3]?.trim() ?? "";
  const unitPrice = row[4]?.trim() ?? "";
  const extendedPrice = row[5]?.trim() ?? "";

  if (!isPlausibleScheduleTag(tag)) return null;
  if (!isPlausibleModelNumber(modelNumberRaw)) return null;
  if (!description || !quantityText || !unitPrice || !extendedPrice) return null;
  if (!/\d/.test(quantityText) || !/\d/.test(unitPrice) || !/\d/.test(extendedPrice)) return null;

  return { description, extendedPrice, modelNumberRaw, quantityText, tag, unitPrice };
}

function pricingEngineCandidateFromLine(input: {
  file: DocumentFileInput;
  line: PricingEngineLine;
  pageNumber: number;
  pageText: string;
  quoteIdentity: PricingEngineQuoteIdentity;
  rowIndex: number;
}): FixtureCandidate {
  const quantity = Number.parseFloat(input.line.quantityText.replace(/,/g, ""));
  const { bidderName, contact, manufacturerEvidenceText, manufacturerRaw } =
    input.quoteIdentity;
  const attrs: TechnicalAttributes = {
    ...looseQuoteTechnicalAttrs(input.line.description),
    bidUnitPrice: input.line.unitPrice,
    bidExtendedPrice: input.line.extendedPrice,
  };
  if (bidderName) attrs.bidderCompany = bidderName;
  const evidenceBase = {
    sourceFileId: input.file.id,
    sourceFileName: input.file.filename,
    pageNumber: input.pageNumber,
    row: input.rowIndex,
    evidenceText: `Pricing engine row ${input.line.tag}: ${input.line.description}`,
    confidence: 0.86,
  };
  let evidence: FixtureEvidence[] = [];

  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "tag",
    value: input.line.tag,
  });
  if (bidderName) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "bidderName",
      value: bidderName,
      evidenceText: `Bidder: ${bidderName}`,
    });
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "bidderCompany",
      value: bidderName,
      evidenceText: `Bidder: ${bidderName}`,
    });
  }
  if (manufacturerRaw) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "manufacturerRaw",
      value: manufacturerRaw,
      evidenceText: manufacturerEvidenceText ?? `Manufacturer: ${manufacturerRaw}`,
      confidence: contact ? 0.88 : 0.82,
    });
  }
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "modelNumberRaw",
    value: input.line.modelNumberRaw,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "description",
    value: input.line.description,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "quantity",
    value: input.line.quantityText,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "bidUnitPrice",
    value: input.line.unitPrice,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "bidExtendedPrice",
    value: input.line.extendedPrice,
  });
  for (const [field, value] of Object.entries(attrs)) {
    if (!value || field === "bidUnitPrice" || field === "bidExtendedPrice") continue;
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field,
      value,
    });
  }

  return buildCandidate({
    tag: input.line.tag,
    manufacturerRaw,
    modelNumberRaw: input.line.modelNumberRaw,
    description: input.line.description,
    quantity: Number.isFinite(quantity) ? quantity : undefined,
    attrs,
    contacts: contact ? [contact] : [],
    evidence,
  });
}

function pricingEngineQuoteIdentity(
  file: DocumentFileInput,
  unit: PdfExtractionUnit,
  pageText: string,
  line: PricingEngineLine
): PricingEngineQuoteIdentity {
  const linkedManufacturer = pricingEngineLinkedManufacturer(unit.contacts);
  if (linkedManufacturer) {
    return {
      bidderName: linkedManufacturer.name,
      contact: linkedManufacturer.contact,
      manufacturerEvidenceText: `PDF link domain: ${linkedManufacturer.domain}`,
      manufacturerRaw: linkedManufacturer.name,
    };
  }

  const bidderName = pricingEngineBidderName(file, pageText, line);
  if (!bidderName) return {};

  return {
    bidderName,
    manufacturerEvidenceText: `Bidder: ${bidderName}`,
    manufacturerRaw: bidderName,
  };
}

function pricingEngineLinkedManufacturer(
  contacts: FixtureContact[]
): { contact: FixtureContact; domain: string; name: string } | null {
  for (const contact of contacts) {
    if (contact.roleGuess !== "manufacturer") continue;
    const domain = contact.domain?.trim().toLowerCase();
    const name = contact.company?.trim();
    if (!domain || !name || !isPlausibleManufacturer(name)) continue;
    return { contact, domain, name };
  }
  return null;
}

function pricingEngineBidderName(
  file: DocumentFileInput,
  pageText: string,
  line: PricingEngineLine
): string | undefined {
  const cprMatch = /\b(CPR)\s+TX[-\s]?\d+/i.exec(`${pageText} ${file.filename}`);
  if (cprMatch?.[1]) return cprMatch[1].toUpperCase();

  const modelPrefix = line.modelNumberRaw.slice(0, 2).toUpperCase();
  if (modelPrefix === "DL" || modelPrefix === "DA" || modelPrefix === "AM") {
    return "CPR";
  }
  return undefined;
}

function candidatesFromXalQuotePdf(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  if (!isXalQuotePdf(file, unit)) return [];

  const out: FixtureCandidate[] = [];
  const contact = unit.contacts.find((item) => item.domain === "xal.com");
  let currentTag: string | undefined;
  let currentNote: string | undefined;

  for (const page of unit.pages) {
    const rows = tableRowsFromTsv(page.tableTsv);

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex]!;
      const tag = xalQuoteTagFromRow(row);
      if (tag) {
        currentTag = tag.tag;
        currentNote = tag.note;
        continue;
      }

      if (!currentTag) continue;
      const line = xalQuoteLineFromRows(rows, rowIndex, currentTag, currentNote);
      if (!line) continue;

      out.push(
        xalQuoteCandidateFromLine({
          contact,
          file,
          line,
          pageNumber: page.pageNumber,
          rowIndex,
        })
      );
    }
  }

  return out;
}

function isXalQuotePdf(file: DocumentFileInput, unit: PdfExtractionUnit): boolean {
  const text = `${file.filename}\n${unit.pages
    .slice(0, 5)
    .map((page) => page.text)
    .join("\n")}`;
  return (
    /\bXAL\s+LTD\b|\boffice\.uk@xal\.com\b|\bwww\.xal\.com\b/i.test(text) &&
    /\bQuotation\b/i.test(text) &&
    /\bCatalog item no\./i.test(text) &&
    /\bExternal item no\./i.test(text)
  );
}

function xalQuoteTagFromRow(row: string[]): { note?: string; tag: string } | null {
  if (row.length !== 1) return null;
  const match = /^\s*(L\d{1,3}[A-Z]{0,2})(?:\s*-\s*(.+?))?\s*\.?$/i.exec(row[0] ?? "");
  if (!match?.[1]) return null;
  return {
    tag: match[1].toUpperCase(),
    ...(match[2]?.trim() ? { note: match[2].trim() } : {}),
  };
}

function xalQuoteLineFromRows(
  rows: string[][],
  rowIndex: number,
  tag: string,
  note?: string
): XalQuoteLine | null {
  const product = xalQuoteProductRow(rows[rowIndex]!);
  if (!product) return null;

  const details = xalQuoteLineDetails(rows, rowIndex, product.modelNumberRaw);
  const description = [product.name, ...details].join(" ").replace(/\s+/g, " ").trim();
  return {
    description,
    extendedPrice: product.extendedPrice,
    modelNumberRaw: product.modelNumberRaw,
    note,
    quantityText: product.quantityText,
    tag,
    unitPrice: product.unitPrice,
  };
}

function xalQuoteProductRow(row: string[]): XalQuoteProductRow | null {
  if (row.length < 7) return null;
  const position = row[0]?.trim() ?? "";
  const modelNumberRaw = row[1]?.trim() ?? "";
  const name = row[2]?.trim() ?? "";
  const quantityUnit = row[4]?.trim() ?? "";
  const unitPrice = row[5]?.trim() ?? "";
  const extendedPrice = row[6]?.trim() ?? "";

  if (!/^\d+$/.test(position)) return null;
  if (!/^W[A-Z0-9-]{5,}$/i.test(modelNumberRaw)) return null;
  if (!name || !/\bPcs\b/i.test(quantityUnit)) return null;
  if (!isLooseQuoteMoneyCell(unitPrice) || !isLooseQuoteMoneyCell(extendedPrice)) return null;

  const quantityText = quantityUnit.replace(/\s*Pcs\b/i, "").trim();
  if (!isLooseQuoteQuantity(quantityText)) return null;

  return {
    extendedPrice,
    modelNumberRaw,
    name,
    quantityText,
    unitPrice,
  };
}

function xalQuoteLineDetails(
  rows: string[][],
  rowIndex: number,
  modelNumberRaw: string
): string[] {
  const details: string[] = [];
  const maxRows = Math.min(rows.length, rowIndex + 4);

  for (let index = rowIndex + 1; index < maxRows; index += 1) {
    const row = rows[index]!;
    const rowText = row.join(" ").replace(/\s+/g, " ").trim();
    if (!rowText) continue;
    if (xalQuoteTagFromRow(row)) break;
    if (xalQuoteProductRow(row)) break;
    if (/^(?:Page\b|Description\s+Amount\b|Total\s+GBP\b|Obvious damages\b)/i.test(rowText)) break;
    if (/^\d{1,3}(?:,\d{3})*\.\d{2}$/.test(rowText)) break;

    for (const cell of row) {
      const text = cell.trim();
      if (!text) continue;
      if (/^\d{6,}$/.test(text)) continue;
      if (text.toUpperCase() === modelNumberRaw.toUpperCase()) continue;
      if (/^Consisting of:?$/i.test(text)) continue;
      details.push(text);
    }
  }

  return details;
}

function xalQuoteCandidateFromLine(input: {
  contact?: FixtureContact;
  file: DocumentFileInput;
  line: XalQuoteLine;
  pageNumber: number;
  rowIndex: number;
}): FixtureCandidate {
  const quantity = Number.parseFloat(input.line.quantityText.replace(/,/g, ""));
  const attrs: TechnicalAttributes = {
    ...looseQuoteTechnicalAttrs(input.line.description),
    bidUnitPrice: input.line.unitPrice,
    bidExtendedPrice: input.line.extendedPrice,
    ...(input.line.note ? { bidNotes: input.line.note } : {}),
  };
  const evidenceBase = {
    sourceFileId: input.file.id,
    sourceFileName: input.file.filename,
    pageNumber: input.pageNumber,
    row: input.rowIndex,
    evidenceText: `XAL quote row ${input.line.tag}: ${input.line.description}`,
    confidence: 0.86,
  };
  let evidence: FixtureEvidence[] = [];

  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "tag",
    value: input.line.tag,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "manufacturerRaw",
    value: "XAL",
    evidenceText: "Quote header: XAL LTD",
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "modelNumberRaw",
    value: input.line.modelNumberRaw,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "description",
    value: input.line.description,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "quantity",
    value: input.line.quantityText,
  });
  for (const [field, value] of Object.entries(attrs)) {
    if (!value) continue;
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field,
      value,
    });
  }

  return buildCandidate({
    tag: input.line.tag,
    manufacturerRaw: "XAL",
    modelNumberRaw: input.line.modelNumberRaw,
    description: input.line.description,
    quantity: Number.isFinite(quantity) ? quantity : undefined,
    attrs,
    contacts: input.contact ? [input.contact] : [],
    evidence,
  });
}

function quoteTableHeader(rows: string[][]): QuoteTableHeader | null {
  for (const row of rows) {
    const normalized = row.map((cell) => cell.trim().toLowerCase());
    const descriptionIndex = normalized.findIndex((cell) =>
      /\b(description|item|product|fixture|details?)\b/.test(cell)
    );
    const quantityIndex = normalized.findIndex((cell) =>
      /^(qty\.?|quantity|units?)$/.test(cell)
    );
    const unitPriceIndex = normalized.findIndex((cell) =>
      /^(unit\s*)?(price|cost|rate|net)$|^price\s*ea|^each|^ea\.?$|^net\s*price/.test(cell)
    );
    const amountIndex = normalized.findIndex((cell) =>
      /^amount$|^total(?:\s*(?:price|cost|amount))?$|^extended|^ext\.?\s*(?:price|cost|amount)|^line\s*(?:total|amount|price|cost)|^net\s*amount|^value$/.test(
        cell
      )
    );
    if (
      descriptionIndex >= 0 &&
      quantityIndex >= 0 &&
      unitPriceIndex >= 0 &&
      amountIndex >= 0
    ) {
      return { amountIndex, descriptionIndex, quantityIndex, unitPriceIndex };
    }
  }
  return null;
}

function procurementCountHeader(row: string[]): ProcurementCountHeader | null {
  const normalized = row.map((cell) => cell.trim().toLowerCase());
  const quantityIndex = normalized.findIndex((cell) => /^qty|quantity$/.test(cell));
  const tagIndex = normalized.findIndex((cell) => /^type$|^tag$|^mark$/.test(cell));
  const detailIndexes = normalized
    .map((cell, index) => ({ cell, index }))
    .filter(
      ({ cell, index }) =>
        index !== quantityIndex &&
        index !== tagIndex &&
        /\b(part|model|catalog|description|comment|item)\b/.test(cell)
    )
    .map(({ index }) => index);

  if (quantityIndex < 0 || tagIndex < 0 || detailIndexes.length === 0) return null;
  return { detailIndexes, quantityIndex, tagIndex };
}

function candidatesFromProcurementCountPdf(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  const out: FixtureCandidate[] = [];
  const lastCandidateByTag = new Map<string, FixtureCandidate>();
  const pendingNotesByTag = new Map<string, string[]>();

  for (const page of unit.pages) {
    const rows = tableRowsFromTsv(page.tableTsv);
    let header: ProcurementCountHeader | null = null;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex]!;
      const headerMatch = procurementCountHeader(row);
      if (headerMatch) {
        header = headerMatch;
        continue;
      }
      if (!header) continue;

      const line = procurementCountLineFromRow(row, header);
      if (line) {
        const pendingNotes = pendingNotesByTag.get(line.tag) ?? [];
        pendingNotesByTag.delete(line.tag);
        const candidate = procurementCountCandidateFromLine({
          file,
          line,
          pageNumber: page.pageNumber,
          rowIndex,
          notes: pendingNotes,
        });
        out.push(candidate);
        lastCandidateByTag.set(line.tag, candidate);
        continue;
      }

      const note = procurementCountNoteFromRow(row);
      if (!note) continue;
      const previous = lastCandidateByTag.get(note.tag);
      if (previous) {
        appendProcurementCountNote(previous, note.text, {
          sourceFileId: file.id,
          sourceFileName: file.filename,
          pageNumber: page.pageNumber,
          row: rowIndex,
          evidenceText: `Procurement note ${note.tag}: ${note.text}`,
          confidence: 0.74,
        });
        continue;
      }
      const pending = pendingNotesByTag.get(note.tag) ?? [];
      pending.push(note.text);
      pendingNotesByTag.set(note.tag, pending);
    }
  }

  return out;
}

function procurementCountLineFromRow(
  row: string[],
  header: ProcurementCountHeader
): ProcurementCountLine | null {
  const quantityText = row[header.quantityIndex]?.trim() ?? "";
  const tag = (row[header.tagIndex]?.trim() ?? "").toUpperCase();
  const detail = header.detailIndexes
    .map((index) => row[index]?.trim() ?? "")
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  if (!/^\d+(?:,\d{3})*$/.test(quantityText)) return null;
  if (!isProcurementCountTag(tag)) return null;
  if (!detail || isProcurementCountBoilerplate(detail)) return null;

  return { detail, quantityText, tag };
}

function procurementCountNoteFromRow(row: string[]): { tag: string; text: string } | null {
  if (row.length < 2) return null;
  const tag = row[0]?.trim().toUpperCase() ?? "";
  if (!isProcurementCountTag(tag)) return null;
  const text = row.slice(1).join(" ").replace(/\s+/g, " ").trim();
  if (!text || isProcurementCountBoilerplate(text)) return null;
  return { tag, text };
}

function procurementCountCandidateFromLine(input: {
  file: DocumentFileInput;
  line: ProcurementCountLine;
  notes: string[];
  pageNumber: number;
  rowIndex: number;
}): FixtureCandidate {
  const quantity = Number.parseInt(input.line.quantityText.replace(/,/g, ""), 10);
  const modelNumberRaw = procurementCountModelNumber(input.line.detail);
  const hint = modelPrefixHintForModel(modelNumberRaw, input.line.detail);
  const description = isModelLikeDescription(input.line.detail, modelNumberRaw)
    ? undefined
    : input.line.detail;
  const evidenceBase = {
    sourceFileId: input.file.id,
    sourceFileName: input.file.filename,
    pageNumber: input.pageNumber,
    row: input.rowIndex,
    evidenceText: `Procurement count row ${input.line.tag}: ${input.line.detail}`,
    confidence: 0.86,
  };
  let evidence: FixtureEvidence[] = [];

  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "tag",
    value: input.line.tag,
  });
  if (description) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "description",
      value: description,
    });
  }
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "modelNumberRaw",
    value: modelNumberRaw,
  });
  if (hint) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "manufacturerRaw",
      value: hint.manufacturer,
      evidenceText: `${hint.source}: ${modelNumberRaw} maps to ${hint.manufacturer}`,
      confidence: 0.72,
    });
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "productName",
      value: hint.productName,
      evidenceText: `${hint.source}: ${modelNumberRaw} maps to ${hint.productName}`,
      confidence: 0.72,
    });
  }
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "quantity",
    value: input.line.quantityText,
  });

  const attrs: TechnicalAttributes = {};
  for (const note of input.notes) {
    attrs.bidNotes = appendDistinctText(attrs.bidNotes, note);
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "bidNotes",
      value: note,
      evidenceText: `Procurement note ${input.line.tag}: ${note}`,
      confidence: 0.74,
    });
  }

  return buildCandidate({
    tag: input.line.tag,
    manufacturerRaw: hint?.manufacturer,
    modelNumberRaw,
    description,
    quantity: Number.isFinite(quantity) ? quantity : undefined,
    attrs,
    evidence,
  });
}

function appendProcurementCountNote(
  candidate: FixtureCandidate,
  note: string,
  evidenceBase: Omit<Parameters<typeof appendEvidence>[1], "field" | "value">
): void {
  candidate.technicalAttributes.bidNotes = appendDistinctText(
    candidate.technicalAttributes.bidNotes,
    note
  );
  candidate.evidence.push(
    ...appendEvidence([], {
      ...evidenceBase,
      field: "bidNotes",
      value: note,
    })
  );
}

function appendDistinctText(current: string | undefined, next: string): string {
  const value = next.trim();
  if (!value) return current ?? "";
  if (!current?.trim()) return value;
  const parts = current.split(/\s*;\s*/).filter(Boolean);
  if (parts.some((part) => part.toLowerCase() === value.toLowerCase())) return current;
  return `${current}; ${value}`;
}

function procurementCountModelNumber(detail: string): string {
  const idMatch = /\bID:\s*([A-Z0-9._/-]+)/i.exec(detail);
  if (idMatch?.[1]) return idMatch[1].trim();
  const specMatch = /\bSPEC\s*#:\s*([A-Z0-9._/-]+)/i.exec(detail);
  if (specMatch?.[1]) return specMatch[1].trim();

  const firstToken = detail.trim().split(/\s+/)[0]?.replace(/^[([]+|[)\],.;]+$/g, "");
  if (firstToken && isPlausibleModelNumber(firstToken)) return firstToken;
  return detail.trim();
}

function isProcurementCountTag(value?: string): boolean {
  const text = value?.trim().toUpperCase().replace(/\s+/g, "") ?? "";
  return text.length > 0 && text.length <= 12 && SCHEDULE_TAG_WITH_DIGIT.test(text);
}

function isProcurementCountBoilerplate(text: string): boolean {
  return /^(?:comments?|as specified|lighting\b.*counts?|part number\b.*comments?)$/i.test(
    text.trim()
  );
}

function quoteSectionTag(text: string): string | undefined {
  const typeMatch = /\bTYPE\s+(L\d{1,3}[A-Z]{0,2})\b/i.exec(text);
  if (typeMatch) return typeMatch[1]!.toUpperCase();

  const refMatch = /\bREF(?:ERENCE)?\s*[:#-]?\s*(L\d{1,3}[A-Z]{0,2})\b/i.exec(text);
  if (refMatch) return refMatch[1]!.toUpperCase();

  const headingMatch = /^"?\s*(L\d{1,3}[A-Z]{0,2})(?:\s*[-,]|$)/i.exec(text);
  if (headingMatch && /\b(quotation|lumascape|ecosense|architape|trov|ref)\b/i.test(text)) {
    return headingMatch[1]!.toUpperCase();
  }

  return undefined;
}

function quoteLineFromRow(
  row: string[],
  header: QuoteTableHeader,
  rows: string[][],
  rowIndex: number
): QuoteLine | null {
  const typeLine = quoteLineFromTypeRow(row, rows, rowIndex);
  if (typeLine) return typeLine;

  const description = row[header.descriptionIndex]?.trim() ?? "";
  const quantityText = row[header.quantityIndex]?.trim() ?? "";
  const unitPrice = row[header.unitPriceIndex]?.trim() ?? "";
  const extendedPrice = row[header.amountIndex]?.trim() ?? "";

  if (!description || !quantityText || !unitPrice || !extendedPrice) return null;
  if (/^(subtotal|untaxed amount|tax|total|carriage)$/i.test(description)) return null;
  if (!/\d/.test(quantityText) || !/\d/.test(unitPrice) || !/\d/.test(extendedPrice)) return null;

  return {
    description: description.replace(/^"+|"+$/g, "").trim(),
    extendedPrice,
    quantityText,
    unitPrice,
  };
}

function quoteLineFromTypeRow(row: string[], rows: string[][], rowIndex: number): QuoteLine | null {
  const firstCell = row[0]?.trim() ?? "";
  if (!/\btype\b/i.test(firstCell)) return null;

  const tag = quoteSectionTag(firstCell);
  const quantityText =
    row
      .slice(1)
      .map((cell) => cell.trim())
      .find((cell) => /^\d+(?:[.,]\d+)?(?:\s*(?:unit\(s\)|units?))?$/i.test(cell)) ?? "";
  const prices = quoteMoneyTokens(row.join(" "));
  if (!tag || !quantityText || prices.length < 2) return null;

  const description = quoteDetailDescriptionAfterRow(rows, rowIndex) || firstCell;
  return {
    description,
    extendedPrice: prices[prices.length - 1]!,
    quantityText,
    tag,
    unitPrice: prices[0]!,
  };
}

function quoteDetailDescriptionAfterRow(rows: string[][], rowIndex: number): string {
  const details: string[] = [];
  const maxRows = Math.min(rows.length, rowIndex + 12);
  for (let index = rowIndex + 1; index < maxRows; index += 1) {
    const row = rows[index]!;
    const text = row.join(" ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (quoteTableHeader([row])) break;
    if (/^Type\s+L\d{1,3}[A-Z]{0,2}\b/i.test(text)) break;
    if (/^(subtotal|untaxed amount|tax|total|estimate delivery|special notice)\b/i.test(text)) {
      break;
    }
    if (/^(certifications|colour|height|diameter|outreach|weight|windpressure)\b/i.test(text)) {
      break;
    }
    if (/^consisting of:?$/i.test(text)) continue;
    details.push(text);
    if (details.join(" ").length > 240) break;
  }
  return details.join(" ");
}

function looseQuoteTagFromRow(row: string[]): string | null {
  if (row.length === 0) return null;
  const rowText = row.join(" ").replace(/\s+/g, " ").trim();
  if (!rowText || isLooseQuoteBoilerplateRow(rowText)) return null;

  for (const cell of row) {
    const match = /^\s*(L\d{1,3}[A-Z]{0,2})\s*-?\s*$/i.exec(cell.trim());
    if (match?.[1]) return match[1].toUpperCase();
  }

  return null;
}

function looseQuoteLineFromRows(
  rows: string[][],
  startIndex: number,
  tag: string
): LooseQuoteLine | null {
  const block: string[][] = [];
  let commercial: LooseQuoteCommercialTerms | null = null;
  let commercialIndex = -1;
  const maxRows = Math.min(rows.length, startIndex + 14);

  for (let index = startIndex; index < maxRows; index += 1) {
    const row = rows[index]!;
    const text = row.join(" ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (index > startIndex && looseQuoteTagFromRow(row)) break;
    if (isLooseQuoteBoilerplateRow(text)) {
      if (block.length > 0) break;
      continue;
    }

    block.push(row);
    const rowCommercial = looseQuoteCommercialTermsFromRow(row);
    if (rowCommercial && !commercial) {
      commercial = rowCommercial;
      commercialIndex = block.length - 1;
      break;
    }
  }

  if (!commercial) return null;

  const description = looseQuoteDescriptionFromBlock(block, tag, commercialIndex);
  if (!description) return null;

  return {
    attrs: commercial.attrs,
    description,
    extendedPrice: commercial.extendedPrice,
    quantityText: commercial.quantityText,
    rowIndex: startIndex,
    tag,
    unitPrice: commercial.unitPrice,
  };
}

function looseQuoteCommercialTermsFromRow(row: string[]): LooseQuoteCommercialTerms | null {
  const uomIndex = row.findIndex((cell) => isLooseQuoteUom(cell));
  if (uomIndex > 0) {
    const quantityText = row[uomIndex - 1]?.trim() ?? "";
    const priceCells = row
      .slice(uomIndex + 1)
      .map((cell) => cell.trim())
      .filter(isLooseQuoteMoneyCell);
    if (isLooseQuoteQuantity(quantityText) && priceCells.length > 0) {
      const unitPrice = priceCells[0]!;
      const extendedPrice = priceCells.length > 1 ? priceCells.at(-1)! : unitPrice;
      return {
        attrs: looseQuoteTechnicalAttrs(row.join(" ")),
        extendedPrice,
        quantityText,
        unitPrice,
      };
    }
  }

  const text = row.join(" ").replace(/\s+/g, " ").trim();
  const match =
    /\b(\d+(?:[.,]\d+)?)\s+(Each|Ea\.?|Unit(?:s)?|Meter|Metre|M)\s+((?:[£€$]\s*)?\d[\d,.]*)\s+(?:\d+(?:[.,]\d+)?\s+)?((?:[£€$]\s*)?\d[\d,.]*)\s*$/i.exec(
      text
    );
  if (!match?.[1] || !match[3] || !match[4]) return null;

  return {
    attrs: looseQuoteTechnicalAttrs(text),
    extendedPrice: match[4].trim(),
    quantityText: match[1].trim(),
    unitPrice: match[3].trim(),
  };
}

function looseQuoteDescriptionFromBlock(
  block: string[][],
  tag: string,
  commercialIndex: number
): string {
  const parts: string[] = [];
  const descriptionRows = block.slice(0, Math.max(commercialIndex + 1, 1));

  descriptionRows.forEach((row, index) => {
    const cells = index === 0
      ? row.filter((cell) => looseQuoteStartCellIsDescription(cell, tag))
      : row;
    const commercial = looseQuoteCommercialTermsFromRow(row);
    const uomIndex = cells.findIndex(isLooseQuoteUom);
    const usableCells = commercial
      ? (uomIndex > 1 ? cells.slice(0, uomIndex - 1) : cells).filter(Boolean)
      : cells;
    const text = usableCells
      .map((cell) => cell.trim())
      .filter((cell) => cell && !isLooseQuoteBoilerplateRow(cell) && !isLooseQuoteTagCell(cell, tag))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) parts.push(text);
  });

  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function looseQuoteStartCellIsDescription(cell: string, tag: string): boolean {
  const text = cell.trim();
  if (!text || isLooseQuoteTagCell(text, tag)) return false;
  if (/^\d+$/.test(text)) return false;
  if (/^TMP[_-]/i.test(text)) return false;
  return true;
}

function isLooseQuoteTagCell(cell: string, tag: string): boolean {
  return cell.trim().replace(/\s*-\s*$/, "").toUpperCase() === tag.toUpperCase();
}

function isLooseQuoteBoilerplateRow(text: string): boolean {
  return /^(?:sales quote\b|quotation document\b|project:|external$|unit$|vat$|temp\b|page\s+\d+\s+of\b|orlight is a registered|no\.?\s+line ref\b|colour\s+length\s+price\b)/i.test(
    text.trim()
  );
}

function isLooseQuoteUom(cell: string): boolean {
  return /^(?:each|ea\.?|unit(?:s)?|meter|metre|m|no\.?|nr)$/i.test(cell.trim());
}

function isLooseQuoteQuantity(cell: string): boolean {
  return /^\d+(?:[.,]\d+)?$/.test(cell.trim());
}

function isLooseQuoteMoneyCell(cell: string): boolean {
  return /^(?:[£€$]\s*)?\d[\d,.]*$/.test(cell.trim());
}

function looseQuoteTechnicalAttrs(text: string): TechnicalAttributes {
  const attrs: TechnicalAttributes = {};
  const wattage = /\b(\d+(?:\.\d+)?\s*W)\b/i.exec(text)?.[1];
  const lumens = /\b(\d{2,5}(?:,\d{3})?\s*LM)\b/i.exec(text)?.[1];
  const colorTemp = /\b(\d{4}\s*K)\b/i.exec(text)?.[1];
  const environmentRating = /\b(IP\s*\d{2})\b/i.exec(text)?.[1];
  const length = /\b(\d+(?:\.\d+)?\s*MM)\b/i.exec(text)?.[1];
  const controls = [...text.matchAll(/\b(DALI|DMX|PUSH|SWITCHED|PHASE)\b/gi)]
    .map((match) => match[1]?.toUpperCase())
    .filter((value): value is string => Boolean(value));

  if (wattage) attrs.wattage = wattage.replace(/\s+/g, "");
  if (lumens) attrs.lumens = lumens.replace(/\s+/g, "");
  if (colorTemp) attrs.colorTemp = colorTemp.replace(/\s+/g, "");
  if (environmentRating) attrs.environmentRating = environmentRating.replace(/\s+/g, "");
  if (length) attrs.length = length.replace(/\s+/g, "");
  if (controls.length > 0) attrs.control = [...new Set(controls)].join("/");

  return attrs;
}

function quoteMoneyTokens(text: string): string[] {
  return (
    text
      .match(/(?:[£€$]\s*)?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})/g)
      ?.map((token) => token.replace(/\s+/g, " ").trim()) ?? []
  );
}

function quoteCandidateFromLooseLine(input: {
  file: DocumentFileInput;
  line: LooseQuoteLine;
  pageNumber: number;
  tag: string;
}): FixtureCandidate {
  const quantity = Number.parseFloat(input.line.quantityText.replace(/,/g, ""));
  const modelNumberRaw = quoteModelNumber(input.line.description);
  const manufacturerRaw = quoteManufacturer(input.line.description, input.file.filename);
  const description = quoteDescription(input.line.description);
  const evidenceBase = {
    sourceFileId: input.file.id,
    sourceFileName: input.file.filename,
    pageNumber: input.pageNumber,
    row: input.line.rowIndex,
    evidenceText: `Quote row ${input.tag}: ${input.line.description}`,
    confidence: 0.82,
  };
  let evidence: FixtureEvidence[] = [];
  const attrs: TechnicalAttributes = {
    ...input.line.attrs,
    bidExtendedPrice: input.line.extendedPrice,
    bidUnitPrice: input.line.unitPrice,
  };

  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "tag",
    value: input.tag,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "description",
    value: description,
  });
  if (modelNumberRaw) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "modelNumberRaw",
      value: modelNumberRaw,
    });
  }
  if (manufacturerRaw) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "manufacturerRaw",
      value: manufacturerRaw,
    });
  }
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "quantity",
    value: input.line.quantityText,
  });
  for (const [field, value] of Object.entries(attrs)) {
    if (!value) continue;
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field,
      value,
    });
  }

  return buildCandidate({
    tag: input.tag,
    manufacturerRaw,
    modelNumberRaw,
    description,
    quantity: Number.isFinite(quantity) ? quantity : undefined,
    attrs,
    evidence,
  });
}

function quoteCandidateFromLine(input: {
  file: DocumentFileInput;
  line: QuoteLine;
  pageNumber: number;
  rowIndex: number;
  tag: string;
}): FixtureCandidate {
  const quantity = Number.parseFloat(input.line.quantityText.replace(/,/g, ""));
  const modelNumberRaw = quoteModelNumber(input.line.description);
  const manufacturerRaw = quoteManufacturer(input.line.description, input.file.filename);
  const description = quoteDescription(input.line.description);
  const evidenceBase = {
    sourceFileId: input.file.id,
    sourceFileName: input.file.filename,
    pageNumber: input.pageNumber,
    row: input.rowIndex,
    evidenceText: `Quote row ${input.tag}: ${input.line.description}`,
    confidence: 0.86,
  };
  let evidence: FixtureEvidence[] = [];

  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "tag",
    value: input.tag,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "description",
    value: description,
  });
  if (modelNumberRaw) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "modelNumberRaw",
      value: modelNumberRaw,
    });
  }
  if (manufacturerRaw) {
    evidence = appendEvidence(evidence, {
      ...evidenceBase,
      field: "manufacturerRaw",
      value: manufacturerRaw,
    });
  }
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "quantity",
    value: input.line.quantityText,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "bidUnitPrice",
    value: input.line.unitPrice,
  });
  evidence = appendEvidence(evidence, {
    ...evidenceBase,
    field: "bidExtendedPrice",
    value: input.line.extendedPrice,
  });

  return buildCandidate({
    tag: input.tag,
    manufacturerRaw,
    modelNumberRaw,
    description,
    quantity: Number.isFinite(quantity) ? quantity : undefined,
    attrs: {
      bidUnitPrice: input.line.unitPrice,
      bidExtendedPrice: input.line.extendedPrice,
    },
    evidence,
  });
}

function quoteModelNumber(description: string): string | undefined {
  const bracketed = /^\s*\[([^\]]+)\]/.exec(description);
  if (bracketed?.[1]?.trim()) return bracketed[1].trim();
  const leadingModel = /^\s*(SX\s+\d{2,4}(?:(?:\s+\d{2,4})?-\d+)(?:-[A-Z0-9]+)?(?:\/[A-Z0-9]+)?)\b/i.exec(description);
  if (leadingModel?.[1]?.trim()) return leadingModel[1].trim().replace(/\s+/g, " ");
  const genericModel = looseQuoteModelNumber(description);
  if (genericModel) return genericModel;
  return undefined;
}

function quoteDescription(description: string): string {
  return description
    .replace(/^\s*\[[^\]]+\]\s*/, "")
    .replace(/^\s*SX\s+\d{2,4}(?:(?:\s+\d{2,4})?-\d+)(?:-[A-Z0-9]+)?(?:\/[A-Z0-9]+)?\s+\d+\s*/i, "")
    .replace(/^\s*(?:Driver|RGBW|Interface|Spike)\s+(?=[A-Z0-9])/i, "")
    .trim();
}

function looseQuoteModelNumber(description: string): string | undefined {
  const tokens = description
    .split(/\s+/)
    .map((token) => token.replace(/^[*()[\],;:]+|[()[\],;:]+$/g, "").replace(/-$/, ""))
    .filter(Boolean);

  for (const token of tokens.slice(0, 8)) {
    if (/^TMP[_-]/i.test(token)) continue;
    if (/^\d+$/.test(token)) continue;
    if (/^(?:Driver|RGBW|Interface|Spike|WHITE|RAL|IP\d{2})$/i.test(token)) continue;
    if (!isPlausibleModelNumber(token)) continue;
    return token;
  }
  return undefined;
}

function quoteManufacturer(description: string, filename: string): string | undefined {
  const haystack = `${description} ${filename}`;
  if (/\bselux\b/i.test(haystack)) return "Selux";
  if (/\bcolou?r\s*kinetics\b|\bcolorkinetics\b/i.test(haystack)) return "Colour Kinetics";
  const known = [
    "Orlight",
    "Lumascape",
    "Ecosense",
    "Architape",
    "Ecopac",
    "TROV",
    "Linealux",
  ];
  for (const name of known) {
    if (new RegExp(`\\b${name}\\b`, "i").test(haystack)) {
      if (name === "TROV") return "Ecosense";
      if (name === "Linealux") return "Lumascape";
      return name;
    }
  }
  return undefined;
}

function isQuoteLikePdf(file: DocumentFileInput, unit: PdfExtractionUnit): boolean {
  if (/\b(quote|quotation|proposal|bid)\b/i.test(file.filename)) return true;
  return unit.pages
    .slice(0, 2)
    .some((page) =>
      /\bsales\s+quote\b|\bquotation\s+document\b|\bquote\s+(?:details|no\b|number\b)|\bquotation\s*(?:#|ref\b)|\bquote\s*(?:#|ref\b)|\bproposal\s*#|\bquotation below\b/i.test(
        page.text
      )
    );
}

function candidatesFromTable(file: DocumentFileInput, table: DetectedTable): FixtureCandidate[] {
  const columnMap = table.headers.map((header) => ({
    header,
    field: mapHeaderToField(header),
  }));

  const out: FixtureCandidate[] = [];
  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
    const row = table.rows[rowIndex]!;
    const evidence: FixtureEvidence[] = [];
    const attrs: TechnicalAttributes = {};
    let tag: string | undefined;
    let manufacturerRaw: string | undefined;
    let modelNumberRaw: string | undefined;
    let description: string | undefined;
    let quantity: number | undefined;
    const locations: string[] = [];

    for (let colIndex = 0; colIndex < columnMap.length; colIndex += 1) {
      const { header, field } = columnMap[colIndex]!;
      const value = (row[colIndex] ?? "").trim();
      if (!value) continue;

      const baseEvidence = {
        sourceFileId: file.id,
        sourceFileName: file.filename,
        pageNumber: table.pageNumber,
        sheetName: table.sheetName,
        row: table.headerRowIndex + 1 + rowIndex,
        column: header,
        cell: `${header}:${value}`,
        evidenceText: `${header}: ${value}`,
        confidence: 0.85,
      };
      const fixtureCard = extractFixtureCardFields(value);
      const parsedBlob = applyFixtureCardFields({
        fields: fixtureCard,
        attrs,
        evidence,
        evidenceBase: baseEvidence,
        locations,
      });
      if (isVisualScheduleColumn(header)) {
        if (parsedBlob) continue;
      }

      if (field === "tag" || (!tag && LUMINAIRE_TAG.test(value))) {
        tag = value.toUpperCase();
        evidence.push(...appendEvidence([], { ...baseEvidence, field: "tag", value: tag }));
        continue;
      }
      if (field === "manufacturer") {
        const manufacturer = fixtureCard.manufacturer ?? value;
        manufacturerRaw = pickFixtureValue(manufacturerRaw, manufacturer);
        evidence.push(
          ...appendEvidence([], { ...baseEvidence, field: "manufacturerRaw", value: manufacturer })
        );
        continue;
      }
      if (field === "productName") {
        const productName = fixtureCard.productName ?? value;
        if (fixtureCard.model) {
          modelNumberRaw = pickFixtureValue(modelNumberRaw, fixtureCard.model);
          evidence.push(
            ...appendEvidence([], {
              ...baseEvidence,
              field: "modelNumberRaw",
              value: fixtureCard.model,
            })
          );
        }
        if (productName) {
          evidence.push(
            ...appendEvidence([], { ...baseEvidence, field: "productName", value: productName })
          );
          if (!description) description = productName;
        }
        continue;
      }
      if (field === "model" || field === "catalogNumber") {
        const model = fixtureCard.model ?? value;
        modelNumberRaw = pickFixtureValue(modelNumberRaw, model);
        evidence.push(
          ...appendEvidence([], { ...baseEvidence, field: "modelNumberRaw", value: model })
        );
        continue;
      }
      if (field === "scheduleDescription" || field === "description") {
        const descriptionValue = cleanFixtureCardValue(value);
        if (descriptionValue) {
          description = pickFixtureValue(description, descriptionValue);
          evidence.push(
            ...appendEvidence([], {
              ...baseEvidence,
              field: "description",
              value: descriptionValue,
            })
          );
        }
        continue;
      }
      if (field === "quantity") {
        const qty = Number.parseInt(value, 10);
        if (Number.isFinite(qty)) quantity = qty;
        evidence.push(...appendEvidence([], { ...baseEvidence, field: "quantity", value }));
        continue;
      }
      if (field === "roomOrArea") {
        locations.push(value);
        evidence.push(...appendEvidence([], { ...baseEvidence, field: "location", value }));
        continue;
      }

      if (parsedBlob && isFixtureCardBlobField(field, header)) continue;
      assignTechnicalAttribute(attrs, field, value, evidence, baseEvidence);
    }

    if (
      !isPlausibleFixtureCandidate({
        tag,
        manufacturerRaw,
        modelNumberRaw,
        attrs,
      })
    ) {
      continue;
    }

    out.push(
      buildCandidate({
        tag,
        manufacturerRaw,
        modelNumberRaw,
        description,
        quantity,
        locations,
        attrs,
        evidence,
      })
    );
  }
  return out;
}

function pickFixtureValue(current: string | undefined, next: string): string {
  const existing = current?.trim();
  const candidate = next.trim();
  if (!existing) return candidate;
  if (!candidate) return existing;
  if (existing.includes(candidate)) return existing;
  if (candidate.includes(existing)) return candidate;
  return existing;
}

type FixtureCardFields = {
  manufacturer?: string;
  productName?: string;
  model?: string;
  attrs: Partial<TechnicalAttributes>;
  contacts: Array<{ field: string; value: string }>;
  location?: string;
};

const FIXTURE_CARD_LABEL_PATTERN =
  /(Luminaire lumens output|Colour rendering \(CRI\)|Color rendering \(CRI\)|Colour temperature|Color temperature|Power consumptions?|Power consumption|Cut out required|Recess depth|Spike length|Mounting height|Luminaire code|IP rating|Lamp type|Beam angle|Acessories|Accessories|Company|Contact|Tel\.?\s*no\.?|Tel|email|Range|Finish|Weight|Diameter|Dia|Height|Length|Width|Depth|Location|Control|Efficacy)\s*:/gi;

function extractFixtureCardFields(value: string): FixtureCardFields {
  const fields: FixtureCardFields = { attrs: {}, contacts: [] };
  const labels = extractFixtureCardLabelValues(value);
  for (const { label, value: rawValue } of labels) {
    const clean = cleanFixtureCardValue(rawValue);
    if (!clean) continue;

    switch (normalizeFixtureCardLabel(label)) {
      case "company":
        fields.manufacturer = pickFixtureValue(fields.manufacturer, clean);
        fields.contacts.push({ field: "company", value: clean });
        break;
      case "range":
        fields.productName = pickFixtureValue(fields.productName, clean);
        break;
      case "luminaire code":
        fields.model = pickFixtureValue(fields.model, clean);
        break;
      case "contact":
        fields.contacts.push({ field: "contact", value: clean });
        break;
      case "tel no":
      case "tel":
        fields.contacts.push({ field: "tel no", value: clean });
        break;
      case "email":
        fields.contacts.push({ field: "email", value: clean });
        break;
      case "location":
        fields.location = pickFixtureValue(fields.location, clean);
        break;
      case "control":
        setFixtureCardAttr(fields.attrs, "control", clean);
        setFixtureCardAttr(fields.attrs, "dimming", clean);
        break;
      case "finish":
        setFixtureCardAttr(fields.attrs, "finish", clean);
        break;
      case "ip rating":
        setFixtureCardAttr(fields.attrs, "environmentRating", clean);
        break;
      case "weight":
        setFixtureCardAttr(fields.attrs, "weight", clean);
        break;
      case "lamp type":
        setFixtureCardAttr(fields.attrs, "type", clean);
        break;
      case "luminaire lumens output":
        setFixtureCardAttr(fields.attrs, "lumens", clean);
        break;
      case "power consumption":
      case "power consumptions":
        setFixtureCardAttr(fields.attrs, "wattage", clean);
        break;
      case "colour temperature":
      case "color temperature":
        setFixtureCardAttr(fields.attrs, "colorTemp", clean);
        break;
      case "colour rendering (cri)":
      case "color rendering (cri)":
        setFixtureCardAttr(fields.attrs, "cri", clean);
        break;
      case "efficacy":
        setFixtureCardAttr(fields.attrs, "efficacy", clean);
        break;
      case "beam angle":
        setFixtureCardAttr(fields.attrs, "beamAngle", clean);
        break;
      case "acessories":
      case "accessories":
        setFixtureCardAttr(fields.attrs, "accessories", clean);
        break;
      case "diameter":
      case "dia":
        setFixtureCardAttr(fields.attrs, "diameter", clean);
        break;
      case "height":
        setFixtureCardAttr(fields.attrs, "height", clean);
        break;
      case "length":
        setFixtureCardAttr(fields.attrs, "length", clean);
        break;
      case "width":
        setFixtureCardAttr(fields.attrs, "width", clean);
        break;
      case "depth":
        setFixtureCardAttr(fields.attrs, "depth", clean);
        break;
      case "cut out required":
        setFixtureCardAttr(fields.attrs, "cutOutRequired", clean);
        break;
      case "recess depth":
        setFixtureCardAttr(fields.attrs, "recessDepth", clean);
        break;
      case "spike length":
        setFixtureCardAttr(fields.attrs, "spikeLength", clean);
        break;
      case "mounting height":
        setFixtureCardAttr(fields.attrs, "mounting", clean);
        break;
      default:
        break;
    }
  }
  return fields;
}

function extractFixtureCardLabelValues(value: string): Array<{ label: string; value: string }> {
  const matches = [...value.matchAll(FIXTURE_CARD_LABEL_PATTERN)];
  if (matches.length === 0) return [];

  return matches
    .map((match, index) => {
      const label = match[1] ?? "";
      const valueStart = (match.index ?? 0) + match[0].length;
      const valueEnd = matches[index + 1]?.index ?? value.length;
      return { label, value: value.slice(valueStart, valueEnd) };
    })
    .filter((entry) => entry.label.trim() && entry.value.trim());
}

function normalizeFixtureCardLabel(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ");
}

function cleanFixtureCardValue(value: string): string | undefined {
  const clean = value.replace(/\s+/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  if (!clean || /^n\/?a$/i.test(clean)) return undefined;
  return clean;
}

function setFixtureCardAttr(
  attrs: Partial<TechnicalAttributes>,
  key: keyof TechnicalAttributes,
  value: string
): void {
  const clean = cleanFixtureCardAttributeValue(key, value);
  if (!clean) return;
  attrs[key] = pickFixtureValue(attrs[key], clean);
}

function cleanFixtureCardAttributeValue(
  key: keyof TechnicalAttributes,
  value: string
): string | undefined {
  const clean = value.trim();
  if (!clean) return undefined;
  if (key === "colorTemp") {
    return clean.split(/(?:colou?r\s+rendering|cri|efficacy|luminaire\s+lumens|power\s+consum)/i)[0]?.trim();
  }
  if (key === "cri") {
    return clean.replace(/^\(?CRI\)?\s*/i, "").trim();
  }
  return clean;
}

function applyFixtureCardFields(input: {
  fields: FixtureCardFields;
  attrs: TechnicalAttributes;
  evidence: FixtureEvidence[];
  evidenceBase: Omit<Parameters<typeof appendEvidence>[1], "field" | "value">;
  locations: string[];
}): boolean {
  let applied = false;

  for (const [field, value] of Object.entries(input.fields.attrs)) {
    if (!value) continue;
    const key = field as keyof TechnicalAttributes;
    input.attrs[key] = pickFixtureValue(input.attrs[key], value);
    input.evidence.push(
      ...appendEvidence([], { ...input.evidenceBase, field, value, confidence: 0.88 })
    );
    applied = true;
  }

  for (const contact of input.fields.contacts) {
    input.evidence.push(
      ...appendEvidence([], {
        ...input.evidenceBase,
        field: contact.field,
        value: contact.value,
        confidence: 0.86,
      })
    );
    applied = true;
  }

  if (input.fields.location) {
    input.locations.push(input.fields.location);
    input.evidence.push(
      ...appendEvidence([], {
        ...input.evidenceBase,
        field: "location",
        value: input.fields.location,
        confidence: 0.86,
      })
    );
    applied = true;
  }

  return applied;
}

function isFixtureCardBlobField(field: string | null, header: string): boolean {
  if (/general\s+information|product\s+range|lamp|dimensions/i.test(header)) return true;
  return field === "lampType" || field === "productName" || field === "dimensions";
}

function isVisualScheduleColumn(header: string): boolean {
  return /\b(luminaire\s+image|image|diagram|photometric)\b/i.test(header);
}

function isPlausibleFixtureCandidate(input: {
  tag?: string;
  manufacturerRaw?: string;
  modelNumberRaw?: string;
  attrs?: TechnicalAttributes;
}): boolean {
  const hasManufacturer = isPlausibleManufacturer(input.manufacturerRaw);
  const hasModel = isPlausibleModelNumber(input.modelNumberRaw);

  if (isPlausibleScheduleTag(input.tag)) {
    return hasManufacturer || hasModel || Object.values(input.attrs ?? {}).some(Boolean);
  }

  if (isLetterOnlyTag(input.tag)) {
    return hasManufacturer && hasModel;
  }

  return false;
}

function isPlausibleScheduleTag(value?: string): boolean {
  const text = value?.trim().toUpperCase().replace(/\s+/g, "") ?? "";
  return text.length > 0 && text.length <= 12 && SCHEDULE_TAG_WITH_DIGIT.test(text);
}

function isLetterOnlyTag(value?: string): boolean {
  const text = value?.trim().toUpperCase() ?? "";
  return text.length > 0 && LETTER_ONLY_TAG.test(text);
}

function isPlausibleManufacturer(value?: string): boolean {
  const text = normalizedIdentityValue(value);
  if (!text || GENERIC_IDENTITY_VALUES.has(text)) return false;
  if (text.length < 3 || text.length > 80) return false;
  if (text.split(/\s+/).length > 6) return false;
  return /[a-z]/i.test(text);
}

function isPlausibleModelNumber(value?: string): boolean {
  const text = normalizedIdentityValue(value);
  if (!text || GENERIC_IDENTITY_VALUES.has(text)) return false;
  const compact = text.replace(/[\s./-]+/g, "");
  if (compact.length < 3 || compact.length > 48) return false;
  return /\d/.test(compact) || /[-./]/.test(value ?? "");
}

function normalizedIdentityValue(value?: string): string {
  return value?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
}

function candidatesFromPageText(
  file: DocumentFileInput,
  unit: PdfExtractionUnit
): FixtureCandidate[] {
  const byTag = new Map<
    string,
    { tag: string; pageNumber: number; occurrenceCount: number; evidenceText: string }
  >();
  const countQuantities = isDrawingLikeFile(file.filename);

  for (const page of unit.pages) {
    const tags = collectDrawingTags(page.text, page.pageNumber);
    for (const stub of tags) {
      const existing = byTag.get(stub.tag);
      if (!existing) {
        byTag.set(stub.tag, {
          tag: stub.tag,
          pageNumber: stub.pageNumber,
          occurrenceCount: stub.occurrenceCount,
          evidenceText: stub.evidenceText,
        });
        continue;
      }
      existing.occurrenceCount += stub.occurrenceCount;
      existing.evidenceText = `${existing.evidenceText}; ${stub.evidenceText}`;
    }
  }

  return [...byTag.values()].map((stub) => {
    let evidence = appendEvidence([], {
      field: "tag",
      value: stub.tag,
      sourceFileId: file.id,
      sourceFileName: file.filename,
      pageNumber: stub.pageNumber,
      evidenceText: stub.evidenceText,
      confidence: countQuantities ? 0.5 : 0.35,
    });

    if (countQuantities && stub.occurrenceCount > 0) {
      evidence = appendEvidence(evidence, {
        field: "quantity",
        value: String(stub.occurrenceCount),
        sourceFileId: file.id,
        sourceFileName: file.filename,
        pageNumber: stub.pageNumber,
        evidenceText: `${stub.occurrenceCount} occurrence(s) of ${stub.tag} on tagged layout/RCP text`,
        confidence: 0.55,
      });
    }

    return buildCandidate({
      tag: stub.tag,
      quantity: countQuantities ? stub.occurrenceCount : undefined,
      evidence,
    });
  });
}

/** Future RCP/drawing tag counting — stub collects tags from page text only. */
export function collectDrawingTags(text: string, pageNumber: number): DrawingTagStub[] {
  const byTag = new Map<string, number>();
  const re = /\b(L\d{1,2}[A-Z]{0,2})\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const tag = match[1]!.toUpperCase();
    byTag.set(tag, (byTag.get(tag) ?? 0) + 1);
  }
  return [...byTag.entries()].map(([tag, occurrenceCount]) => ({
    tag,
    pageNumber,
    occurrenceCount,
    confidence: occurrenceCount > 1 ? 0.5 : 0.35,
    evidenceText: `${occurrenceCount} occurrence(s) of tag ${tag} found in page text`,
  }));
}

function isDrawingLikeFile(filename: string): boolean {
  const normalized = filename.replace(/[_-]+/g, " ");
  if (/\b(report|schedule|specification|spec\s+book|catalog|submittal|quote|control)\b/i.test(normalized)) {
    return false;
  }
  return /\bDR\b|\bdrawing\b|\blayout\b|\breflected\s+ceiling\b|\bRCP\b|\bplan\b/i.test(
    normalized
  );
}

function assignTechnicalAttribute(
  attrs: TechnicalAttributes,
  field: string | null,
  value: string,
  evidence: FixtureEvidence[],
  base: Omit<Parameters<typeof appendEvidence>[1], "field" | "value">
): void {
  const map: Record<string, keyof TechnicalAttributes> = {
    wattage: "wattage",
    load: "wattage",
    voltage: "voltage",
    mounting: "mounting",
    size: "size",
    length: "length",
    dimensions: "dimensions",
    width: "width",
    height: "height",
    depth: "depth",
    diameter: "diameter",
    cutOutRequired: "cutOutRequired",
    recessDepth: "recessDepth",
    spikeLength: "spikeLength",
    weight: "weight",
    dimming: "dimming",
    colorTemp: "colorTemp",
    efficacy: "efficacy",
    lumens: "lumens",
    driver: "driver",
    lampType: "type",
    finish: "finish",
    cri: "cri",
    beamAngle: "beamAngle",
    lens: "lens",
    emergency: "emergency",
    environmentRating: "environmentRating",
    certifications: "certifications",
    distribution: "distribution",
    accessories: "accessories",
    control: "control",
    bidUnitPrice: "bidUnitPrice",
    bidTax: "bidTax",
    bidExtendedPrice: "bidExtendedPrice",
    bidTotal: "bidTotal",
    bidLeadTime: "bidLeadTime",
    bidAlternate: "bidAlternate",
    bidNotes: "bidNotes",
    bidderCompany: "bidderCompany",
    bidderContact: "bidderContact",
    bidTimestamp: "bidTimestamp",
  };
  const key = field ? map[field] : undefined;
  if (!key) return;
  attrs[key] = pickFixtureValue(attrs[key], value);
  evidence.push(...appendEvidence([], { ...base, field: key, value }));
}

function buildCandidate(input: {
  tag?: string;
  manufacturerRaw?: string;
  modelNumberRaw?: string;
  description?: string;
  quantity?: number;
  locations?: string[];
  attrs?: TechnicalAttributes;
  contacts?: FixtureContact[];
  evidence?: FixtureEvidence[];
}): FixtureCandidate {
  const manufacturerNormalized = input.manufacturerRaw
    ? normalizeManufacturerName(input.manufacturerRaw)
    : undefined;
  const modelNumberCleanGuess = input.modelNumberRaw
    ? cleanModelGuess(input.modelNumberRaw)
    : undefined;
  const id = stableFixtureCandidateId(input, modelNumberCleanGuess);

  return {
    id,
    tag: input.tag,
    manufacturerRaw: input.manufacturerRaw,
    manufacturerNormalized,
    modelNumberRaw: input.modelNumberRaw,
    modelNumberCleanGuess,
    description: input.description,
    quantity: input.quantity,
    locations: input.locations ?? [],
    drawingRefs: [],
    technicalAttributes: input.attrs ?? {},
    contacts: input.contacts ?? [],
    images: [],
    evidence: input.evidence ?? [],
    conflicts: [],
    missingRequiredFields: [],
    confidence: scoreCandidateConfidence(input),
    status: "low_confidence_extraction",
    searchHints: [],
  };
}

function stableFixtureCandidateId(
  input: {
    tag?: string;
    manufacturerRaw?: string;
    modelNumberRaw?: string;
    description?: string;
    quantity?: number;
    locations?: string[];
    attrs?: TechnicalAttributes;
    contacts?: FixtureContact[];
    evidence?: FixtureEvidence[];
  },
  modelNumberCleanGuess?: string
): string {
  const tagPart = slugForFixtureIdPart(input.tag ?? "row");
  const modelPart = slugForFixtureIdPart(input.modelNumberRaw ?? modelNumberCleanGuess ?? "unknown");
  const evidenceParts = (input.evidence ?? [])
    .filter((item) => ["tag", "modelNumberRaw", "quantity"].includes(item.field))
    .slice(0, 8)
    .map((item) =>
      [
        item.sourceFileId,
        item.sourceFileName,
        item.pageNumber,
        item.sheetName,
        item.row,
        item.column,
        item.cell,
        item.field,
      ]
        .filter((part) => part != null && String(part).trim().length > 0)
        .join(":")
    );
  const hash = stableBase36Hash(
    [
      input.tag,
      input.modelNumberRaw,
      modelNumberCleanGuess,
      input.quantity,
      ...(input.locations ?? []),
      ...evidenceParts,
    ]
      .map((part) => String(part ?? "").trim().toLowerCase())
      .join("\x1f")
  );
  return `${tagPart}-${modelPart}-${hash}`;
}

function stableBase36Hash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(7, "0").slice(0, 8);
}

export function normalizeManufacturerName(raw: string): string {
  const domain = lookupKnownManufacturerDomain(raw);
  if (domain?.includes("acuitybrands")) {
    if (/lithonia/i.test(raw)) return "Lithonia Lighting";
    if (/peerless/i.test(raw)) return "Peerless Lighting";
    if (/gotham/i.test(raw)) return "Gotham Lighting";
    return "Acuity Brands";
  }
  return raw.trim().replace(/\s+/g, " ");
}

export function cleanModelGuess(raw: string): string {
  return raw.trim().replace(/\s+/g, "-").replace(/-+/g, "-");
}

function scoreCandidateConfidence(input: {
  tag?: string;
  manufacturerRaw?: string;
  modelNumberRaw?: string;
  evidence?: FixtureEvidence[];
}): number {
  let score = 0.2;
  if (input.tag) score += 0.2;
  if (input.manufacturerRaw) score += 0.2;
  if (input.modelNumberRaw) score += 0.25;
  if ((input.evidence?.length ?? 0) > 2) score += 0.1;
  return Math.min(0.95, score);
}

function mergeCandidatesByTag(candidates: FixtureCandidate[]): FixtureCandidate[] {
  const byTag = new Map<string, FixtureCandidate[]>();
  const noTag: FixtureCandidate[] = [];

  for (const candidate of candidates) {
    if (!candidate.tag) {
      noTag.push(candidate);
      continue;
    }
    const list = byTag.get(candidate.tag) ?? [];
    list.push(candidate);
    byTag.set(candidate.tag, list);
  }

  const merged: FixtureCandidate[] = [];
  for (const group of byTag.values()) {
    if (group.length === 1) {
      merged.push(group[0]!);
      continue;
    }
    if (group.some(hasCommercialBidPricing)) {
      merged.push(...group);
      continue;
    }
    const conflict = group.some(
      (item, idx) => idx > 0 && hasStrongIdentityConflict(group[0]!, item)
    );
    if (conflict) {
      merged.push(...group);
      continue;
    }
    merged.push(group.reduce((acc, item) => mergeTwoCandidates(acc, item)));
  }

  return [...merged, ...noTag];
}

function hasCommercialBidPricing(candidate: FixtureCandidate): boolean {
  return Boolean(
    candidate.technicalAttributes.bidUnitPrice?.trim() ||
      candidate.technicalAttributes.bidExtendedPrice?.trim()
  );
}

function mergeTwoCandidates(a: FixtureCandidate, b: FixtureCandidate): FixtureCandidate {
  const modelNumberRaw = mergeCandidateModelNumber(a, b);
  return {
    ...a,
    manufacturerRaw: a.manufacturerRaw ?? b.manufacturerRaw,
    manufacturerNormalized: a.manufacturerNormalized ?? b.manufacturerNormalized,
    modelNumberRaw,
    modelNumberCleanGuess:
      modelNumberRaw === a.modelNumberRaw
        ? a.modelNumberCleanGuess
        : b.modelNumberCleanGuess ?? (modelNumberRaw ? cleanModelGuess(modelNumberRaw) : undefined),
    description: mergeCandidateDescription(a.description, b.description),
    quantity: mergeCandidateQuantity(a, b),
    locations: [...new Set([...a.locations, ...b.locations])],
    technicalAttributes: { ...b.technicalAttributes, ...a.technicalAttributes },
    evidence: [...a.evidence, ...b.evidence],
    confidence: Math.max(a.confidence, b.confidence),
  };
}

function hasStrongIdentityConflict(a: FixtureCandidate, b: FixtureCandidate): boolean {
  if (a.manufacturerRaw && b.manufacturerRaw && a.manufacturerRaw !== b.manufacturerRaw) {
    return true;
  }
  if (!a.modelNumberRaw || !b.modelNumberRaw || a.modelNumberRaw === b.modelNumberRaw) {
    return false;
  }
  return !isWeakScheduleModelValue(a.modelNumberRaw, a.tag) &&
    !isWeakScheduleModelValue(b.modelNumberRaw, b.tag);
}

function mergeCandidateModelNumber(
  a: FixtureCandidate,
  b: FixtureCandidate
): string | undefined {
  if (!a.modelNumberRaw) {
    return b.modelNumberRaw &&
      isWeakScheduleModelValue(b.modelNumberRaw, b.tag) &&
      hasFixtureCardIdentity(a)
      ? undefined
      : b.modelNumberRaw;
  }
  if (!b.modelNumberRaw) {
    return isWeakScheduleModelValue(a.modelNumberRaw, a.tag) && hasFixtureCardIdentity(b)
      ? undefined
      : a.modelNumberRaw;
  }
  const aWeak = isWeakScheduleModelValue(a.modelNumberRaw, a.tag);
  const bWeak = isWeakScheduleModelValue(b.modelNumberRaw, b.tag);
  if (aWeak && !bWeak) return b.modelNumberRaw;
  if (bWeak && !aWeak) return a.modelNumberRaw;
  if (!a.manufacturerRaw && b.manufacturerRaw) return b.modelNumberRaw;
  return a.modelNumberRaw;
}

function hasFixtureCardIdentity(candidate: FixtureCandidate): boolean {
  return Boolean(
    candidate.manufacturerRaw ||
      candidate.evidence.some((item) => item.field === "productName" || item.field === "modelNumberRaw")
  );
}

function isWeakScheduleModelValue(value: string | undefined, tag: string | undefined): boolean {
  const clean = value?.trim();
  if (!clean) return true;
  const normalizedTag = tag?.trim().toUpperCase();
  if (normalizedTag && clean.toUpperCase() === normalizedTag) return true;
  if (normalizedTag && clean.toUpperCase().startsWith(`${normalizedTag} `)) return true;
  if (!/[0-9]/.test(clean) && !/[./-]/.test(clean)) return true;
  return false;
}

function mergeCandidateDescription(
  a: string | undefined,
  b: string | undefined
): string | undefined {
  if (!a?.trim()) return b;
  if (!b?.trim()) return a;
  const aWeak = isWeakScheduleDescription(a);
  const bWeak = isWeakScheduleDescription(b);
  if (aWeak && !bWeak) return b;
  if (bWeak && !aWeak) return a;
  return b.length > a.length * 1.4 ? b : a;
}

function isWeakScheduleDescription(value: string): boolean {
  const text = value.trim();
  if (/^L\d{1,2}[A-Z]?\s+\d/.test(text)) return true;
  if (/\bLED\s+(?:DALI|PHASE|on\/off)\b/i.test(text) && /\b0\s+100\b/.test(text)) return true;
  if (/^N\/?A$/i.test(text)) return true;
  return false;
}

function mergeCandidateQuantity(a: FixtureCandidate, b: FixtureCandidate): number | undefined {
  if (a.quantity == null) return b.quantity;
  if (b.quantity == null) return a.quantity;
  if (hasNonDrawingQuantityEvidence(a)) return a.quantity;
  if (hasNonDrawingQuantityEvidence(b)) return b.quantity;
  if (hasDrawingQuantityEvidence(a) && hasDrawingQuantityEvidence(b)) {
    return a.quantity + b.quantity;
  }
  return a.quantity;
}

function hasDrawingQuantityEvidence(candidate: FixtureCandidate): boolean {
  return candidate.evidence.some(
    (item) => item.field === "quantity" && isDrawingLikeFile(item.sourceFileName)
  );
}

function hasNonDrawingQuantityEvidence(candidate: FixtureCandidate): boolean {
  return candidate.evidence.some(
    (item) => item.field === "quantity" && !isDrawingLikeFile(item.sourceFileName)
  );
}
