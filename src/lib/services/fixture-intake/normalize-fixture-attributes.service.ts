import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  normalizeExtraFieldValue,
  type CanonicalScheduleField,
} from "@/schemas/fixtureScheduleColumns";
import {
  isLabelOnlyScheduleValue,
  stripScheduleValuePrefix,
} from "@/lib/services/fixture-intake/bpr-lamp-metrics";
import { parseLampColumnAttributes } from "@/lib/services/fixture-intake/lamp-column-parser";
import type {
  FixtureCandidate,
  FixtureContact,
  FixtureEvidence,
  TechnicalAttributes,
} from "@/lib/services/fixture-intake/types";

const BLOB_EVIDENCE_FIELDS = new Set([
  "lampType",
  "remarks",
  "description",
  "scheduleDescription",
  "productName",
]);

const DIRECT_EVIDENCE_ATTR_MAP: Record<string, keyof TechnicalAttributes> = {
  lumens: "lumens",
  colorTemp: "colorTemp",
  cri: "cri",
  efficacy: "efficacy",
  wattage: "wattage",
  voltage: "voltage",
  mounting: "mounting",
  dimming: "dimming",
  driver: "driver",
  finish: "finish",
  lampType: "type",
  type: "type",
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
  beamAngle: "beamAngle",
  distribution: "distribution",
  lens: "lens",
  emergency: "emergency",
  environmentRating: "environmentRating",
  certifications: "certifications",
  accessories: "accessories",
  control: "control",
  remarks: "remarks",
  bidUnitPrice: "bidUnitPrice",
  bidTax: "bidTax",
  bidExtendedPrice: "bidExtendedPrice",
  bidTotal: "bidTotal",
  bidLeadTime: "bidLeadTime",
  bidAlternate: "bidAlternate",
  bidNotes: "bidNotes",
  bidderCompany: "bidderCompany",
  bidderName: "bidderCompany",
  bidderContact: "bidderContact",
  bidTimestamp: "bidTimestamp",
};

const EVIDENCE_FIELD_ALIASES: Record<string, keyof TechnicalAttributes> = {
  "bid company": "bidderCompany",
  "bid contact": "bidderContact",
  "bid date": "bidTimestamp",
  "bid tax": "bidTax",
  "bid timestamp": "bidTimestamp",
  "bid total": "bidTotal",
  "bidder": "bidderCompany",
  "bidder company": "bidderCompany",
  "bidder contact": "bidderContact",
  "bidder contact name": "bidderContact",
  "bidder name": "bidderCompany",
  beam: "beamAngle",
  "beam angle": "beamAngle",
  "accessories": "accessories",
  "acessories": "accessories",
  "color rendering": "cri",
  "color rendering cri": "cri",
  "color temperature": "colorTemp",
  "colour rendering": "cri",
  "colour rendering cri": "cri",
  "colour temperature": "colorTemp",
  "cri": "cri",
  "cct": "colorTemp",
  "control": "control",
  "cut out": "cutOutRequired",
  "cut out required": "cutOutRequired",
  "cutout": "cutOutRequired",
  "cutout required": "cutOutRequired",
  "depth": "depth",
  "diam": "diameter",
  "dia": "diameter",
  "diameter": "diameter",
  "dimension": "dimensions",
  "dimensions": "dimensions",
  "distribution": "distribution",
  "emergency": "emergency",
  "environment": "environmentRating",
  "environment rating": "environmentRating",
  "fixture diameter": "diameter",
  "fixture height": "height",
  "fixture width": "width",
  "ip": "environmentRating",
  "ip rating": "environmentRating",
  "ingress protection": "environmentRating",
  "ingress protection ip rating": "environmentRating",
  "efficacy": "efficacy",
  "lumens per watt": "efficacy",
  "lm per watt": "efficacy",
  "finish": "finish",
  "lamp": "type",
  "lamp type": "type",
  "lens": "lens",
  "light distribution": "distribution",
  "delivered lumens": "lumens",
  "lumen output": "lumens",
  "lumens output": "lumens",
  "luminaire lumens output": "lumens",
  "luminaire lumen output": "lumens",
  "luminiare lumens output": "lumens",
  "luminous flux": "lumens",
  "mount": "mounting",
  "mounting": "mounting",
  "optic": "distribution",
  "optics": "distribution",
  "overall depth": "depth",
  "overall diameter": "diameter",
  "overall height": "height",
  "overall width": "width",
  "power consumption": "wattage",
  "power consumptions": "wattage",
  "recess depth": "recessDepth",
  "recessed depth": "recessDepth",
  "note": "bidNotes",
  "notes": "bidNotes",
  "prepared by": "bidderCompany",
  "proposal date": "bidTimestamp",
  "quote date": "bidTimestamp",
  "quoted by": "bidderCompany",
  "quotation date": "bidTimestamp",
  "comment": "bidNotes",
  "comments": "bidNotes",
  "source": "type",
  "spike length": "spikeLength",
  "type": "type",
  "submitted by": "bidderCompany",
  "submitted date": "bidTimestamp",
  "supplier": "bidderCompany",
  "supplier contact": "bidderContact",
  "supplier name": "bidderCompany",
  "vendor": "bidderCompany",
  "vendor contact": "bidderContact",
  "vendor name": "bidderCompany",
  "voltage": "voltage",
  "wattage": "wattage",
  "watt": "wattage",
  "watts": "wattage",
  "weight": "weight",
  "width": "width",
  "wt": "weight",
};

