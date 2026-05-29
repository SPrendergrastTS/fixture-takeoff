import {
  lookupKnownManufacturerDomain,
  normalizeManufacturerKey,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import { isLabelOnlyScheduleValue } from "@/lib/services/fixture-intake/bpr-lamp-metrics";
import { slugForFixtureIdPart } from "@/lib/fixture-intake/fixture-paths";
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
  const candidates: FixtureCandidate[] = [];

  for (const unit of input.pdfUnits) {
    const file = fileById.get(unit.fileId);
    if (!file) continue;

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
  }

  return mergeCandidatesByTag(candidates);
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
  const mounting = fields.mounting?.trim();
  const remarks = fields.remarks?.trim();
  const lumens = fields.lumens?.trim();
  const attrs: TechnicalAttributes = {
    type: fields.lampType,
    mounting: mounting && !isLabelOnlyScheduleValue(mounting) ? mounting : undefined,
    wattage: fields.wattage ?? fields.load,
    lumens: lumens && /\d/.test(lumens) ? lumens : undefined,
    voltage: fields.voltage,
    driver: fields.driver,
    dimming: fields.dimming,
    colorTemp: fields.colorTemp,
  };

  if (remarks && /^\d{2,3}\+?$/.test(remarks)) {
    attrs.cri = remarks.replace(/\+$/, "");
  }

  return attrs;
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

      if (field === "tag" || (!tag && LUMINAIRE_TAG.test(value))) {
        tag = value.toUpperCase();
        evidence.push(...appendEvidence([], { ...baseEvidence, field: "tag", value: tag }));
        continue;
      }
      if (field === "manufacturer") {
        manufacturerRaw = value;
        evidence.push(
          ...appendEvidence([], { ...baseEvidence, field: "manufacturerRaw", value })
        );
        continue;
      }
      if (field === "model" || field === "catalogNumber") {
        modelNumberRaw = value;
        evidence.push(
          ...appendEvidence([], { ...baseEvidence, field: "modelNumberRaw", value })
        );
        continue;
      }
      if (field === "scheduleDescription" || field === "description") {
        description = value;
        evidence.push(...appendEvidence([], { ...baseEvidence, field: "description", value }));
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
  const out: FixtureCandidate[] = [];
  for (const page of unit.pages) {
    const tags = collectDrawingTags(page.text, page.pageNumber);
    for (const stub of tags) {
      if (out.some((c) => c.tag === stub.tag)) continue;
      out.push(
        buildCandidate({
          tag: stub.tag,
          evidence: appendEvidence([], {
            field: "tag",
            value: stub.tag,
            sourceFileId: file.id,
            sourceFileName: file.filename,
            pageNumber: page.pageNumber,
            evidenceText: stub.evidenceText,
            confidence: stub.confidence,
          }),
        })
      );
    }
  }
  return out;
}

/** Future RCP/drawing tag counting — stub collects tags from page text only. */
export function collectDrawingTags(text: string, pageNumber: number): DrawingTagStub[] {
  const tags: DrawingTagStub[] = [];
  const seen = new Set<string>();
  const re = /\b(L\d{1,2}[A-Z]{0,2})\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const tag = match[1]!.toUpperCase();
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push({
      tag,
      pageNumber,
      confidence: 0.35,
      evidenceText: `Tag ${tag} found in page text (drawing count not verified)`,
    });
  }
  return tags;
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
    dimming: "dimming",
    colorTemp: "colorTemp",
    lumens: "lumens",
    driver: "driver",
    lampType: "type",
    finish: "finish",
    cri: "cri",
  };
  const key = field ? map[field] : undefined;
  if (!key) return;
  attrs[key] = value;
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
  evidence?: FixtureEvidence[];
}): FixtureCandidate {
  const manufacturerNormalized = input.manufacturerRaw
    ? normalizeManufacturerName(input.manufacturerRaw)
    : undefined;
  const modelNumberCleanGuess = input.modelNumberRaw
    ? cleanModelGuess(input.modelNumberRaw)
    : undefined;

  return {
    id: `${slugForFixtureIdPart(input.tag ?? "row")}-${slugForFixtureIdPart(input.modelNumberRaw ?? "unknown")}-${Math.random().toString(36).slice(2, 8)}`,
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
    contacts: [],
    images: [],
    evidence: input.evidence ?? [],
    conflicts: [],
    missingRequiredFields: [],
    confidence: scoreCandidateConfidence(input),
    status: "low_confidence_extraction",
    searchHints: [],
  };
}

export function normalizeManufacturerName(raw: string): string {
  const key = normalizeManufacturerKey(raw);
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
    const conflict = group.some(
      (item, idx) =>
        idx > 0 &&
        ((group[0]?.manufacturerRaw &&
          item.manufacturerRaw &&
          group[0].manufacturerRaw !== item.manufacturerRaw) ||
          (group[0]?.modelNumberRaw &&
            item.modelNumberRaw &&
            group[0].modelNumberRaw !== item.modelNumberRaw))
    );
    if (conflict) {
      merged.push(...group);
      continue;
    }
    merged.push(group.reduce((acc, item) => mergeTwoCandidates(acc, item)));
  }

  return [...merged, ...noTag];
}

function mergeTwoCandidates(a: FixtureCandidate, b: FixtureCandidate): FixtureCandidate {
  return {
    ...a,
    manufacturerRaw: a.manufacturerRaw ?? b.manufacturerRaw,
    manufacturerNormalized: a.manufacturerNormalized ?? b.manufacturerNormalized,
    modelNumberRaw: a.modelNumberRaw ?? b.modelNumberRaw,
    modelNumberCleanGuess: a.modelNumberCleanGuess ?? b.modelNumberCleanGuess,
    description: a.description ?? b.description,
    quantity: a.quantity ?? b.quantity,
    locations: [...new Set([...a.locations, ...b.locations])],
    technicalAttributes: { ...b.technicalAttributes, ...a.technicalAttributes },
    evidence: [...a.evidence, ...b.evidence],
    confidence: Math.max(a.confidence, b.confidence),
  };
}
