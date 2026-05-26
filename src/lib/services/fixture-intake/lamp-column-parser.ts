import type { TechnicalAttributes } from "@/lib/services/fixture-intake/types";
import type { FixtureEvidence } from "@/lib/services/fixture-intake/types";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import {
  isLabelOnlyScheduleValue,
  stripScheduleValuePrefix,
} from "@/lib/services/fixture-intake/bpr-lamp-metrics";

/** Parse Lamp(s) / remarks blobs into structured schedule attributes. */
export function parseLampColumnAttributes(text: string): TechnicalAttributes {
  const attrs: TechnicalAttributes = {};
  const upper = text.toUpperCase();

  const lumens =
    text.match(/\b(\d{3,5})\s*lm\b/i) ??
    text.match(/output:\s*(\d{3,5})\s*lm/i) ??
    text.match(/lumens?:\s*(\d{3,5})/i);
  if (lumens?.[1]) attrs.lumens = `${lumens[1]}lm`;

  const cct = text.match(/\b(\d{4})\s*K\b/i) ?? text.match(/\b(\d{4})K\b/i);
  if (cct?.[1]) attrs.colorTemp = `${cct[1]}K`;

  const cri =
    text.match(/\b(\d{2,3})\s*CRI\b/i) ??
    text.match(/\bCRI\s*(\d{2,3})\b/i) ??
    text.match(/colour rendering\s*\(CRI\)\s*(\d{2,3})/i) ??
    text.match(/color rendering\s*\(CRI\)\s*(\d{2,3})/i);
  if (cri?.[1]) attrs.cri = cri[1].replace(/\+$/, "");

  const criLabel =
    text.match(/colou?r rendering\s*\(CRI\)\s*:?\s*(\d{2,3})\+?/i) ??
    text.match(/colou?r rendering\s*\(CRI\)\s*:?\s*(\d{2,3})/i);
  if (criLabel?.[1]) attrs.cri = criLabel[1].replace(/\+$/, "");

  const power = text.match(/power consum(?:ption)?s?\s*:?\s*(\d+(?:\.\d+)?W)/i);
  if (power?.[1]) attrs.wattage = power[1];

  if (/\b0-?10V\b/i.test(text) || /\b1%\s*0-?10V\b/i.test(text)) {
    attrs.dimming = "0-10V";
  } else if (/\bDALI\b/i.test(text)) {
    attrs.dimming = "DALI";
  }

  if (/\bRECESSED\b/.test(upper)) attrs.mounting = "Recessed";
  else if (/\bSUSP(?:ENDED)?\b|\bPENDANT\b/.test(upper)) attrs.mounting = "Suspended";
  else if (/\bSURFACE\s+MOUNT(?:ED)?\b/.test(upper)) attrs.mounting = "Surface mount";
  else if (/\bWALL\s+MOUNT(?:ED)?\b|\bAWL\b/.test(upper)) attrs.mounting = "Wall mount";

  const voltageMatches = [...text.matchAll(/\b(\d{2,3})\s*V(?:OLT)?S?\b/gi)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value >= 100);
  if (voltageMatches.length > 0) {
    attrs.voltage = `${voltageMatches[voltageMatches.length - 1]}V`;
  }

  if (/\bLED\b/i.test(text)) attrs.type = "LED";

  return attrs;
}

export function mergeLampAttributesFromFields(input: {
  fields: Record<string, string | undefined>;
  attrs: TechnicalAttributes;
  evidence: FixtureEvidence[];
  evidenceBase: Omit<Parameters<typeof appendEvidence>[1], "field" | "value">;
}): TechnicalAttributes {
  const blobs = Object.values(input.fields).filter((value): value is string => Boolean(value?.trim()));

  const merged = { ...input.attrs };
  for (const rawBlob of blobs) {
    const blob = stripScheduleValuePrefix(rawBlob);
    if (!blob || isLabelOnlyScheduleValue(blob)) continue;
    const parsed = parseLampColumnAttributes(blob);
    for (const [key, value] of Object.entries(parsed) as Array<
      [keyof TechnicalAttributes, string | undefined]
    >) {
      if (!value?.trim() || merged[key]) continue;
      merged[key] = value.trim();
      input.evidence.push(
        ...appendEvidence([], {
          ...input.evidenceBase,
          field: key,
          value: value.trim(),
          evidenceText: blob.slice(0, 240),
          confidence: 0.86,
        })
      );
    }
  }
  return merged;
}