const CANONICAL_FIELD_LABELS: Record<string, string> = {
  tag: "Tag",
  manufacturer: "Manufacturer",
  model: "Model",
  product: "Product",
  description: "Description",
  quantity: "Quantity",
  location: "Location",
  type: "Source",
  mounting: "Mounting",
  size: "Size",
  length: "Length",
  dimensions: "Dimensions",
  diameter: "Diameter",
  width: "Width",
  height: "Height",
  depth: "Depth",
  cutOutRequired: "Cut out required",
  recessDepth: "Recess depth",
  spikeLength: "Spike length",
  weight: "Weight",
  wattage: "Wattage",
  efficacy: "Efficacy",
  lumens: "Lumens",
  voltage: "Voltage",
  driver: "Driver",
  dimming: "Dimming",
  colorTemp: "Color temp",
  cri: "CRI",
  finish: "Finish",
  distribution: "Distribution",
  beamAngle: "Beam angle",
  lens: "Lens",
  emergency: "Emergency",
  environmentRating: "Environment",
  certifications: "Certifications",
  accessories: "Accessories",
  control: "Control",
  bidderCompany: "Bidder company",
  bidderContact: "Bidder contact",
  bidTimestamp: "Bid timestamp",
};

const CANONICAL_FIELD_ORDER = [
  "tag",
  "manufacturer",
  "model",
  "product",
  "description",
  "quantity",
  "location",
  "type",
  "mounting",
  "size",
  "length",
  "dimensions",
  "diameter",
  "width",
  "height",
  "depth",
  "cutOutRequired",
  "recessDepth",
  "spikeLength",
  "weight",
  "wattage",
  "efficacy",
  "lumens",
  "voltage",
  "driver",
  "dimming",
  "colorTemp",
  "cri",
  "finish",
  "distribution",
  "beamAngle",
  "lens",
  "emergency",
  "environmentRating",
  "certifications",
  "accessories",
  "control",
  "bidderCompany",
  "bidderContact",
  "bidTimestamp",
] as const;

export function normalizeFixtureCandidates(candidates: FixtureCandidate[]): FixtureCandidate[] {
  return candidates.map(normalizeFixtureCandidate);
}

export function normalizeFixtureCandidate(candidate: FixtureCandidate): FixtureCandidate {
  const technicalAttributes = mergeNormalizedTechnicalAttributes(
    candidate.technicalAttributes ?? {},
    candidate.evidence
  );

  return {
    ...candidate,
    technicalAttributes,
    contacts: mergeCandidateContactsFromEvidence(candidate.contacts ?? [], candidate.evidence),
    searchHints: refreshSearchHints(candidate, technicalAttributes),
  };
}

export function normalizeFixtureSeedFromEvidence(seed: FixtureSeed): FixtureSeed {
  const evidence: FixtureEvidence[] = seed.sourceEvidence.map((item) => ({
    field: item.fieldName,
    value: item.value ?? "",
    sourceFileId: item.sourceFile,
    sourceFileName: item.sourceFile,
    ...(item.page != null ? { pageNumber: item.page } : {}),
    ...(item.sheet ? { sheetName: item.sheet } : {}),
    ...(item.row != null ? { row: item.row } : {}),
    ...(item.column ? { column: item.column } : {}),
    evidenceText: item.rawText,
    confidence: 0.85,
  }));
  const technicalAttributes = mergeNormalizedTechnicalAttributes(
    (seed.technicalAttributes ?? {}) as TechnicalAttributes,
    evidence
  );

  return {
    ...seed,
    technicalAttributes,
    contacts: mergeSeedContactsFromEvidence(seed.contacts ?? [], evidence),
  };
}

