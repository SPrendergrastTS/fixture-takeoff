import type { FixtureManufacturerFilledFields } from "@/schemas/fixtureManufacturerEnrichment";
import {
  canonicalFieldFromHeader,
  canonicalExtraFieldKey,
  normalizeExtraFieldValue,
} from "@/schemas/fixtureScheduleColumns";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

/** Spec columns that manufacturer web search may fill when empty on the schedule. */
/** Spec gaps manufacturer web may fill — never model/catalog (schedule-only). */
export const SCHEDULE_GAP_FIELD_KEYS = [
  "description",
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
] as const;

export type ScheduleGapFieldKey = (typeof SCHEDULE_GAP_FIELD_KEYS)[number];

const IDENTITY_EXTRA_DUPLICATE_FIELDS = new Set([
  "tag",
  "quantity",
  "manufacturer",
  "productName",
  "model",
  "catalogNumber",
]);

export function isDuplicateIdentityExtraFieldKey(key: string): boolean {
  const canonical = canonicalFieldFromHeader(key);
  return Boolean(canonical && IDENTITY_EXTRA_DUPLICATE_FIELDS.has(canonical));
}

export function listScheduleSpecGaps(
  line: Pick<FixtureScheduleLineDraft, ScheduleGapFieldKey>
): ScheduleGapFieldKey[] {
  return SCHEDULE_GAP_FIELD_KEYS.filter((key) => !line[key]?.trim());
}

/** Gaps still empty after manufacturer extraction (schedule + filledFields). */
export function listScheduleSpecGapsAfterFill(
  line: Pick<FixtureScheduleLineDraft, ScheduleGapFieldKey>,
  filled?: FixtureManufacturerFilledFields
): ScheduleGapFieldKey[] {
  return SCHEDULE_GAP_FIELD_KEYS.filter(
    (key) => !line[key]?.trim() && !filled?.[key]?.trim()
  );
}

/** Union of extra-field column keys across schedule rows (drawing columns not in canonical fields). */
export function collectScheduleExtraFieldKeys(
  lines: readonly Pick<FixtureScheduleLineDraft, "extraFields">[]
): string[] {
  const keys = new Set<string>();
  for (const line of lines) {
    for (const key of Object.keys(line.extraFields ?? {})) {
      const t = key.trim();
      if (isDuplicateIdentityExtraFieldKey(t)) continue;
      if (t) keys.add(canonicalExtraFieldKey(t));
    }
  }
  return [...keys].sort((a, b) => a.localeCompare(b));
}

function extraFieldValue(
  fields: Record<string, string | null | undefined> | undefined,
  key: string
): string | undefined {
  const canonical = canonicalExtraFieldKey(key);
  for (const [rawKey, rawValue] of Object.entries(fields ?? {})) {
    const value = rawValue?.trim();
    if (!value || canonicalExtraFieldKey(rawKey) !== canonical) continue;
    return normalizeExtraFieldValue(canonical, value);
  }
  return undefined;
}

/** Extra columns on this row still empty (schedule value + manufacturer fill). */
export function listScheduleExtraFieldGaps(
  line: Pick<FixtureScheduleLineDraft, "extraFields">,
  scheduleExtraKeys: readonly string[],
  filledExtra?: Record<string, string | null | undefined>
): string[] {
  const keys =
    scheduleExtraKeys.length > 0
      ? scheduleExtraKeys
      : Object.keys(line.extraFields ?? {});
  return keys.filter((key) => {
    if (isDuplicateIdentityExtraFieldKey(key)) return false;
    const onSchedule = extraFieldValue(line.extraFields, key);
    const fromMfr = extraFieldValue(filledExtra, key);
    return !onSchedule && !fromMfr;
  });
}

export function hasFilledFieldValues(
  filled: FixtureManufacturerFilledFields | undefined,
  filledExtra?: Record<string, string | null | undefined>,
  oemAdditional?: Record<string, string | null | undefined>
): boolean {
  if (filled?.productName?.trim()) return true;
  if (filled && SCHEDULE_GAP_FIELD_KEYS.some((key) => Boolean(filled[key]?.trim()))) {
    return true;
  }
  if (filledExtra && Object.values(filledExtra).some((v) => Boolean(v?.trim()))) {
    return true;
  }
  if (oemAdditional && Object.values(oemAdditional).some((v) => Boolean(v?.trim()))) {
    return true;
  }
  return false;
}

export function mergeFilledFields(
  base: FixtureManufacturerFilledFields | undefined,
  next: Partial<FixtureManufacturerFilledFields> | undefined
): FixtureManufacturerFilledFields {
  const out: FixtureManufacturerFilledFields = { ...(base ?? {}) };
  if (!next) return out;
  const productName = next.productName?.trim();
  if (productName) out.productName = productName;
  for (const key of SCHEDULE_GAP_FIELD_KEYS) {
    const value = next[key]?.trim();
    if (value) out[key] = value;
  }
  return out;
}

export function mergeFilledExtraFields(
  base: Record<string, string> | undefined,
  next: Record<string, string | null | undefined> | undefined
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(base ?? {})) {
    const t = key.trim();
    const v = value?.trim();
    if (isDuplicateIdentityExtraFieldKey(t)) continue;
    if (!t || !v) continue;
    const canonical = canonicalExtraFieldKey(t);
    out[canonical] = normalizeExtraFieldValue(canonical, v);
  }
  for (const [key, value] of Object.entries(next ?? {})) {
    const t = key.trim();
    const v = value?.trim();
    if (isDuplicateIdentityExtraFieldKey(t)) continue;
    if (!t || !v) continue;
    const canonical = canonicalExtraFieldKey(t);
    out[canonical] = normalizeExtraFieldValue(canonical, v);
  }
  return out;
}

export function mergeOemAdditionalFields(
  base: Record<string, string> | undefined,
  next: Record<string, string | null | undefined> | undefined
): Record<string, string> {
  return mergeFilledExtraFields(base, next);
}
