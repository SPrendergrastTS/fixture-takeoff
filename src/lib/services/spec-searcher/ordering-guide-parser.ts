import {
  orderingGuideSectionText,
  parseOrderingGuideColumnsFromSpecText,
} from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { tokenMatchesGuideColumn } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import type {
  FetchedSource,
  OrderingGuide,
  OrderingGuideOptionRow,
  OrderingGuideSegment,
} from "@/lib/services/spec-searcher/types";

const JUNK_TOKEN_RE =
  /^(?:WE-EF|LIGHTING|USA|LLC|LED|PHONE|HTTPS|HTTP|SUBJECT|GENERATED|CUSTOMERSUPPORT|DRIVE|WARRENDALE|KEystone|ERRORS|DESCRIPTION|SPECIFICATIONS|MATERIAL|ADDITIONAL|LISTINGS|WINDAGE|LIFETIME|OPTIONS|CONFIGURATIONS|NOMINAL|WATT|POWER|DELIVERED|RATED|INPUT|LUMENS|PART|SOURCE|LIGHT|GOBO|PROJECTOR|FLC\d{3}|XXX-XXXX)$/i;

export function parseOrderingGuide(source: FetchedSource): OrderingGuide | null {
  const text = source.pdfText ?? source.text;
  const weefGuide = parseWeEfOrderingGuideFromSpecText(text);
  if (weefGuide) return weefGuide;

  const exampleSpecGuide = parseExampleSpecificationOrderingGuideFromSpecText(text);
  if (exampleSpecGuide) return exampleSpecGuide;

  const columns = parseOrderingGuideColumnsFromSpecText(text);
  if (columns.length < 2) return null;

  const section = orderingGuideSectionText(text);
  const segments: OrderingGuideSegment[] = columns.map((name, index) => ({
    name,
    position: index,
    allowedValues: extractAllowedValuesForColumn(section, name, columns),
    required: true,
    evidence: `Ordering guide column "${name}" detected in source text`,
  }));

  const familyMatch = /\b(OPM4|EVO|CPX|WL\d|BPRO\d|FLC\d{3})\b/i.exec(text);

  return {
    productFamily: familyMatch?.[1]?.toUpperCase(),
    baseModel: familyMatch?.[1]?.toUpperCase(),
    structureDescription: columns.join(" - "),
    segments,
  };
}

/** Light Projects and similar OEM sheets: EXAMPLE SPECIFICATION + segment option tables. */
export function parseExampleSpecificationOrderingGuideFromSpecText(
  specText: string
): OrderingGuide | null {
  const text = specText.trim();
  if (!/\bEXAMPLE\s+SPECIFICATION\b/i.test(text)) return null;

  const section = sliceExampleSpecificationSection(text);
  const segments = parseExampleSpecSegmentTables(section);
  if (segments.length < 2) return null;

  const familyMatch = /\b(LEDSTAR\d*|4500\d{4})\b/i.exec(text);

  return {
    productFamily: familyMatch?.[1]?.toUpperCase(),
    baseModel: familyMatch?.[1]?.toUpperCase(),
    structureDescription: segments.map((segment) => segment.name).join(" - "),
    segments,
  };
}

function sliceExampleSpecificationSection(specText: string): string {
  const start = specText.search(/\bEXAMPLE\s+SPECIFICATION\b/i);
  if (start < 0) return specText;
  const tail = specText.slice(start);
  const end = tail.search(
    /\b(?:SPOTLIGHT\s+LED\s+POWER|PHOTOMETRIC\s+DATA|DELIVERED\s+LUMINOUS|DRIVERS|ACCESSORIES)\b/i
  );
  return end > 80 ? tail.slice(0, end) : tail.slice(0, 5000);
}

const EXAMPLE_SPEC_SEGMENT_HEADERS: Array<{ name: string; pattern: RegExp }> = [
  { name: "Cable Type", pattern: /\bCABLE\s+TYPE\b/i },
  { name: "Colour", pattern: /\b(?:LUMENS\s*\/\s*COLOUR|LED\s+SOURCE(?:\s+LUMENS)?)\b/i },
  { name: "Beam", pattern: /\bBEAM\b/i },
  { name: "Finish", pattern: /\bFINISH\b/i },
];

function looksLikeTableHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (/[,;]/.test(trimmed) && !trimmed.includes("\t")) return false;
  if (/^\d/.test(trimmed)) return false;
  return true;
}

function parseExampleSpecSegmentTables(section: string): OrderingGuideSegment[] {
  const lines = section
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const multiColumn = parseMultiColumnSegmentTables(lines);
  if (multiColumn.length >= 2) return multiColumn;

  const segments: OrderingGuideSegment[] = [];
  let position = 0;
  for (const spec of EXAMPLE_SPEC_SEGMENT_HEADERS) {
    const allowedValues = extractSegmentTableValues(section, spec.pattern);
    if (allowedValues.length === 0) continue;
    segments.push({
      name: spec.name,
      position: position++,
      allowedValues,
      required: true,
      evidence: `Segment table "${spec.name}" under EXAMPLE SPECIFICATION`,
    });
  }

  mergeExampleCodeHints(section, segments);
  return segments;
}

function parseMultiColumnSegmentTables(lines: readonly string[]): OrderingGuideSegment[] {
  let headerIdx = -1;
  const columns: Array<{ name: string; colIndex: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!looksLikeTableHeaderLine(line)) continue;
    const parts = line.split(/\t+/).map((part) => part.trim());
    const rowColumns: Array<{ name: string; colIndex: number }> = [];

    if (parts.length > 1) {
      for (const spec of EXAMPLE_SPEC_SEGMENT_HEADERS) {
        const colIndex = parts.findIndex((part) => spec.pattern.test(part));
        if (colIndex >= 0) rowColumns.push({ name: spec.name, colIndex });
      }
    } else {
      for (const spec of EXAMPLE_SPEC_SEGMENT_HEADERS) {
        if (spec.pattern.test(line)) {
          rowColumns.push({ name: spec.name, colIndex: 0 });
        }
      }
    }

    if (rowColumns.length >= 2) {
      headerIdx = i;
      columns.push(...rowColumns);
      break;
    }
  }

  if (headerIdx < 0 || columns.length === 0) return [];

  const valuesByName = new Map<string, string[]>(
    columns.map((column) => [column.name, [] as string[]])
  );

  for (let i = headerIdx + 1; i < Math.min(lines.length, headerIdx + 24); i++) {
    const line = lines[i]!;
    if (isExampleSpecSectionBreak(line)) break;

    const parts = line.split(/\t+/).map((part) => part.trim());
    const rowCodes = extractRowSegmentCodes(parts, columns);
    let pushed = false;
    for (const [name, token] of rowCodes) {
      if (!token) continue;
      valuesByName.get(name)?.push(token);
      pushed = true;
    }

    if (pushed) continue;

    if (parts.length === 1) {
      const token = extractSegmentCodeToken(line);
      if (token && columns.length === 1) valuesByName.get(columns[0]!.name)?.push(token);
    }
  }

  const segments: OrderingGuideSegment[] = [];
  let position = 0;
  const seenNames = new Set<string>();
  for (const column of columns) {
    if (seenNames.has(column.name)) continue;
    seenNames.add(column.name);
    const allowedValues = dedupeValues(valuesByName.get(column.name) ?? []);
    if (allowedValues.length === 0) continue;
    segments.push({
      name: column.name,
      position: position++,
      allowedValues,
      required: true,
      evidence: `Multi-column segment table "${column.name}" under EXAMPLE SPECIFICATION`,
    });
  }

  mergeExampleCodeHints(lines.join("\n"), segments);
  return segments;
}

function isExampleSpecSectionBreak(line: string): boolean {
  const head = (line.split(/\t/)[0]?.trim() ?? line).trim();
  if (!looksLikeTableHeaderLine(head)) return false;
  return /^(?:CABLE\s+TYPE|LED\s+SOURCE|LUMENS|BEAM|FINISH|PHOTOMETRIC|DRIVERS|ACCESSORIES|EXAMPLE|Technical|Product\s+code|SPOTLIGHT)/i.test(
    head
  );
}