type ContactSlot = "name" | "company" | "email" | "phone";

const CONTACT_FIELD_ALIASES: Record<string, ContactSlot> = {
  contact: "name",
  "contact name": "name",
  company: "company",
  email: "email",
  "e mail": "email",
  "email address": "email",
  tel: "phone",
  "tel no": "phone",
  "tel no.": "phone",
  telephone: "phone",
  phone: "phone",
  "phone no": "phone",
  "phone number": "phone",
};

function emailDomain(email: string | undefined): string | undefined {
  const domain = email?.split("@")[1]?.trim().toLowerCase();
  return domain || undefined;
}

function contactSlotFromEvidenceField(field: string): ContactSlot | null {
  const normalized = normalizeScheduleEvidenceField(field).replace(/\./g, "");
  return CONTACT_FIELD_ALIASES[normalized] ?? null;
}

function extractContactFromEvidence(evidence: FixtureEvidence[]): FixtureContact | null {
  const contact: Partial<FixtureContact> = {};
  const contactEvidence: FixtureEvidence[] = [];

  for (const item of evidence) {
    const rawValue = item.value?.trim();
    if (!rawValue || isLabelOnlyScheduleValue(rawValue)) continue;

    const slot = contactSlotFromEvidenceField(item.field);
    if (!slot) continue;

    const cleaned = stripScheduleValuePrefix(rawValue);
    if (!cleaned || isLabelOnlyScheduleValue(cleaned)) continue;

    if (!contact[slot]) {
      contact[slot] = cleaned;
    }
    contactEvidence.push(item);
  }

  if (!contact.email && contact.name?.includes("@")) {
    contact.email = contact.name;
    delete contact.name;
  }
  if (!contact.domain) {
    contact.domain = emailDomain(contact.email);
  }

  if (!contact.name && !contact.email && !contact.phone) {
    return null;
  }

  return {
    ...(contact.name ? { name: contact.name } : {}),
    ...(contact.company ? { company: contact.company } : {}),
    ...(contact.email ? { email: contact.email } : {}),
    ...(contact.phone ? { phone: contact.phone } : {}),
    ...(contact.domain ? { domain: contact.domain } : {}),
    roleGuess: "rep",
    confidence: contactEvidence.length >= 2 ? 0.78 : 0.62,
    evidence: contactEvidence,
  };
}

function contactIdentity(contact: Partial<FixtureContact> | Record<string, string>): string {
  const email = String(contact.email ?? "").trim().toLowerCase();
  if (email) return `email:${email}`;

  const phone = String(contact.phone ?? "").replace(/\D+/g, "");
  if (phone) return `phone:${phone}`;

  const name = String(contact.name ?? "").trim().toLowerCase();
  const company = String(contact.company ?? "").trim().toLowerCase();
  const domain = String(contact.domain ?? "").trim().toLowerCase();
  return `${name}|${company}|${domain}`;
}

function mergeCandidateContactsFromEvidence(
  existing: FixtureContact[],
  evidence: FixtureEvidence[]
): FixtureContact[] {
  const extracted = extractContactFromEvidence(evidence);
  if (!extracted) return existing;

  const seen = new Set(existing.map(contactIdentity).filter(Boolean));
  const key = contactIdentity(extracted);
  if (seen.has(key)) return existing;
  return [...existing, extracted];
}

function seedContactRecord(contact: FixtureContact): Record<string, string> {
  return {
    ...(contact.name ? { name: contact.name } : {}),
    ...(contact.company ? { company: contact.company } : {}),
    ...(contact.email ? { email: contact.email } : {}),
    ...(contact.phone ? { phone: contact.phone } : {}),
    ...(contact.domain ? { domain: contact.domain } : {}),
    roleGuess: contact.roleGuess,
  };
}

function mergeSeedContactsFromEvidence(
  existing: Array<Record<string, string>>,
  evidence: FixtureEvidence[]
): Array<Record<string, string>> {
  const extracted = extractContactFromEvidence(evidence);
  if (!extracted) return existing;

  const seen = new Set(existing.map(contactIdentity).filter(Boolean));
  const key = contactIdentity(extracted);
  if (seen.has(key)) return existing;
  return [...existing, seedContactRecord(extracted)];
}

