import { parseOrderingGuideColumnsFromSpecText } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import type { FetchedSource, OrderingGuide, OrderingGuideSegment } from "@/lib/services/spec-searcher/types";

const SEGMENT_VALUE_RE = /\b([A-Z0-9/-]{2,24})\b(?:\s*[-–:]\s*([^\n]{3,80}))?/g;

export function parseOrderingGuide(source: FetchedSource): OrderingGuide | null {
  const text = source.pdfText ?? source.text;
  const columns = parseOrderingGuideColumnsFromSpecText(text);
  if (columns.length < 2) return null;

  const segments: OrderingGuideSegment[] = columns.map((name, index) => ({
    name,
    position: index,
    allowedValues: extractAllowedValuesForColumn(text, name),
    required: true,
    evidence: `Ordering guide column "${name}" detected in source text`,
  }));

  const familyMatch = /\b(OPM4|EVO|CPX|WL\d|BPRO\d)\b/i.exec(text);

  return {
    productFamily: familyMatch?.[1]?.toUpperCase(),
    baseModel: familyMatch?.[1]?.toUpperCase(),
    structureDescription: columns.join(" - "),
    segments,
  };
}

function extractAllowedValuesForColumn(text: string, column: string): string[] {
  const section = text.slice(0, 12000);
  const colIdx = section.toLowerCase().indexOf(column.toLowerCase());
  if (colIdx < 0) return [];

  const window = section.slice(colIdx, colIdx + 600);
  const values = new Set<string>();
  let match: RegExpExecArray | null;
  SEGMENT_VALUE_RE.lastIndex = 0;
  while ((match = SEGMENT_VALUE_RE.exec(window)) !== null) {
    const token = match[1]?.trim();
    if (!token || token.toLowerCase() === column.toLowerCase()) continue;
    values.add(token);
    if (values.size >= 24) break;
  }
  return [...values];
}