function extractSegmentCodeToken(cell: string): string | null {
  const trimmed = cell.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d{1,3}[A-Z]{0,2})\b/);
  return match?.[1] ?? null;
}

/** Map one data row to segment codes using header column indices (handles code/desc pairs). */
function extractRowSegmentCodes(
  parts: readonly string[],
  columns: readonly { name: string; colIndex: number }[]
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (parts.length === 0 || columns.length === 0) return out;

  const pairedLayout = parts.length >= columns.length * 2 - 1;

  for (const column of columns) {
    let token: string | null = null;
    if (pairedLayout) {
      token = extractSegmentCodeToken(parts[column.colIndex * 2]?.trim() ?? "");
    } else {
      token = extractSegmentCodeToken(parts[column.colIndex]?.trim() ?? "");
    }
    if (!token) {
      const start = pairedLayout ? column.colIndex * 2 : column.colIndex;
      const end = pairedLayout ? start + 2 : start + 1;
      for (let i = start; i < Math.min(parts.length, end + 1); i++) {
        token = extractSegmentCodeToken(parts[i]?.trim() ?? "");
        if (token) break;
      }
    }
    out.set(column.name, token);
  }

  return out;
}

/** Pull segment tokens from the dashed example catalog code when tables are sparse. */
function mergeExampleCodeHints(section: string, segments: OrderingGuideSegment[]): void {
  const exampleMatch =
    section.match(/\b(\d{4,8})\s*[-–]\s*([\dA-Z]{1,4})\s*[-–]\s*(\d{3})\s*[-–]\s*([\dA-Z]{1,4})\s*[-–]\s*([\dA-Z]{1,4})\b/i) ??
    section.match(/\b(\d{4,8})-(\d{3})-([\dA-Z]{1,4})-([\dA-Z]{1,4})\b/i);

  if (!exampleMatch) return;

  const hints =
    exampleMatch.length >= 6
      ? [
          { name: "Cable Type", token: exampleMatch[2]! },
          { name: "Colour", token: exampleMatch[3]! },
          { name: "Beam", token: exampleMatch[4]! },
          { name: "Finish", token: exampleMatch[5]! },
        ]
      : [
          { name: "Colour", token: exampleMatch[2]! },
          { name: "Beam", token: exampleMatch[3]! },
          { name: "Finish", token: exampleMatch[4]! },
        ];

  for (const hint of hints) {
    const segment = segments.find((entry) => entry.name === hint.name);
    if (!segment) continue;
    if (!segment.allowedValues.some((value) => value.toUpperCase() === hint.token.toUpperCase())) {
      segment.allowedValues.unshift(hint.token);
    }
  }
}

function extractSegmentTableValues(text: string, headerPattern: RegExp): string[] {
  const lines = text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let headerLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!looksLikeTableHeaderLine(line)) continue;
    if (headerPattern.test(line)) {
      headerLineIdx = i;
      break;
    }
  }
  if (headerLineIdx < 0) return [];

  const values: string[] = [];
  for (let i = headerLineIdx + 1; i < Math.min(lines.length, headerLineIdx + 20); i++) {
    const line = lines[i]!;
    if (isExampleSpecSectionBreak(line)) {
      if (values.length > 0) break;
      continue;
    }

    if (line.includes("\t")) {
      for (const cell of line.split(/\t+/)) {
        const token = extractSegmentCodeToken(cell.trim());
        if (token) values.push(token);
      }
      continue;
    }

    const tokenMatch = line.match(/^(\d{1,3}[A-Z]{0,2})\b/);
    if (tokenMatch?.[1]) values.push(tokenMatch[1]);
  }

  return dedupeValues(values);
}