function mergeNormalizedTechnicalAttributes(
  existing: TechnicalAttributes,
  evidence: FixtureEvidence[]
): TechnicalAttributes {
  const merged = normalizeExistingTechnicalAttributes(existing);

  for (const item of evidence) {
    applyEvidenceField(merged, item);
  }

  for (const blob of collectEvidenceBlobs(evidence)) {
    const parsed = parseLampColumnAttributes(blob);
    mergeTechnicalAttributes(merged, parsed);
  }

  normalizeMergedTechnicalAttributeValues(merged);
  return merged;
}

function technicalAttributeKeyFromFieldName(
  field: string
): keyof TechnicalAttributes | undefined {
  const normalizedField = normalizeScheduleEvidenceField(field);
  return (
    DIRECT_EVIDENCE_ATTR_MAP[field] ??
    DIRECT_EVIDENCE_ATTR_MAP[normalizedField] ??
    EVIDENCE_FIELD_ALIASES[normalizedField] ??
    bidCommercialAttrFromEvidenceField(field)
  );
}

function normalizedTechnicalAttributeValue(
  attrKey: keyof TechnicalAttributes,
  rawValue: string
): string | null {
  let cleaned = stripScheduleValuePrefix(rawValue.trim());
  if (!cleaned || isLabelOnlyScheduleValue(cleaned)) return null;
  if (isPlaceholderTechnicalValue(attrKey, cleaned)) return null;
  if (attrKey === "remarks" && isMetricOrDateOnlyRemark(cleaned)) return null;
  if (attrKey === "mounting") cleaned = normalizeMountingValue(cleaned);
  if (attrKey === "environmentRating") cleaned = normalizeEnvironmentRatingValue(cleaned);
  return cleaned;
}

function isPlaceholderTechnicalValue(
  attrKey: keyof TechnicalAttributes,
  value: string
): boolean {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return true;
  if (/^(?:n\/a|na|none|null|nil|-|--|tbc|tbd)$/i.test(normalized)) return true;

  if (attrKey === "emergency") {
    return /^(?:0|0\.0|no|none|false)$/i.test(normalized);
  }
  if (attrKey === "remarks") {
    return /^\d+(?:\.\d+)?\+?$/.test(normalized);
  }
  if (attrKey === "type") {
    return /^\d+(?:\.\d+)?$/.test(normalized);
  }
  if (attrKey === "wattage") {
    if (/^\d+(?:\.\d+)?$/.test(normalized)) return true;
    if (/^(?:fitting|lamp|load)$/i.test(normalized)) return true;
    if (!/\d/.test(normalized)) return true;
    if (/\b(lamp\s+type|luminaire\s+lumens|colour\s+temperature|color\s+temperature|efficacy)\b/i.test(normalized)) {
      return true;
    }
  }

  return false;
}

function normalizeExistingTechnicalAttributes(
  existing: TechnicalAttributes
): TechnicalAttributes {
  const merged: Record<string, string> = {};
  const entries = Object.entries(existing ?? {});

  for (const [key, rawValue] of entries) {
    if (rawValue == null) continue;
    const rawString = String(rawValue).trim();
    if (!rawString) continue;

    const attrKey = technicalAttributeKeyFromFieldName(key);
    if (!attrKey) {
      merged[key] = rawString;
      continue;
    }
    if (key !== attrKey) continue;

    const cleaned = normalizedTechnicalAttributeValue(attrKey, rawString);
    if (cleaned) merged[attrKey] = cleaned;
  }

  for (const [key, rawValue] of entries) {
    if (rawValue == null) continue;
    const rawString = String(rawValue).trim();
    if (!rawString) continue;

    const attrKey = technicalAttributeKeyFromFieldName(key);
    if (!attrKey || key === attrKey || merged[attrKey]) continue;

    const cleaned = normalizedTechnicalAttributeValue(attrKey, rawString);
    if (cleaned) merged[attrKey] = cleaned;
  }

  return merged as TechnicalAttributes;
}

