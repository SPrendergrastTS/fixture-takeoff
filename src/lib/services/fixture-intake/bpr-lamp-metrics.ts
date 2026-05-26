import type { FixtureScheduleCanonicalField } from "@/schemas/fixtureScheduleColumns";
import { parseLampColumnAttributes } from "@/lib/services/fixture-intake/lamp-column-parser";

export function stripScheduleValuePrefix(value: string): string {
  return value.trim().replace(/^:\s*/, "").trim();
}

export function isLabelOnlyScheduleValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^(Location|Control|Mounting|Finish|Description):\s*$/i.test(trimmed)) return true;
  return /^(Lamp type|Luminaire lumens output|Power consumptions|Colour temperature|Color temperature|Colour rendering \(CRI\)|Color rendering \(CRI\)|Efficacy):?\s*$/i.test(
    trimmed
  );
}

function rowCells(line: string): string[] {
  return line.includes("\t")
    ? line.split("\t").map((cell) => cell.trim())
    : line.trim().split(/\s{2,}/).map((cell) => cell.trim());
}

function shouldReplaceField(
  field: FixtureScheduleCanonicalField,
  existing: string | undefined,
  next: string
): boolean {
  if (!existing) return true;
  if (field === "remarks" && /^\d{2,3}\+?$/.test(next) && !/^\d{2,3}\+?$/.test(existing)) {
    return true;
  }
  if (field === "lumens" && /\d+lm/i.test(next) && !/^\d+\s*lm$/i.test(existing.trim())) {
    return true;
  }
  if (field === "colorTemp" && /^\d{4}K$/i.test(next)) return true;
  if (field === "wattage" && /^\d+(?:\.\d+)?W$/i.test(next)) return true;
  if (field === "lampType" && /^LED/i.test(next)) return true;
  return false;
}

function assignField(
  dataByTag: Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>,
  tag: string,
  field: FixtureScheduleCanonicalField,
  rawValue: string
) {
  const value = stripScheduleValuePrefix(rawValue);
  if (!value || isLabelOnlyScheduleValue(value)) return;
  const row = dataByTag.get(tag);
  if (!row) return;
  if (!shouldReplaceField(field, row[field], value)) return;
  row[field] = value;
}

function assignParsedAttrs(
  dataByTag: Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>,
  tag: string,
  blob: string
) {
  const parsed = parseLampColumnAttributes(blob);
  const row = dataByTag.get(tag);
  if (!row) return;

  if (parsed.type) assignField(dataByTag, tag, "lampType", parsed.type);
  if (parsed.lumens) assignField(dataByTag, tag, "lumens", parsed.lumens);
  if (parsed.colorTemp) assignField(dataByTag, tag, "colorTemp", parsed.colorTemp);
  if (parsed.cri) assignField(dataByTag, tag, "remarks", parsed.cri);
  if (parsed.wattage) assignField(dataByTag, tag, "wattage", parsed.wattage);
  if (parsed.dimming) assignField(dataByTag, tag, "dimming", parsed.dimming);
  if (parsed.voltage) assignField(dataByTag, tag, "voltage", parsed.voltage);
}

function isColorTempValueRow(values: string[]): boolean {
  return values.length > 0 && values.every((value) => /^\d{4}K$/i.test(value));
}

function isPowerCriPairRow(values: string[]): boolean {
  if (values.length < 2 || values.length % 2 !== 0) return false;
  return values.every(
    (value) => /^\d+(?:\.\d+)?W$/i.test(value) || /^\d{2,3}\+?$/.test(value)
  );
}

function isEfficacyRow(values: string[]): boolean {
  return values.length > 0 && values.every((value) => /^\d+(?:\.\d+)?\s*lm\/W$/i.test(value));
}

function normalizedRowValues(cells: string[]): string[] {
  return cells.map((cell) => stripScheduleValuePrefix(cell)).filter(Boolean);
}

/** BPR cards stack power/CRI pairs in one TSV row; map pairs back onto fixture columns. */
export function applyBprLampMetricsToCardFields(input: {
  dataByTag: Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>;
  tagColumns: Array<{ tag: string; colIdx: number }>;
  lines: string[];
  valueColIndexForRow: (cells: string[], tagColIdx: number) => number;
}): void {
  const lampRowIdx = input.lines.findIndex((line) => /^Lamp\(s\)/i.test(line.trim()));
  if (lampRowIdx < 0) return;

  const endIdx = input.lines.findIndex(
    (line, index) => index > lampRowIdx && /Product range|Code No\./i.test(line)
  );
  const startIdx = Math.max(0, lampRowIdx - 4);
  const section = input.lines.slice(
    startIdx,
    endIdx > lampRowIdx ? endIdx : lampRowIdx + 6
  );
  const tags = input.tagColumns.map((column) => column.tag);

  for (const line of section) {
    const cells = rowCells(line);
    const values = normalizedRowValues(cells);

    if (/^Lamp\(s\)/i.test(cells[0] ?? "")) {
      const lampValues = values.filter((value) => /^LED/i.test(value));
      if (lampValues.length === tags.length) {
        for (let index = 0; index < tags.length; index += 1) {
          assignField(input.dataByTag, tags[index]!, "lampType", lampValues[index]!);
        }
      } else {
        for (const { tag, colIdx } of input.tagColumns) {
          const value = stripScheduleValuePrefix(cells[input.valueColIndexForRow(cells, colIdx)] ?? "");
          if (value) assignField(input.dataByTag, tag, "lampType", value);
        }
      }
      continue;
    }

    if (isColorTempValueRow(values)) {
      for (let index = 0; index < tags.length; index += 1) {
        const value = values[index];
        if (value) assignField(input.dataByTag, tags[index]!, "colorTemp", value);
      }
      continue;
    }

    if (isEfficacyRow(values)) continue;

    if (isPowerCriPairRow(values)) {
      for (let pairIndex = 0; pairIndex < values.length / 2; pairIndex += 1) {
        const tag = tags[pairIndex];
        if (!tag) continue;
        const power = values[pairIndex * 2];
        const cri = values[pairIndex * 2 + 1];
        if (power) assignField(input.dataByTag, tag, "wattage", power);
        if (cri) assignField(input.dataByTag, tag, "remarks", cri.replace(/\+$/, ""));
      }
      continue;
    }

    if (/Luminaire lumens output/i.test(line)) {
      for (let index = 0; index < tags.length; index += 1) {
        const blob = stripScheduleValuePrefix(cells[index] ?? "");
        if (blob) assignParsedAttrs(input.dataByTag, tags[index]!, blob);
      }
    }
  }
}
