import type {
  OrderingGuideSegment,
} from "@/lib/services/spec-searcher/types";
import type { OemConfiguratorAdapter } from "@/lib/services/spec-searcher/configurator-adapters/types";

export const weEfConfiguratorAdapter: OemConfiguratorAdapter = {
  id: "we-ef",
  label: "WE-EF",
  detect({ result, sourceText }) {
    return (
      result.manufacturerDomain === "we-ef.com" ||
      result.manufacturer?.toLowerCase() === "we-ef" ||
      /\bWE-EF\b/i.test(sourceText ?? "")
    );
  },
  buildSegments({ guideSegments, optionRows }) {
    const segments: OrderingGuideSegment[] = [];
    let position = 0;

    const distributionValues = dedupeOptions(
      optionRows
        .map((row) => row["Light Distribution"])
        .map((value) => lightDistributionEvidenceTerm(value))
    );
    if (distributionValues.length > 0) {
      segments.push(weEfSegment("Light Distribution", position++, distributionValues, "WE-EF configurations table"));
    }

    const catalogValues = dedupeOptions([
      ...optionRows.map((row) => row["Catalog Number"]),
      ...guideSegmentAllowedValues(guideSegments, "Catalog Number"),
    ]);
    if (catalogValues.length > 0) {
      segments.push(weEfSegment("Catalog Number", position++, catalogValues, "WE-EF configurations table"));
    }

    const lumenValues = dedupeOptions(
      optionRows.map((row) => row.Lumens ?? row["Rated Lumens"])
    );
    if (lumenValues.length > 0) {
      segments.push(weEfSegment("Lumens", position++, lumenValues, "WE-EF configurations table"));
    }

    const finishValues = guideSegmentAllowedValues(guideSegments, "Finish");
    if (finishValues.length > 0) {
      segments.push(weEfSegment("Finish", position++, finishValues, "WE-EF finish / color options"));
    }

    return segments.length > 0 ? segments : [...guideSegments];
  },
  normalizeFeatureMap({ result }) {
    const out: Record<string, string | null> = {
      manufacturer: result.manufacturer ?? null,
      productFamily: result.productFamily ?? null,
      modelNumber:
        result.configuratorMirror?.assembledModelNumber ??
        result.finalModelNumber ??
        result.modelNumberRaw ??
        null,
    };
    for (const segment of result.configuratorMirror?.segments ?? []) {
      out[segment.name] = segment.selectedValue;
    }
    return out;
  },
};

function weEfSegment(
  name: string,
  position: number,
  allowedValues: string[],
  evidence: string
): OrderingGuideSegment {
  return {
    name,
    position,
    allowedValues,
    required: true,
    evidence,
  };
}

function guideSegmentAllowedValues(
  segments: OrderingGuideSegment[],
  segmentName: string
): string[] {
  const segment = segments.find((candidate) => sameOrderCodeToken(candidate.name, segmentName));
  return dedupeOptions(segment?.allowedValues ?? []);
}

function dedupeOptions(values: Array<string | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed || isOrderCodePlaceholder(trimmed) || seen.has(trimmed.toUpperCase())) continue;
    seen.add(trimmed.toUpperCase());
    out.push(trimmed);
  }
  return out;
}

function isOrderCodePlaceholder(value: string): boolean {
  return /^__.+_UNKNOWN__$/.test(value) || /^\[[^\]]+\]$/.test(value);
}

function sameOrderCodeToken(a: string, b: string): boolean {
  return a.toUpperCase().replace(/[^A-Z0-9]+/g, "") ===
    b.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function lightDistributionEvidenceTerm(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const bracketed = trimmed.match(/^\[([A-Z0-9]+)\]/i)?.[1];
  return bracketed?.toUpperCase() ?? trimmed;
}