function applyEvidenceField(attrs: TechnicalAttributes, item: FixtureEvidence): void {
  const rawValue = item.value?.trim();
  if (!rawValue || isLabelOnlyScheduleValue(rawValue)) return;

  const normalizedField = normalizeScheduleEvidenceField(item.field);
  const attrKey = technicalAttributeKeyFromFieldName(item.field);
  if (!attrKey) return;

  const cleaned = normalizedTechnicalAttributeValue(attrKey, rawValue);
  if (!cleaned) return;
  if (
    attrs[attrKey] &&
    !(attrKey === "bidUnitPrice" && isNetUnitPriceEvidenceField(item.field)) &&
    !shouldReplaceTechnicalAttribute(attrKey, attrs[attrKey], cleaned, item.field)
  ) {
    return;
  }

  if (
    (BLOB_EVIDENCE_FIELDS.has(item.field) || BLOB_EVIDENCE_FIELDS.has(normalizedField)) &&
    cleaned.length > 48
  ) {
    return;
  }

  attrs[attrKey] = cleaned;
}

function shouldReplaceTechnicalAttribute(
  attrKey: keyof TechnicalAttributes,
  current: string | undefined,
  next: string,
  evidenceField: string
): boolean {
  const currentValue = current?.trim();
  if (!currentValue) return true;
  const normalizedField = normalizeScheduleEvidenceField(evidenceField);

  if (attrKey === "wattage") {
    const isStrongWattageField =
      normalizedField.includes("power consumption") ||
      normalizedField.includes("wattage") ||
      normalizedField === "watt";
    if (!isStrongWattageField) return false;
    return /\bW\b/i.test(next) && !/\bW\b/i.test(currentValue);
  }

  if (attrKey === "cri") {
    const isStrongCriField =
      normalizedField.includes("cri") ||
      normalizedField.includes("color rendering") ||
      normalizedField.includes("colour rendering");
    return isStrongCriField && normalizedField !== "remarks";
  }

  return false;
}

function normalizeEnvironmentRatingValue(value: string): string {
  return normalizeExtraFieldValue("IP", value);
}

function normalizeMergedTechnicalAttributeValues(attrs: TechnicalAttributes): void {
  if (typeof attrs.mounting === "string") {
    attrs.mounting = normalizeMountingValue(attrs.mounting);
  }
}

function normalizeMountingValue(value: string): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (!cleaned) return cleaned;

  const upper = cleaned.toUpperCase();
  if (/\bRECESSED\b/.test(upper)) return "Recessed";
  if (/\bWALL\s+MOUNT(?:ED)?\b|\bWALL\s+LIGHT\b/.test(upper)) return "Wall mount";
  if (/\bGROUND\s+SPIKE\b|\bSPIKE\b/.test(upper)) return "Ground spike";
  if (/\bSUSP(?:ENDED)?\b|\bPENDANT\b/.test(upper)) return "Suspended";
  if (/\bSURFACE\s+MOUNT(?:ED)?\b/.test(upper)) return "Surface mount";
  if (/\bARCHITECTURAL\s+DETAIL\b/.test(upper)) return "Architectural detail";

  return cleaned;
}

function isMetricOrDateOnlyRemark(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return true;
  if (/^date\s*:/i.test(normalized)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(normalized)) return true;
  if (/^\d+(?:\.\d+)?\s*W(?:\s*\/\s*(?:m|ft))?$/i.test(normalized)) return true;
  if (/^\d{2,3}\+?$/.test(normalized)) return true;
  return false;
}

