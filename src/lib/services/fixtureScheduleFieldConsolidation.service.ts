import {
  consolidateExtraFieldsRecord,
  normalizeMisassignedElectricalFields,
} from "@/schemas/fixtureScheduleColumns";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function trimStringField(value: string | null | undefined): string | null {
  if (value == null) return null;
  const t = value.trim();
  return t.length > 0 ? t.replace(/\s+/g, " ") : null;
}

/** Normalize canonical spec strings after OEM + schedule merge. */
function normalizeCanonicalSpecFields(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  const out: FixtureScheduleLineDraft = { ...line };

  if (out.colorTemp?.trim()) {
    const m = out.colorTemp.trim().match(/^(\d{3,4})\s*K?$/i);
    if (m) out.colorTemp = `${m[1]}K`;
  }

  if (out.voltage?.trim()) {
    out.voltage = out.voltage.trim().replace(/\s+/g, " ").toUpperCase();
  }

  if (out.wattage?.trim()) {
    out.wattage = out.wattage.trim().replace(/\s+/g, " ");
  }

  if (out.lumens?.trim()) {
    const m = out.lumens.trim().match(/^([\d,]+(?:\.\d+)?)\s*(?:lm|lumen?s?)?\.?$/i);
    if (m) out.lumens = `${m[1]!.replace(/,/g, "")} lm`;
  }

  return out;
}

/** Clean one row: merge synonymous extra columns and normalize values. */
export function consolidateFixtureScheduleLine(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  const normalized = normalizeMisassignedElectricalFields(
    line as unknown as Record<string, unknown>
  ) as unknown as FixtureScheduleLineDraft;

  let out: FixtureScheduleLineDraft = {
    ...normalized,
    tag: normalized.tag?.trim().toUpperCase() ?? normalized.tag,
    manufacturer: trimStringField(normalized.manufacturer),
    productName: trimStringField(normalized.productName),
    model: trimStringField(normalized.model),
    description: trimStringField(normalized.description),
    scheduleDescription: trimStringField(normalized.scheduleDescription),
  };

  out = normalizeCanonicalSpecFields(out);

  const scheduleExtras = consolidateExtraFieldsRecord(out.extraFields);
  const enrichment = out.manufacturerEnrichment;

  if (!enrichment) {
    return scheduleExtras ? { ...out, extraFields: scheduleExtras } : out;
  }

  const filledExtraFields = consolidateExtraFieldsRecord(enrichment.filledExtraFields);
  const oemAdditionalFields = consolidateExtraFieldsRecord(enrichment.oemAdditionalFields);
  const extraFields = consolidateExtraFieldsRecord({
    ...scheduleExtras,
    ...filledExtraFields,
    ...oemAdditionalFields,
  });

  return {
    ...out,
    extraFields,
    manufacturerEnrichment: {
      ...enrichment,
      filledExtraFields,
      oemAdditionalFields,
    },
  };
}

/** Final cleanup pass after takeoff + OEM enrichment — one column per concept. */
export function consolidateFixtureScheduleLines(
  lines: FixtureScheduleLineDraft[]
): { lines: FixtureScheduleLineDraft[]; warnings: string[] } {
  const warnings: string[] = [];
  let mergedColumnCount = 0;

  const consolidated = lines.map((line) => {
    const beforeKeys = new Set(
      Object.keys(line.extraFields ?? {}).map((k) => k.trim().toLowerCase())
    );
    const next = consolidateFixtureScheduleLine(line);
    const afterKeys = new Set(
      Object.keys(next.extraFields ?? {}).map((k) => k.trim().toLowerCase())
    );
    if (beforeKeys.size > afterKeys.size) {
      mergedColumnCount += beforeKeys.size - afterKeys.size;
    }
    return next;
  });

  if (mergedColumnCount > 0) {
    warnings.push(
      `Consolidated ${mergedColumnCount} duplicate extra-field column(s) (e.g. IP rating + IP → IP).`
    );
  }

  return { lines: consolidated, warnings };
}
