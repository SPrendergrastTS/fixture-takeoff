import { z } from "zod";

/** Canonical fields we persist on FixtureScheduleLine. */
export const FIXTURE_SCHEDULE_CANONICAL_FIELDS = [
  "tag",
  "quantity",
  "scheduleDescription",
  "manufacturer",
  "productName",
  "catalogNumber",
  "model",
  "lampType",
  "wattage",
  "load",
  "wattsPerFoot",
  "voltage",
  "mounting",
  "dimming",
  "colorTemp",
  "lumens",
  "driver",
  "roomOrArea",
  "sheetReference",
  "remarks",
  "bidderCompany",
  "bidderContact",
  "bidTimestamp",
] as const;

/** Minimum identity fields the takeoff agent must extract from every schedule row. */
export const FIXTURE_REQUIRED_EXTRACTION_FIELDS = [
  "tag",
  "manufacturer",
  "productName",
  "model",
] as const;

export type FixtureRequiredExtractionField =
  (typeof FIXTURE_REQUIRED_EXTRACTION_FIELDS)[number];

/** Human labels for required takeoff fields (UI + prompts). */
export const FIXTURE_REQUIRED_EXTRACTION_FIELD_LABELS: Record<
  FixtureRequiredExtractionField,
  string
> = {
  tag: "Type",
  manufacturer: "Manufacturer",
  productName: "Model name",
  model: "Model #",
};

/** Human labels for canonical schedule columns in the review table. */
export const FIXTURE_SCHEDULE_FIELD_LABELS: Record<string, string> = {
  tag: "Type",
  quantity: "Qty",
  manufacturer: "Manufacturer",
  productName: "Model name",
  model: "Model #",
  /** Verbatim text from the schedule's DESCRIPTION column. UI label matches what the schedule itself calls it. */
  scheduleDescription: "Description",
  /** AI executive summary (post-enrichment) — not shown as a column; used in tooltips / exports. */
  description: "Summary",
  roomOrArea: "Location",
  lampType: "Lamp type",
  wattage: "Wattage",
  load: "Load",
  wattsPerFoot: "W/FT",
  voltage: "Voltage",
  mounting: "Mounting",
  dimming: "Dimming",
  colorTemp: "CCT",
  lumens: "Lumens",
  driver: "Driver",
  sheetReference: "Sheet",
  remarks: "Remarks",
  bidderCompany: "Bidder company",
  bidderContact: "Bidder contact",
  bidTimestamp: "Bid timestamp",
};

const COLUMN_LABEL_SMALL_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "in",
  "of",
  "on",
  "or",
  "per",
  "the",
  "to",
  "vs",
  "with",
]);

const COLUMN_LABEL_ACRONYMS = new Set([
  "CCT",
  "CE",
  "CRI",
  "DALI",
  "DMX",
  "ETL",
  "IK",
  "IP",
  "L70",
  "LED",
  "LM",
  "RGB",
  "UL",
  "VA",
]);

