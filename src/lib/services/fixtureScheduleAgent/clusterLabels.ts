/**
 * Cluster freeform observation labels into a small set of canonical / extras
 * columns. Pure functions — no LLM in this loop.
 *
 * Strategy (in priority order, first match wins):
 *  1. The existing alias map: `canonicalFieldFromHeader` maps drawing column
 *     headers to canonical schema fields (wattage, voltage, …). Use it first.
 *  2. The extras alias map: `canonicalExtraFieldKey` collapses synonyms like
 *     "IP rating" / "Ingress protection" → "IP". Use it for non-canonical
 *     labels.
 *  3. Fallback: keep the label as a freeform extras key, formatted nicely
 *     via `formatColumnHeaderLabel`.
 */

import {
  canonicalExtraFieldKey,
  canonicalFieldFromHeader,
  extraFieldColumnDisplayLabel,
  FIXTURE_SCHEDULE_FIELD_LABELS,
  formatColumnHeaderLabel,
  type FixtureScheduleCanonicalField,
} from "@/schemas/fixtureScheduleColumns";
import type { ZoneObservation, ZoneReading } from "@/schemas/fixtureScheduleAgent";

/** Canonical field key that's a valid optional column on a schedule. */
const OPTIONAL_CANONICAL_FIELDS = new Set<FixtureScheduleCanonicalField>([
  "scheduleDescription",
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
]);

export type ClusteredObservation = {
  /** Column key (canonical field name OR extras key). */
  key: string;
  /** Human label. */
  label: string;
  /** "canonical" when key is a FixtureScheduleLineDraft field, "extra" otherwise. */
  kind: "canonical" | "extra";
  /** Normalized value (extras-aware normalization). */
  value: string;
  /** Verbatim label as it appeared in the zone. */
  rawLabel: string;
  rawValue: string;
  tag: string;
};

export type LabelCluster = {
  key: string;
  label: string;
  kind: "canonical" | "extra";
  rawLabels: string[];
  /** Per-tag value (the picked-richer value when a tag had several). */
  valueByTag: Map<string, string>;
};

/** Labels that should never become their own column — they belong to the locked manufacturer / required fields. */
const SUPPRESSED_OBSERVATION_LABELS = new Set([
  "company",
  "contact",
  "contact name",
  "tel",
  "tel.",
  "tel. no",
  "tel. no.",
  "telephone",
  "phone",
  "email",
  "e-mail",
  "type",
  "mark",
  "ref",
  "ref.",
  "tag",
]);

function isSuppressedLabel(rawLabel: string): boolean {
  const norm = rawLabel.trim().toLowerCase().replace(/[:#]+$/g, "").trim();
  return SUPPRESSED_OBSERVATION_LABELS.has(norm);
}

/** Run-once classifier: given one observation, decide which column it belongs to. */
export function classifyObservation(
  observation: ZoneObservation,
  tag: string
): ClusteredObservation | null {
  const rawLabel = observation.label.trim();
  const rawValue = observation.value.trim();
  if (!rawLabel || !rawValue) return null;
  if (rawLabel.startsWith("_")) return null; // internal markers like "_missing_required"
  if (isSuppressedLabel(rawLabel)) return null;

  const canonical = canonicalFieldFromHeader(rawLabel);
  if (canonical && OPTIONAL_CANONICAL_FIELDS.has(canonical)) {
    const label = FIXTURE_SCHEDULE_FIELD_LABELS[canonical] ?? canonical;
    return {
      key: canonical,
      label,
      kind: "canonical",
      value: rawValue,
      rawLabel,
      rawValue,
      tag,
    };
  }

  // Skip mappings that would land in tag/manufacturer/productName/model —
  // those are already locked by the required-fields path.
  if (
    canonical === "tag" ||
    canonical === "manufacturer" ||
    canonical === "productName" ||
    canonical === "model" ||
    canonical === "catalogNumber" ||
    canonical === "quantity"
  ) {
    return null;
  }

  const extraKey = canonicalExtraFieldKey(rawLabel);
  return {
    key: extraKey,
    label: extraFieldColumnDisplayLabel(extraKey),
    kind: "extra",
    value: rawValue,
    rawLabel,
    rawValue,
    tag,
  };
}

/** Cluster every observation across every zone reading into one column per key. */
export function clusterReadings(readings: readonly ZoneReading[]): LabelCluster[] {
  const byKey = new Map<string, LabelCluster>();

  for (const reading of readings) {
    for (const observation of reading.observations) {
      const classified = classifyObservation(observation, reading.tag);
      if (!classified) continue;

      const existing = byKey.get(classified.key);
      if (existing) {
        if (!existing.rawLabels.includes(classified.rawLabel)) {
          existing.rawLabels.push(classified.rawLabel);
        }
        const prevValue = existing.valueByTag.get(classified.tag);
        existing.valueByTag.set(
          classified.tag,
          prevValue ? pickRicher(prevValue, classified.value) : classified.value
        );
      } else {
        byKey.set(classified.key, {
          key: classified.key,
          label: classified.label,
          kind: classified.kind,
          rawLabels: [classified.rawLabel],
          valueByTag: new Map([[classified.tag, classified.value]]),
        });
      }
    }
  }

  return [...byKey.values()];
}

function pickRicher(a: string, b: string): string {
  if (a === b) return a;
  if (a.includes(b)) return a;
  if (b.includes(a)) return b;
  return a.length >= b.length ? a : b;
}

/** Format a label header consistently — used by the planner for column display. */
export function formatColumnLabel(key: string): string {
  const canonical = FIXTURE_SCHEDULE_FIELD_LABELS[key];
  if (canonical) return canonical;
  return formatColumnHeaderLabel(key);
}