function normalizeScheduleEvidenceField(field: string): string {
  return field
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\([^)]*\)/g, (match) => ` ${match.slice(1, -1)} `)
    .replace(/[.:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function bidCommercialAttrFromEvidenceField(field: string): keyof TechnicalAttributes | undefined {
  const normalized = normalizeBidCommercialEvidenceField(field);
  if (
    normalized === "bidunitprice" ||
    normalized === "bid unit price" ||
    isNetUnitPriceEvidenceField(field) ||
    /^(unit|each|ea)\s*(price|cost|rate)?\b/.test(normalized) ||
    /^price\s*(each|ea|per unit)\b/.test(normalized)
  ) {
    return "bidUnitPrice";
  }
  if (
    normalized === "bidtax" ||
    normalized === "bid tax" ||
    /^(tax|vat|sales tax)\b/.test(normalized)
  ) {
    return "bidTax";
  }
  if (
    normalized === "bidextendedprice" ||
    normalized === "bid extended price" ||
    /\bextended\b.*\b(price|cost|amount|total)\b/.test(normalized) ||
    /^ext\.?\s*(price|cost|amount)\b/.test(normalized) ||
    /^line\s*(amount|total|price|cost)\b/.test(normalized) ||
    /^total\s*(price|cost|amount)?\b/.test(normalized) ||
    /^amount\s*(excl|incl|net|total)?\b/.test(normalized)
  ) {
    return "bidExtendedPrice";
  }
  if (/^(lead|lead time|delivery|delivery time|ship|shipping|availability)/.test(normalized)) {
    return "bidLeadTime";
  }
  if (/^(alternate|alt|substitution|substitute|basis of design|bod)\b/.test(normalized)) {
    return "bidAlternate";
  }
  if (/^(notes|note|scope|clarification|exclusion|comment|comments)\b/.test(normalized)) {
    return "bidNotes";
  }
  return undefined;
}

function isNetUnitPriceEvidenceField(field: string): boolean {
  const normalized = normalizeBidCommercialEvidenceField(field);
  return (
    /\bnet\b/.test(normalized) &&
    (/\b(price|cost|rate)\b/.test(normalized) || /\bunit\b/.test(normalized))
  );
}

function normalizeBidCommercialEvidenceField(field: string): string {
  return field
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[.:]+$/g, "")
    .replace(/\s+/g, " ");
}

function collectEvidenceBlobs(evidence: FixtureEvidence[]): string[] {
  const blobs: string[] = [];
  const seen = new Set<string>();

  for (const item of evidence) {
    const rawValue = item.value?.trim();
    if (!rawValue) continue;

    const cleaned = stripScheduleValuePrefix(rawValue);
    if (!cleaned || isLabelOnlyScheduleValue(cleaned)) continue;

    const isBlobField = BLOB_EVIDENCE_FIELDS.has(item.field);
    const looksLikeBlob =
      cleaned.length > 48 ||
      /Lamp type|lumens output|Power consum|Colour temperature|Color temperature|Colour rendering|Color rendering/i.test(
        cleaned
      );

    if (!isBlobField && !looksLikeBlob) continue;

    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    blobs.push(cleaned);
  }

  return blobs;
}

function mergeTechnicalAttributes(
  target: TechnicalAttributes,
  parsed: TechnicalAttributes
): TechnicalAttributes {
  for (const [key, value] of Object.entries(parsed) as Array<
    [keyof TechnicalAttributes, string | undefined]
  >) {
    if (!value?.trim() || target[key]) continue;
    target[key] = value.trim();
  }
  return target;
}

function refreshSearchHints(
  candidate: FixtureCandidate,
  technicalAttributes: TechnicalAttributes
): string[] {
  const hints = new Set(candidate.searchHints ?? []);
  const mfr = candidate.manufacturerNormalized ?? candidate.manufacturerRaw;
  const model = candidate.modelNumberRaw;

  const attrParts = [
    technicalAttributes.type,
    technicalAttributes.mounting,
    technicalAttributes.colorTemp,
    technicalAttributes.cri,
    technicalAttributes.lumens,
    technicalAttributes.voltage,
  ]
    .filter(Boolean)
    .join(" ");

  if (mfr && attrParts) hints.add(`${mfr} ${attrParts}`.trim());
  if (mfr && model) hints.add(`${mfr} ${model}`.trim());

  return [...hints].slice(0, 8);
}

export function buildCanonicalScheduleFields(input: {
  tag?: string | null;
  manufacturerRaw?: string | null;
  manufacturerNormalized?: string | null;
  modelNumberRaw?: string | null;
  product?: string | null;
  description?: string | null;
  quantity?: number | null;
  location?: string | null;
  technicalAttributes?: TechnicalAttributes | Record<string, unknown>;
}): CanonicalScheduleField[] {
  const attrs = (input.technicalAttributes ?? {}) as TechnicalAttributes;
  const values = new Map<string, { value: string; source: CanonicalScheduleField["source"] }>();

  const setValue = (
    key: string,
    value: string | null | undefined,
    source: CanonicalScheduleField["source"]
  ) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    if (isLabelOnlyScheduleValue(trimmed)) return;
    if (values.has(key)) return;
    values.set(key, { value: trimmed, source });
  };

  setValue("tag", input.tag, "schedule");
  setValue(
    "manufacturer",
    input.manufacturerNormalized ?? input.manufacturerRaw,
    "schedule"
  );
  setValue("model", input.modelNumberRaw, "schedule");
  setValue("product", input.product, "schedule");
  setValue("description", input.description, "schedule");
  if (input.quantity != null && Number.isFinite(input.quantity)) {
    setValue("quantity", String(input.quantity), "schedule");
  }
  setValue("location", input.location, "schedule");

  for (const [field, attrKey] of Object.entries(DIRECT_EVIDENCE_ATTR_MAP)) {
    const attrValue = attrs[attrKey];
    if (typeof attrValue === "string") {
      setValue(field === "lampType" ? "type" : field, attrValue, "parsed");
    }
  }

  for (const key of Object.keys(attrs) as Array<keyof TechnicalAttributes>) {
    const value = attrs[key];
    if (typeof value !== "string" || !value.trim()) continue;
    if (DIRECT_EVIDENCE_ATTR_MAP[key as string]) continue;
    setValue(String(key), value, "parsed");
  }

  const fields: CanonicalScheduleField[] = [];
  for (const key of CANONICAL_FIELD_ORDER) {
    const entry = values.get(key);
    if (!entry) continue;
    fields.push({
      key,
      label: CANONICAL_FIELD_LABELS[key] ?? key,
      value: entry.value,
      source: entry.source,
    });
  }

  return fields;
}