/** Title-case a column header while preserving lighting-industry acronyms. */
export function formatColumnHeaderLabel(label: string): string {
  const trimmed = label.trim().replace(/\s+/g, " ");
  if (!trimmed) return trimmed;
  if (/^LED\s+lifetime$/i.test(trimmed)) return "LED lifetime";
  if (/^w\s*\/\s*ft$/i.test(trimmed)) return "W/FT";

  const parts = trimmed.split(/(\s+|\/|-|\(|\)|#)/);
  let wordIndex = 0;

  return parts
    .map((part) => {
      if (!part || /^\s+$|^\/$|^-$|^\($|^\)$|^#$/.test(part)) return part;

      if (/^w\/ft$/i.test(part)) {
        wordIndex += 1;
        return "W/FT";
      }

      const upper = part.toUpperCase();
      if (COLUMN_LABEL_ACRONYMS.has(upper)) {
        wordIndex += 1;
        return upper;
      }

      const lower = part.toLowerCase();
      const out =
        wordIndex > 0 && COLUMN_LABEL_SMALL_WORDS.has(lower)
          ? lower
          : lower.charAt(0).toUpperCase() + lower.slice(1);
      wordIndex += 1;
      return out;
    })
    .join("");
}

export type FixtureScheduleCanonicalField = (typeof FIXTURE_SCHEDULE_CANONICAL_FIELDS)[number];

export const fixtureScheduleColumnMappingSchema = z.record(z.string(), z.string()).optional();

/** Header text on drawings → canonical field (lowercase keys). */
const HEADER_ALIASES: Record<string, FixtureScheduleCanonicalField> = {
  type: "tag",
  mark: "tag",
  fixture: "tag",
  ref: "tag",
  reference: "tag",
  qty: "quantity",
  quantity: "quantity",
  "schedule description": "scheduleDescription",
  scheduleDescription: "scheduleDescription",
  description: "scheduleDescription",
  desc: "scheduleDescription",
  manufacturer: "manufacturer",
  company: "manufacturer",
  bidder: "bidderCompany",
  "bidder company": "bidderCompany",
  "bidder name": "bidderCompany",
  "bid company": "bidderCompany",
  vendor: "bidderCompany",
  "vendor name": "bidderCompany",
  supplier: "bidderCompany",
  "supplier name": "bidderCompany",
  "bidder contact": "bidderContact",
  "bidder contact name": "bidderContact",
  "bid contact": "bidderContact",
  "vendor contact": "bidderContact",
  "supplier contact": "bidderContact",
  "bid timestamp": "bidTimestamp",
  "bid date": "bidTimestamp",
  "quote date": "bidTimestamp",
  "quotation date": "bidTimestamp",
  "proposal date": "bidTimestamp",
  "submitted date": "bidTimestamp",
  mfr: "manufacturer",
  mfg: "manufacturer",
  "catalog #": "model",
  "catalog no": "model",
  "catalog no.": "model",
  catalog: "model",
  cat: "model",
  model: "model",
  "model #": "model",
  "model no": "model",
  lamp: "lampType",
  lamps: "lampType",
  "lamp(s)": "lampType",
  "lamp type": "lampType",
  load: "load",
  watt: "wattage",
  wattage: "wattage",
  watts: "wattage",
  "power consumption": "wattage",
  "power consumptions": "wattage",
  "power consumed": "wattage",
  "w/ft": "wattsPerFoot",
  "w/ft.": "wattsPerFoot",
  "watts/ft": "wattsPerFoot",
  "watts per foot": "wattsPerFoot",
  "watts per ft": "wattsPerFoot",
  volt: "voltage",
  voltage: "voltage",
  mount: "mounting",
  mounting: "mounting",
  dim: "dimming",
  dimming: "dimming",
  cct: "colorTemp",
  "color temp": "colorTemp",
  kelvin: "colorTemp",
  lumen: "lumens",
  lumens: "lumens",
  lm: "lumens",
  driver: "driver",
  area: "roomOrArea",
  room: "roomOrArea",
  location: "roomOrArea",
  loc: "roomOrArea",
  space: "roomOrArea",
  pathway: "roomOrArea",
  zone: "roomOrArea",
  "room/area": "roomOrArea",
  "room / area": "roomOrArea",
  sheet: "sheetReference",
  notes: "remarks",
  note: "remarks",
  remarks: "remarks",
  "product range": "productName",
  productname: "productName",
  range: "productName",
  "product name": "productName",
  "model name": "productName",
  "fixture name": "productName",
  "luminaire code": "model",
  "luminaire code.": "model",
  "luminaires code": "model",
  "luminaires code.": "model",
  "luminaire lumens output": "lumens",
  "luminaire lumen output": "lumens",
  "luminiare lumens output": "lumens",
  "lumen output": "lumens",
  "lumens output": "lumens",
  "delivered lumens": "lumens",
  "luminous flux": "lumens",
  "order code": "model",
  "part #": "model",
  "part no": "model",
  "part no.": "model",
  "item #": "model",
  "item no": "model",
  "item no.": "model",
  comments: "remarks",
  comment: "remarks",
};

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[.:]+$/g, "").replace(/\s+/g, " ");
}

/** Normalize an extra-field column header for alias lookup. */
export function normalizeExtraFieldHeader(header: string): string {
  return header.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.:]+$/g, "");
}

