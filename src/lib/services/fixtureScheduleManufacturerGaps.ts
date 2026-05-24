import type { FixtureManufacturerFilledFields } from "@/schemas/fixtureManufacturerEnrichment";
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
      if (t) keys.add(t);
    }
  }
  return [...keys].sort((a, b) => a.localeCompare(b));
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
    const onSchedule = line.extraFields?.[key]?.trim();
    const fromMfr = filledExtra?.[key]?.trim();
    return !onSchedule && !fromMfr;
  });
}

export function hasFilledFieldValues(
  filled: FixtureManufacturerFilledFields | undefined,
  filledExtra?: Record<string, string | null | undefined>
): boolean {
  if (filled?.productName?.trim()) return true;
  if (filled && SCHEDULE_GAP_FIELD_KEYS.some((key) => Boolean(filled[key]?.trim()))) {
    return true;
  }
  if (filledExtra && Object.values(filledExtra).some((v) => Boolean(v?.trim()))) {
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
  const out: Record<string, string> = { ...(base ?? {}) };
  if (!next) return out;
  for (const [key, value] of Object.entries(next)) {
    const t = key.trim();
    const v = value?.trim();
    if (t && v) out[t] = v;
  }
  return out;
}

export function mergeOemAdditionalFields(
  base: Record<string, string> | undefined,
  next: Record<string, string | null | undefined> | undefined
): Record<string, string> {
  return mergeFilledExtraFields(base, next);
}