const TOP_LEVEL_CANONICAL_KEYS = new Set([
  "tag",
  "manufacturer",
  "model",
  "product",
  "description",
  "quantity",
  "location",
]);

export function applyCanonicalScheduleFieldEdits(
  fixture: FixtureSeed,
  fields: CanonicalScheduleField[],
  page?: number
): FixtureSeed {
  const next: FixtureSeed = {
    ...fixture,
    technicalAttributes: { ...(fixture.technicalAttributes ?? {}) },
    sourceEvidence: fixture.sourceEvidence.map((item) => ({ ...item })),
  };
  const attrs = next.technicalAttributes as TechnicalAttributes;

  const upsertEvidence = (fieldName: string, value: string) => {
    const trimmed = value.trim();
    const idx = next.sourceEvidence.findIndex(
      (item) => item.fieldName === fieldName && (page == null || item.page === page)
    );
    if (idx >= 0) {
      if (!trimmed) {
        next.sourceEvidence.splice(idx, 1);
        return;
      }
      next.sourceEvidence[idx] = {
        ...next.sourceEvidence[idx]!,
        value: trimmed,
        rawText: trimmed,
      };
      return;
    }
    if (!trimmed) return;
    const ref = next.sourceEvidence.find((item) => page == null || item.page === page) ?? next.sourceEvidence[0];
    next.sourceEvidence.push({
      id: null,
      fieldName,
      value: trimmed,
      rawText: trimmed,
      sourceFile: ref?.sourceFile ?? "",
      page: page ?? ref?.page ?? null,
      sheet: null,
      row: null,
      column: null,
      inferred: false,
      extractor: "manual",
    });
  };

  for (const field of fields) {
    const value = field.value.trim();

    switch (field.key) {
      case "tag":
        next.tag = value || null;
        break;
      case "manufacturer":
        next.manufacturerRaw = value || null;
        next.manufacturerNormalized = value || null;
        break;
      case "model":
        next.modelNumberRaw = value || null;
        break;
      case "description":
        next.description = value || null;
        break;
      case "quantity": {
        const parsed = Number.parseFloat(value);
        next.quantity = value && Number.isFinite(parsed) ? parsed : null;
        break;
      }
      case "product":
        upsertEvidence("productName", value);
        break;
      case "location":
        upsertEvidence("location", value);
        break;
      default:
        break;
    }
  }

  for (const field of fields) {
    if (TOP_LEVEL_CANONICAL_KEYS.has(field.key)) continue;
    const value = field.value.trim();
    const attrKey = technicalAttributeKeyFromFieldName(field.key);
    if (attrKey) {
      if (value) attrs[attrKey] = value;
      else delete attrs[attrKey];
      continue;
    }
    if (value) {
      (attrs as Record<string, string>)[field.key] = value;
    } else {
      delete (attrs as Record<string, unknown>)[field.key];
    }
  }

  return next;
}

export function shouldAttemptLlmNormalization(input: {
  evidence: FixtureEvidence[];
  technicalAttributes: TechnicalAttributes;
}): boolean {
  const hasBlob = collectEvidenceBlobs(input.evidence).length > 0;
  const parsedCount = Object.values(input.technicalAttributes).filter(Boolean).length;
  return hasBlob && parsedCount < 2;
}