const EXTRA_FIELD_CANONICAL_ALIASES: Record<string, string> = {
  ip: "IP",
  "ip rating": "IP",
  "ingress protection": "IP",
  "ingress protection (ip rating)": "IP",
  cri: "CRI",
  "colour rendering": "CRI",
  "color rendering": "CRI",
  "colour rendering (cri)": "CRI",
  "color rendering (cri)": "CRI",
  "color rendering index": "CRI",
  "colour rendering index": "CRI",
  weight: "Weight",
  wt: "Weight",
  "led lifetime": "LED lifetime",
  "led lifet": "LED lifetime",
  "led life": "LED lifetime",
  l70: "LED lifetime",
  beam: "Beam",
  "beam angle": "Beam",
  "beam spread": "Beam",
  finish: "Finish",
  colour: "Finish",
  color: "Finish",
  "finish color": "Finish",
  "finish colour": "Finish",
  certifications: "Certifications",
  certification: "Certifications",
  dimensions: "Dimensions",
  size: "Dimensions",
  width: "Width",
  "fixture width": "Width",
  "overall width": "Width",
  height: "Height",
  "fixture height": "Height",
  "overall height": "Height",
  depth: "Depth",
  "overall depth": "Depth",
  dia: "Diameter",
  diam: "Diameter",
  diameter: "Diameter",
  "fixture diameter": "Diameter",
  "overall diameter": "Diameter",
  "body diameter": "Diameter",
  ø: "Diameter",
  "ø diameter": "Diameter",
  "⌀": "Diameter",
  "cut out": "Cut out required",
  "cut out required": "Cut out required",
  cutout: "Cut out required",
  "cutout required": "Cut out required",
  "recess depth": "Recess depth",
  "recessed depth": "Recess depth",
  "spike length": "Spike length",
  efficacy: "Efficacy",
  throw: "Throw",
  distribution: "Distribution",
  housing: "Housing",
  material: "Material",
  warranty: "Warranty",
};

/** One display key per synonymous extra-field column (IP rating → IP). */
export function canonicalExtraFieldKey(header: string): string {
  const norm = normalizeExtraFieldHeader(header);
  const mapped = EXTRA_FIELD_CANONICAL_ALIASES[norm];
  if (mapped) return mapped;
  if (norm === "ip" || norm.startsWith("ip ") || norm.includes("ingress protection")) {
    return "IP";
  }
  if (
    norm.includes("cri") ||
    (norm.includes("rendering") &&
      (norm.includes("index") || norm.includes("colour") || norm.includes("color")))
  ) {
    return "CRI";
  }
  if (norm.includes("led") && (norm.includes("life") || norm.includes("l70"))) {
    return "LED lifetime";
  }
  if (
    norm === "dia" ||
    norm === "diam" ||
    norm === "ø" ||
    norm === "⌀" ||
    /\bdiam(?:eter)?\b/.test(norm)
  ) {
    return "Diameter";
  }
  if (/\bwidth\b/.test(norm)) return "Width";
  if (/\bheight\b/.test(norm) && !/\bmount(?:ing)?\s+height\b/.test(norm)) return "Height";
  if (/\bdepth\b/.test(norm) && /\brecess(?:ed)?\b/.test(norm)) return "Recess depth";
  if (/\bdepth\b/.test(norm)) return "Depth";
  if (/\bcut\s*out\b/.test(norm) || /\bcutout\b/.test(norm)) return "Cut out required";
  if (/\bspike\s+length\b/.test(norm)) return "Spike length";
  if (norm.includes("beam")) return "Beam";
  if (norm.includes("weight") || norm === "wt") return "Weight";
  return formatColumnHeaderLabel(header.trim());
}

/** Normalize extra-field values for consistent display (IP 66 → IP66). */
export function normalizeExtraFieldValue(canonicalKey: string, value: string): string {
  const v = value.trim().replace(/\s+/g, " ");
  if (!v) return v;

  if (canonicalKey === "IP") {
    const m =
      v.match(/\bIP\s*[-:]?\s*(\d{2})\b/i) ??
      v.match(/\b(\d{2})\s*(?:ip|rating)\b/i) ??
      v.match(/^(\d{2})$/);
    if (m) return `IP${m[1]}`;
    const compact = v.replace(/\s/g, "").toUpperCase();
    if (/^IP\d{2}$/.test(compact)) return compact;
  }

  if (canonicalKey === "CRI") {
    const m =
      v.match(/\bCRI\s*[:=-]?\s*(\d{2,3}\+?)(?=\s|$|[),;])/i) ??
      v.match(/\b(\d{2,3}\+?)\s*(?:CRI|%)?(?=\s|$|[),;])/i);
    if (m) return m[1]!;
  }

  return v;
}

