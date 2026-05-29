import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type { CanonicalScheduleField } from "@/schemas/fixtureScheduleColumns";
import {
  isLabelOnlyScheduleValue,
  stripScheduleValuePrefix,
} from "@/lib/services/fixture-intake/bpr-lamp-metrics";
import { parseLampColumnAttributes } from "@/lib/services/fixture-intake/lamp-column-parser";
import type {
  FixtureCandidate,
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
  beamAngle: "beamAngle",
  lens: "lens",
  emergency: "emergency",
  environmentRating: "environmentRating",
  certifications: "certifications",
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
  wattage: "Wattage",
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
  "wattage",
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
    searchHints: refreshSearchHints(candidate, technicalAttributes),
  };
}

function mergeNormalizedTechnicalAttributes(
  existing: TechnicalAttributes,
  evidence: FixtureEvidence[]
): TechnicalAttributes {
  const merged: TechnicalAttributes = { ...existing };

  for (const item of evidence) {
    applyEvidenceField(merged, item);
  }

  for (const blob of collectEvidenceBlobs(evidence)) {
    const parsed = parseLampColumnAttributes(blob);
    mergeTechnicalAttributes(merged, parsed);
  }

  return merged;
}

function applyEvidenceField(attrs: TechnicalAttributes, item: FixtureEvidence): void {
  const rawValue = item.value?.trim();
  if (!rawValue || isLabelOnlyScheduleValue(rawValue)) return;

  const attrKey = DIRECT_EVIDENCE_ATTR_MAP[item.field];
  if (!attrKey) return;

  const cleaned = stripScheduleValuePrefix(rawValue);
  if (!cleaned || isLabelOnlyScheduleValue(cleaned)) return;
  if (attrs[attrKey]) return;

  if (BLOB_EVIDENCE_FIELDS.has(item.field) && cleaned.length > 48) {
    return;
  }

  attrs[attrKey] = cleaned;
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
    const attrKey = DIRECT_EVIDENCE_ATTR_MAP[field.key];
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