/** WE-EF family spec sheets use finish / CCT / distribution / catalog tables — not Acuity-style bars. */
export function parseWeEfOrderingGuideFromSpecText(specText: string): OrderingGuide | null {
  const text = specText.trim();
  if (!text) return null;

  const isWeEfFamily =
    /\b(?:FLC|FRC|FPL|FTB|FSC|FMC)\d{2,3}\b/i.test(text) ||
    /\bXXX-XXXX-\d{4}\b/.test(text) ||
    (/\bWE-EF\b/i.test(text) && /\b\d{3}-\d{4}\b/.test(text));
  if (!isWeEfFamily) return null;

  const familyMatch = /\b(FLC\d{3}|FRC\d{3}|FPL\d{3}|FTB\d{3})\b/i.exec(text);
  const segments: OrderingGuideSegment[] = [];
  let position = 0;

  const finishValues = dedupeValues([
    ...collectRegexValues(text, /\bRAL(\d{4})\b/gi, (match) => `RAL${match[1]!.toUpperCase()}`),
    ...collectRegexValues(text, /\bXXX-XXXX-(\d{4})\b/gi, (match) => match[1]!),
  ]);

  const optionsSection = sliceSection(text, /\bOptions\b/i, /\bConfigurations\b/i);
  const configSection = sliceSection(text, /\bConfigurations\b/i, /\bWE-EF LIGHTING\b/i);
  const optionRows = deriveWeEfOptionRowsFromConfigSection(configSection);

  const partIds = dedupeValues(
    collectRegexValues(configSection, /\b(\d{3}-\d{4}(?:_us)?)\b/gi, (match) => match[1]!)
  );

  const distributions = dedupeValues([
    ...optionRows
      .map((row) => row["Light Distribution"])
      .filter((value): value is string => Boolean(value)),
    ...collectRegexValues(optionsSection, /\[([A-Z0-9]+)\]/gi, (match) =>
      match[1]!.toUpperCase()
    ),
  ]);
  const ratedLumens = dedupeValues(optionRows.map((row) => row.Lumens));

  if (distributions.length > 0) {
    segments.push({
      name: "Light Distribution",
      position: position++,
      allowedValues: distributions,
      required: true,
      evidence: "WE-EF configurations table",
    });
  }
  if (partIds.length > 0) {
    segments.push({
      name: "Catalog Number",
      position: position++,
      allowedValues: partIds,
      required: true,
      evidence: "WE-EF configurations table",
    });
  }
  if (ratedLumens.length > 0) {
    segments.push({
      name: "Lumens",
      position: position++,
      allowedValues: ratedLumens,
      required: true,
      evidence: "WE-EF configurations table",
    });
  }
  if (finishValues.length > 0) {
    segments.push({
      name: "Finish",
      position: position++,
      allowedValues: finishValues,
      required: true,
      evidence: "WE-EF finish / color options",
    });
  }

  if (segments.length < 2) return null;

  return {
    productFamily: familyMatch?.[1]?.toUpperCase(),
    baseModel: familyMatch?.[1]?.toUpperCase(),
    structureDescription: segments.map((segment) => segment.name).join(" - "),
    segments,
    optionRows,
  };
}

function deriveWeEfOptionRowsFromConfigSection(configSection: string): OrderingGuideOptionRow[] {
  if (!configSection.trim()) return [];

  const rows: OrderingGuideOptionRow[] = [];
  let currentDistribution: string | null = null;
  for (const rawLine of configSection.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const distribution = line.match(/^\[GP\]\s+.+$/i)?.[0];
    if (distribution) {
      currentDistribution = distribution.replace(/\s+/g, " ").trim();
      continue;
    }

    const row = line.match(
      /\b(?<part>\d{3}-\d{4}(?:_us)?)\b\s+(?<source>LED-[^\s]+)(?:\s+(?<ratedLumens>\d+(?:[.,]\d+)?\s*lm))?(?:\s+(?<ratedInput>\d+(?:[.,]\d+)?\s*W))?(?:\s+(?<cri>\d{2,3}))?/i
    );
    const part = row?.groups?.part;
    const source = row?.groups?.source;
    const ratedLumens = row?.groups?.ratedLumens?.replace(/\s+/g, " ");
    const ratedInput = row?.groups?.ratedInput?.replace(/\s+/g, " ");
    const cri = row?.groups?.cri;
    if (!part || !source) continue;

    const colorTemp = source.match(/\b(\d{4}K)\b/i)?.[1]?.toUpperCase();
    const wattage = source.match(/\b(\d+W)\b/i)?.[1]?.toUpperCase();
    rows.push({
      "Catalog Number": part,
      "Light Source": source,
      ...(currentDistribution ? { "Light Distribution": distributionCode(currentDistribution) } : {}),
      ...(ratedLumens ? { "Rated Lumens": ratedLumens } : {}),
      ...(ratedLumens ? { Lumens: ratedLumens } : {}),
      ...(ratedInput ? { "Rated Input": ratedInput } : {}),
      ...(cri ? { CRI: cri } : {}),
      ...(colorTemp ? { "Color Temperature": colorTemp } : {}),
      ...(wattage ? { Wattage: wattage } : {}),
    });
  }

  return rows;
}