function pickRicherExtraFieldValue(a: string, b: string): string {
  if (a === b) return a;
  if (a.includes(b)) return a;
  if (b.includes(a)) return b;
  return a.length >= b.length ? a : b;
}

/** Merge synonymous extra-field keys and normalize values on one row. */
export function consolidateExtraFieldsRecord(
  extra: Record<string, unknown> | undefined
): Record<string, string> | undefined {
  if (!extra) return undefined;

  const merged = new Map<string, string>();
  for (const [key, raw] of Object.entries(extra)) {
    const trimmed = raw == null ? "" : String(raw).trim();
    if (!trimmed) continue;
    const canonical = canonicalExtraFieldKey(key);
    const normalized = normalizeExtraFieldValue(canonical, trimmed);
    if (!normalized) continue;
    const prev = merged.get(canonical);
    merged.set(
      canonical,
      prev ? pickRicherExtraFieldValue(prev, normalized) : normalized
    );
  }

  return merged.size > 0 ? Object.fromEntries(merged) : undefined;
}

/** Short label for extra schedule columns in the review table. */
export function extraFieldColumnDisplayLabel(key: string): string {
  return formatColumnHeaderLabel(canonicalExtraFieldKey(key));
}

/** Guess canonical field from a drawing column header. */
export function canonicalFieldFromHeader(header: string): FixtureScheduleCanonicalField | null {
  const key = normalizeHeader(header);
  if (HEADER_ALIASES[key]) return HEADER_ALIASES[key];
  if (key.includes("catalog") && key.includes("#")) return "model";
  if (key.includes("catalog")) return "model";
  if (key === "company") return "manufacturer";
  if (key.includes("luminaire") && key.includes("code")) return "model";
  if (key.includes("order") && key.includes("code")) return "model";
  if (key.includes("part") && (key.includes("#") || key.includes("no"))) return "model";
  if (key.includes("product") && key.includes("range")) return "productName";
  if (key === "range" || key === "product name" || key === "model name") return "productName";
  if (key.includes("model") && key.includes("#")) return "model";
  if (key.includes("model") && (key.includes("no") || key.includes("number"))) return "model";
  if (key.includes("model") && key.includes("name")) return "productName";
  if (key.includes("model")) return "model";
  if (key.includes("mount")) return "mounting";
  if (key.includes("power") && key.includes("consum")) return "wattage";
  if (key.includes("watt") && (key.includes("/ft") || key.includes("per ft"))) return "wattsPerFoot";
  if (key.includes("watt") && !key.includes("/ft")) return "wattage";
  if (key.includes("lumen") || key === "lm") return "lumens";
  if (key.includes("lamp")) return "lampType";
  if (key.includes("manufacturer") || key === "mfr") return "manufacturer";
  if (key.includes("description") || key === "desc") return "scheduleDescription";
  if (key === "note" || key === "notes" || key === "comment" || key === "comments") return "remarks";
  if (
    key.includes("location") ||
    key.includes("pathway") ||
    key === "loc" ||
    key.includes("room/area") ||
    (key.includes("area") && !key.includes("luminaire"))
  ) {
    return "roomOrArea";
  }
  if (key === "type" || key === "mark") return "tag";
  return null;
}

/** Invert AI mapping { canonical: drawingHeader } for lookup by drawing header. */
export function invertColumnMapping(
  mapping: Record<string, string> | undefined
): Map<string, FixtureScheduleCanonicalField> {
  const out = new Map<string, FixtureScheduleCanonicalField>();
  if (!mapping) return out;
  for (const [canonical, sourceHeader] of Object.entries(mapping)) {
    if (!FIXTURE_SCHEDULE_CANONICAL_FIELDS.includes(canonical as FixtureScheduleCanonicalField)) {
      continue;
    }
    out.set(normalizeHeader(sourceHeader), canonical as FixtureScheduleCanonicalField);
  }
  return out;
}

function stringOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

const LUMINAIRE_TAG_IN_TEXT = /\b(L\d{1,2}[A-Z]{0,2})\b/i;
const LUMINAIRE_TAG_EXACT = /^L\d{1,2}[A-Z]{0,2}$/i;

/** Never infer TYPE from catalog/model/product columns (139-239 → false L39). */
const TAG_INFER_SKIP_KEYS = new Set([
  "model",
  "catalogNumber",
  "productName",
  "manufacturer",
  "wattage",
  "load",
  "wattsPerFoot",
  "voltage",
  "lampType",
  "lumens",
  "driver",
  "dimming",
  "mounting",
  "colorTemp",
  "quantity",
  "confidence",
  "sourcePageNumbers",
  "extraFields",
]);

const RAW_TAG_KEYS = ["tag", "type", "TYPE", "Type", "mark", "MARK", "fixture", "Fixture"];

/** Drop mappings where the model put a cell value instead of a column header. */
export function sanitizeColumnMapping(
  mapping: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!mapping) return undefined;
  const out: Record<string, string> = {};
  for (const [canonical, source] of Object.entries(mapping)) {
    const header = source.trim();
    if (!header || header.length > 48) continue;
    if (/^\d+\s*K$/i.test(header)) continue;
    if (/^\d+\s*VA$/i.test(header)) continue;
    if (/^(LED|277\s*V|120\s*V)$/i.test(header)) continue;
    const field =
      canonical === "catalogNumber" ? ("model" as FixtureScheduleCanonicalField) : canonical;
    if (!FIXTURE_SCHEDULE_CANONICAL_FIELDS.includes(field as FixtureScheduleCanonicalField)) {
      continue;
    }
    out[field] = header;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function inferTagFromRawRow(raw: Record<string, unknown>): string | null {
  for (const key of RAW_TAG_KEYS) {
    const s = stringOrNull(raw[key]);
    if (s && LUMINAIRE_TAG_EXACT.test(s)) return s.toUpperCase();
    if (s) {
      const m = s.match(LUMINAIRE_TAG_IN_TEXT);
      if (m) return m[1]!.toUpperCase();
    }
  }

  // Schedule tables list TYPE in the first column — AI often omits the key name.
  const entries = Object.entries(raw).filter(
    ([k]) => k !== "extraFields" && k !== "sourcePageNumbers" && k !== "confidence"
  );
  if (entries.length > 0) {
    const firstVal = stringOrNull(entries[0]![1]);
    if (firstVal && LUMINAIRE_TAG_EXACT.test(firstVal)) return firstVal.toUpperCase();
  }

  for (const [key, v] of Object.entries(raw)) {
    if (TAG_INFER_SKIP_KEYS.has(key)) continue;
    const s = stringOrNull(v);
    if (!s) continue;
    if (LUMINAIRE_TAG_EXACT.test(s)) return s.toUpperCase();
    const m = s.match(LUMINAIRE_TAG_IN_TEXT);
    if (m) return m[1]!.toUpperCase();
  }
  return null;
}

/** VA in wattage usually belongs in load; CRI belongs in extraFields. */
export function normalizeMisassignedElectricalFields(
  line: Record<string, unknown>
): Record<string, unknown> {
  const out = { ...line };
  const watt = stringOrNull(out.wattage);
  const load = stringOrNull(out.load);

  if (watt && /\bVA\b/i.test(watt) && !load) {
    out.load = watt;
    out.wattage = null;
  }
  if (watt && /\bCRI\b/i.test(watt)) {
    const extras = (out.extraFields as Record<string, string> | undefined) ?? {};
    extras.CRI = watt.replace(/\s*CRI\s*/i, "").trim() || watt;
    out.extraFields = extras;
    out.wattage = null;
  }
  if (out.extraFields && typeof out.extraFields === "object") {
    const consolidated = consolidateExtraFieldsRecord(
      out.extraFields as Record<string, unknown>
    );
    if (consolidated) {
      out.extraFields = consolidated;
    } else {
      delete out.extraFields;
    }
  }
  return out;
}

/**
 * Map a raw row (canonical keys and/or drawing header keys) into our draft shape.
 */
export function mapRawRowToFixtureLine(
  raw: Record<string, unknown>,
  columnMapping?: Record<string, string>
): Record<string, unknown> {
  const inverted = invertColumnMapping(columnMapping);
  const out: Record<string, unknown> = {};
  const extras: Record<string, string> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (value == null || key === "extraFields" || key === "sourcePageNumbers" || key === "confidence") {
      if (key === "extraFields" && value && typeof value === "object") {
        for (const [extraKey, extraValue] of Object.entries(value as Record<string, unknown>)) {
          const s = stringOrNull(extraValue);
          if (s) extras[extraKey] = s;
        }
      }
      continue;
    }

    let canonical: FixtureScheduleCanonicalField | null = null;
    if (FIXTURE_SCHEDULE_CANONICAL_FIELDS.includes(key as FixtureScheduleCanonicalField)) {
      canonical = key as FixtureScheduleCanonicalField;
    } else {
      canonical = inverted.get(normalizeHeader(key)) ?? canonicalFieldFromHeader(key);
    }

    if (!canonical) {
      const label = columnMapping?.[key] ?? key;
      const s = stringOrNull(value);
      if (s) extras[label] = s;
      continue;
    }

    if (canonical === "quantity") {
      const n = typeof value === "number" ? value : Number.parseInt(String(value), 10);
      if (Number.isFinite(n)) out.quantity = n;
      continue;
    }

    if (canonical === "tag") {
      const s = stringOrNull(value);
      if (s) out.tag = s.toUpperCase();
      continue;
    }

    out[canonical] = stringOrNull(value);
  }

  if (Object.keys(extras).length > 0) {
    out.extraFields = extras;
  }

  if (!out.tag) {
    const inferred = inferTagFromRawRow(raw);
    if (inferred) out.tag = inferred;
  }

  return normalizeMisassignedElectricalFields(out);
}

