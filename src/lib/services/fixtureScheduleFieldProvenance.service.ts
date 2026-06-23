import { acuityCatalogFieldHints } from "@/lib/services/fixtureManufacturerCompletion.service";
import {
  SCHEDULE_GAP_FIELD_KEYS,
  type ScheduleGapFieldKey,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import {
  extraFieldColumnDisplayLabel,
  FIXTURE_SCHEDULE_FIELD_LABELS,
  canonicalExtraFieldKey,
  consolidateExtraFieldsRecord,
  normalizeExtraFieldHeader,
  normalizeExtraFieldValue,
} from "@/schemas/fixtureScheduleColumns";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const OEM_CANONICAL_FIELD_KEYS = [
  "productName",
  "description",
  "model",
  ...SCHEDULE_GAP_FIELD_KEYS,
] as const;

function extraFieldRecordValue(
  fields: Record<string, string> | undefined,
  key: string
): string {
  const canonical = canonicalExtraFieldKey(key);
  for (const [rawKey, rawValue] of Object.entries(fields ?? {})) {
    const value = rawValue?.trim();
    if (!value || canonicalExtraFieldKey(rawKey) !== canonical) continue;
    return normalizeExtraFieldValue(canonical, value);
  }
  return "";
}

export type OemFieldProvenance = {
  oemFilledFieldKeys: string[];
  oemFilledExtraFieldKeys: string[];
};

export function computeOemFieldProvenance(
  line: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment
): OemFieldProvenance {
  const filled = enrichment.filledFields ?? {};
  const canonical = new Set<string>();

  for (const key of OEM_CANONICAL_FIELD_KEYS) {
    const oemVal =
      key === "model"
        ? enrichment.resolvedModel?.trim() || filled.model?.trim()
        : filled[key as ScheduleGapFieldKey | "productName" | "description"]?.trim();
    if (!oemVal) continue;

    if (key === "model") {
      const scheduleModel = enrichment.scheduleModel?.trim() || scheduleModelNumber(line);
      const rowModel = scheduleModelNumber(line);
      if (rowModel && oemVal.toUpperCase() === rowModel.toUpperCase() && scheduleModel && scheduleModel !== rowModel) {
        canonical.add("model");
      } else if (rowModel && oemVal.toUpperCase() === rowModel.toUpperCase() && !scheduleModel) {
        canonical.add("model");
      } else if (!rowModel && oemVal) {
        canonical.add("model");
      }
      continue;
    }

    const scheduleVal = (line[key as keyof FixtureScheduleLineDraft] as string | undefined)?.trim();
    if (!scheduleVal || scheduleVal === oemVal) {
      canonical.add(key);
    } else if (enrichment.modelMatchOnPage && enrichment.status !== "not_found") {
      canonical.add(key);
    }
  }

  if (
    !line.productName?.trim() &&
    filled.productName?.trim() &&
    !canonical.has("productName")
  ) {
    canonical.add("productName");
  }

  const extra = new Set<string>();
  const addOemExtra = (
    fields: Record<string, string> | undefined,
    requireScheduleMatch: boolean
  ) => {
    for (const [key, value] of Object.entries(fields ?? {})) {
      const k = key.trim();
      const v = value?.trim();
      if (!k || !v) continue;
      const canonical = canonicalExtraFieldKey(k);
      const normalized = normalizeExtraFieldValue(canonical, v);
      const scheduleVal = extraFieldRecordValue(line.extraFields, k);
      if (!requireScheduleMatch || !scheduleVal || scheduleVal === normalized) {
        extra.add(canonical);
      } else if (enrichment.modelMatchOnPage && enrichment.status !== "not_found") {
        extra.add(canonical);
      }
    }
  };

  addOemExtra(enrichment.filledExtraFields, true);
  addOemExtra(enrichment.oemAdditionalFields, true);

  return {
    oemFilledFieldKeys: [...canonical],
    oemFilledExtraFieldKeys: [...extra],
  };
}

export function enrichmentWithOemFieldProvenance(
  line: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment
): FixtureManufacturerEnrichment {
  const provenance = computeOemFieldProvenance(line, enrichment);
  return {
    ...enrichment,
    oemFilledFieldKeys: provenance.oemFilledFieldKeys,
    oemFilledExtraFieldKeys: provenance.oemFilledExtraFieldKeys,
  };
}

export function isOemFilledField(
  row: FixtureScheduleLineDraft,
  fieldKey: string
): boolean {
  const enrichment = row.manufacturerEnrichment;
  if (!enrichment) return false;

  if (enrichment.oemFilledFieldKeys?.includes(fieldKey)) return true;
  const canonicalExtraKey = canonicalExtraFieldKey(fieldKey);
  if (
    enrichment.oemFilledExtraFieldKeys?.some(
      (key) => canonicalExtraFieldKey(key) === canonicalExtraKey
    )
  ) {
    return true;
  }

  const inferred = computeOemFieldProvenance(row, enrichment);
  return (
    inferred.oemFilledFieldKeys.includes(fieldKey) ||
    inferred.oemFilledExtraFieldKeys.includes(fieldKey)
  );
}

export function scheduleFieldDisplay(
  row: FixtureScheduleLineDraft,
  key: (typeof OEM_CANONICAL_FIELD_KEYS)[number] | "scheduleDescription"
): { value: string; fromOem: boolean } {
  if (key === "scheduleDescription") {
    return { value: row.scheduleDescription?.trim() ?? "", fromOem: false };
  }

  if (key === "productName") {
    const schedule = scheduleProductName(row);
    if (schedule) {
      return { value: schedule, fromOem: isOemFilledField(row, "productName") };
    }
    const oem = row.manufacturerEnrichment?.filledFields?.productName?.trim() ?? "";
    const proven = oemFieldsProven(row.manufacturerEnrichment);
    return { value: oem, fromOem: Boolean(oem) && proven };
  }

  if (key === "model") {
    const value = scheduleModelNumber(row) ?? "";
    return { value, fromOem: isOemFilledField(row, "model") };
  }

  const value = (row[key] as string | null | undefined)?.trim() ?? "";
  if (value) {
    return { value, fromOem: isOemFilledField(row, key) };
  }

  const oem =
    row.manufacturerEnrichment?.filledFields?.[
      key as ScheduleGapFieldKey | "description"
    ]?.trim() ?? "";
  const proven = oemFieldsProven(row.manufacturerEnrichment);
  return {
    value: oem,
    fromOem: Boolean(oem) && proven && isOemFilledField(row, key),
  };
}

export function extraFieldDisplay(
  row: FixtureScheduleLineDraft,
  key: string
): { value: string; fromOem: boolean } {
  const value = extraFieldRecordValue(row.extraFields, key);
  if (value) {
    return { value, fromOem: isOemFilledField(row, key) };
  }
  const oem =
    extraFieldRecordValue(row.manufacturerEnrichment?.filledExtraFields, key) ||
    extraFieldRecordValue(row.manufacturerEnrichment?.oemAdditionalFields, key);
  return { value: oem, fromOem: Boolean(oem) };
}

export const OEM_REVIEW_FIELD_CLASS = "italic text-sky-700 dark:text-sky-300";

export const OEM_REVIEW_FIELD_TITLE =
  "Filled from manufacturer website — not from the schedule PDF";

export const OEM_UNVERIFIED_FIELD_TITLE =
  "From OEM web search — not yet confirmed against a downloaded spec sheet";

/** True when OEM field values were read from a saved spec PDF or proof capture. */
export function oemFieldsProven(enrichment: FixtureManufacturerEnrichment | null | undefined): boolean {
  if (!enrichment) return false;
  if (enrichment.status === "verified" || enrichment.status === "incomplete") return true;
  return Boolean(
    enrichment.specSheetUrl?.trim() ||
      enrichment.proofPageStoredFileId ||
      enrichment.proofGuideImageStoredFileIds?.length ||
      enrichment.proofPageUrl?.trim()
  );
}

export type FixtureDialogDataEntry = {
  key: string;
  label: string;
  value: string;
  fromOem: boolean;
};

const FIXTURE_DIALOG_FIELD_KEYS = [
  "tag",
  "quantity",
  "manufacturer",
  "productName",
  "model",
  "catalogNumber",
  "scheduleDescription",
  "description",
  "roomOrArea",
  ...SCHEDULE_GAP_FIELD_KEYS.filter((key) => key !== "description"),
  "distribution",
] as const;

function fixtureDialogEntryDedupeId(entry: FixtureDialogDataEntry): string {
  if (!entry.key.startsWith("extra:")) {
    return normalizeExtraFieldHeader(entry.key);
  }
  const rawKey = entry.key.slice("extra:".length);
  return normalizeExtraFieldHeader(canonicalExtraFieldKey(rawKey));
}

/** Drop duplicate rows (synonymous extra keys, repeated OEM fills, same label + value). */
function dedupeFixtureDialogEntries(entries: FixtureDialogDataEntry[]): FixtureDialogDataEntry[] {
  const seenIds = new Set<string>();
  const seenLabelValues = new Set<string>();
  const out: FixtureDialogDataEntry[] = [];

  for (const entry of entries) {
    const id = fixtureDialogEntryDedupeId(entry);
    const labelValue = `${entry.label.trim().toLowerCase()}|${entry.value.trim().toLowerCase()}`;
    if (seenIds.has(id) || seenLabelValues.has(labelValue)) continue;
    seenIds.add(id);
    seenLabelValues.add(labelValue);
    out.push(entry);
  }

  return out;
}

function findExtraFieldSourceKey(
  row: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment | null | undefined,
  canonicalKey: string
): string {
  for (const source of [
    row.extraFields,
    enrichment?.filledExtraFields,
    enrichment?.oemAdditionalFields,
  ]) {
    for (const key of Object.keys(source ?? {})) {
      if (canonicalExtraFieldKey(key) === canonicalKey) return key;
    }
  }
  return canonicalKey;
}

function catalogNumberDisplay(
  row: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment | null | undefined
): { value: string; fromOem: boolean } {
  const schedule = row.catalogNumber?.trim() ?? "";
  if (schedule) {
    return { value: schedule, fromOem: isOemFilledField(row, "catalogNumber") };
  }
  const oem = enrichment?.filledFields?.catalogNumber?.trim() ?? "";
  return { value: oem, fromOem: Boolean(oem) };
}

function descriptionDisplay(
  row: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment | null | undefined
): { value: string; fromOem: boolean } {
  const schedule = row.description?.trim() ?? "";
  if (schedule) {
    return { value: schedule, fromOem: isOemFilledField(row, "description") };
  }
  const oem = enrichment?.filledFields?.description?.trim() ?? "";
  return { value: oem, fromOem: Boolean(oem) };
}

/** All non-empty schedule + OEM fields for the manufacturer enrichment dialog. */
export function fixtureDialogDataEntries(
  line: FixtureScheduleLineDraft,
  enrichment?: FixtureManufacturerEnrichment | null
): FixtureDialogDataEntry[] {
  const row: FixtureScheduleLineDraft = enrichment
    ? { ...line, manufacturerEnrichment: enrichmentWithOemFieldProvenance(line, enrichment) }
    : line;

  const entries: FixtureDialogDataEntry[] = [];
  const acuityHints = new Map(
    acuityCatalogFieldHints(enrichment).map((hint) => [hint.key, hint] as const)
  );

  for (const key of FIXTURE_DIALOG_FIELD_KEYS) {
    let display: { value: string; fromOem: boolean };
    if (key === "tag") {
      display = { value: row.tag?.trim() ?? "", fromOem: false };
    } else if (key === "quantity") {
      display =
        row.quantity != null
          ? { value: String(row.quantity), fromOem: false }
          : { value: "", fromOem: false };
    } else if (key === "manufacturer") {
      display = { value: row.manufacturer?.trim() ?? "", fromOem: false };
    } else if (key === "catalogNumber") {
      display = catalogNumberDisplay(row, enrichment);
    } else if (key === "description") {
      display = descriptionDisplay(row, enrichment);
    } else if (key === "distribution") {
      const hint = acuityHints.get("distribution");
      display = hint
        ? { value: hint.value, fromOem: true }
        : { value: "", fromOem: false };
      if (hint) acuityHints.delete("distribution");
    } else {
      display = scheduleFieldDisplay(
        row,
        key as Parameters<typeof scheduleFieldDisplay>[1]
      );
    }

    let fieldLabel: string | undefined;
    if (!display.value) {
      const hint = acuityHints.get(key);
      if (hint) {
        display = { value: hint.value, fromOem: true };
        fieldLabel = hint.label;
        acuityHints.delete(key);
      }
    }

    if (!display.value) continue;

    const label =
      fieldLabel ??
      FIXTURE_SCHEDULE_FIELD_LABELS[key] ??
      (key === "catalogNumber" ? "Catalog #" : key === "distribution" ? "Distribution" : key);

    entries.push({
      key,
      label,
      value: display.value,
      fromOem: display.fromOem,
    });
  }

  const extraKeys = new Set<string>([
    ...Object.keys(row.extraFields ?? {}),
    ...Object.keys(enrichment?.filledExtraFields ?? {}),
    ...Object.keys(enrichment?.oemAdditionalFields ?? {}),
  ]);

  const mergedExtra = consolidateExtraFieldsRecord({
    ...(row.extraFields ?? {}),
    ...(enrichment?.filledExtraFields ?? {}),
    ...(enrichment?.oemAdditionalFields ?? {}),
  });

  if (mergedExtra) {
    for (const canonicalKey of Object.keys(mergedExtra).sort((a, b) => a.localeCompare(b))) {
      const value = mergedExtra[canonicalKey]?.trim() ?? "";
      if (!value) continue;

      const sourceKey = findExtraFieldSourceKey(row, enrichment, canonicalKey);
      const display = extraFieldDisplay(row, sourceKey);
      const resolvedValue = display.value.trim() || value;

      entries.push({
        key: `extra:${canonicalKey}`,
        label: extraFieldColumnDisplayLabel(sourceKey),
        value: resolvedValue,
        fromOem: display.fromOem,
      });
    }
  } else {
    for (const key of [...extraKeys].sort((a, b) => a.localeCompare(b))) {
      const display = extraFieldDisplay(row, key);
      if (!display.value) continue;
      entries.push({
        key: `extra:${key}`,
        label: extraFieldColumnDisplayLabel(key),
        value: display.value,
        fromOem: display.fromOem,
      });
    }
  }

  return dedupeFixtureDialogEntries(entries);
}