function distributionCode(value: string): string {
  return value.match(/^\[([A-Z0-9]+)\]/i)?.[1]?.toUpperCase() ?? value.trim();
}

function extractAllowedValuesForColumn(
  section: string,
  column: string,
  allColumns: readonly string[]
): string[] {
  const tableValues = extractColumnValuesFromOrderingTable(section, column, allColumns);
  if (tableValues.length > 0) return tableValues.slice(0, 24);

  const tokens = tokenizeGuideTokens(section);
  const matched = dedupeValues(tokens.filter((token) => tokenMatchesGuideColumn(token, column)));
  return matched.slice(0, 24);
}

function extractColumnValuesFromOrderingTable(
  section: string,
  column: string,
  allColumns: readonly string[]
): string[] {
  const lines = section
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (let headerIdx = 0; headerIdx < lines.length; headerIdx++) {
    const line = lines[headerIdx]!;
    const headerPositions = allColumns
      .map((col) => ({ col, index: line.toLowerCase().indexOf(col.toLowerCase()) }))
      .filter((entry) => entry.index >= 0)
      .sort((a, b) => a.index - b.index);

    if (headerPositions.length < 3) continue;

    const columnIndex = headerPositions.findIndex((entry) => entry.col === column);
    if (columnIndex < 0) continue;

    const values: string[] = [];
    for (let rowIdx = headerIdx + 1; rowIdx < Math.min(lines.length, headerIdx + 40); rowIdx++) {
      const row = lines[rowIdx]!;
      if (/^(?:--- Page|WE-EF|Subject to technical|Generated on)/i.test(row)) break;

      const cells =
        row.includes("\t") && row.split("\t").length >= headerPositions.length
          ? row.split("\t").map((cell) => cell.trim())
          : row.split(/\s{2,}/).map((cell) => cell.trim());

      const cellValue = cells[columnIndex]?.trim();
      if (cellValue && isValidGuideToken(cellValue, column)) {
        values.push(cellValue);
        continue;
      }

      for (const token of row.split(/\s+/)) {
        if (isValidGuideToken(token, column)) values.push(token);
      }
    }

    if (values.length > 0) return dedupeValues(values);
  }

  return [];
}

function tokenizeGuideTokens(section: string): string[] {
  const tokens: string[] = [];
  for (const raw of section.split(/[\s,;/|]+/)) {
    const token = raw.trim();
    if (!token || JUNK_TOKEN_RE.test(token)) continue;
    if (/^\d{1,2}\/\d{4}$/.test(token)) continue;
    if (/^\d{2}:\d{2}/.test(token)) continue;
    if (token.length > 32) continue;
    tokens.push(token);
  }
  return tokens;
}

function isValidGuideToken(token: string, column: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || JUNK_TOKEN_RE.test(trimmed)) return false;
  return tokenMatchesGuideColumn(trimmed, column);
}

function sliceSection(text: string, startPattern: RegExp, endPattern: RegExp): string {
  const start = text.search(startPattern);
  if (start < 0) return "";
  const tail = text.slice(start);
  const end = tail.slice(1).search(endPattern);
  return end < 0 ? tail.slice(0, 4000) : tail.slice(0, end + 1);
}

function collectRegexValues(
  text: string,
  pattern: RegExp,
  mapMatch: (match: RegExpExecArray) => string | null | undefined
): string[] {
  const out: string[] = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = mapMatch(match)?.trim();
    if (value) out.push(value);
  }
  return out;
}

function dedupeValues(values: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