/** Canonical schedule fields shown in intake UI and passed to spec search. */
export const canonicalScheduleFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
  source: z.enum(["schedule", "parsed", "inferred", "agent", "user"]),
});

export type CanonicalScheduleField = z.infer<typeof canonicalScheduleFieldSchema>;

export const normalizedFixtureAttributesSchema = z.object({
  manufacturer: z.string().optional(),
  model: z.string().optional(),
  product: z.string().optional(),
  description: z.string().optional(),
  quantity: z.string().optional(),
  location: z.string().optional(),
  type: z.string().optional(),
  mounting: z.string().optional(),
  size: z.string().optional(),
  length: z.string().optional(),
  dimensions: z.string().optional(),
  width: z.string().optional(),
  height: z.string().optional(),
  depth: z.string().optional(),
  diameter: z.string().optional(),
  cutOutRequired: z.string().optional(),
  recessDepth: z.string().optional(),
  spikeLength: z.string().optional(),
  weight: z.string().optional(),
  wattage: z.string().optional(),
  efficacy: z.string().optional(),
  lumens: z.string().optional(),
  voltage: z.string().optional(),
  driver: z.string().optional(),
  dimming: z.string().optional(),
  colorTemp: z.string().optional(),
  cri: z.string().optional(),
  finish: z.string().optional(),
  distribution: z.string().optional(),
  beamAngle: z.string().optional(),
  lens: z.string().optional(),
  emergency: z.string().optional(),
  environmentRating: z.string().optional(),
  certifications: z.string().optional(),
  accessories: z.string().optional(),
  control: z.string().optional(),
  bidderCompany: z.string().optional(),
  bidderContact: z.string().optional(),
  bidTimestamp: z.string().optional(),
  bidUnitPrice: z.string().optional(),
  bidTax: z.string().optional(),
  bidExtendedPrice: z.string().optional(),
  bidTotal: z.string().optional(),
  bidLeadTime: z.string().optional(),
  bidAlternate: z.string().optional(),
});

export type NormalizedFixtureAttributes = z.infer<typeof normalizedFixtureAttributesSchema>;
