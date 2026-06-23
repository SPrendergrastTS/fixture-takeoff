import {
  canonicalFieldFromHeader,
  type FixtureScheduleCanonicalField,
} from "@/schemas/fixtureScheduleColumns";
import {
  applyBprLampMetricsToCardFields,
  isLabelOnlyScheduleValue,
  stripScheduleValuePrefix,
} from "@/lib/services/fixture-intake/bpr-lamp-metrics";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

const LUMINAIRE_TAG = /^L\d{1,2}[A-Z]{0,2}$/i;

export type LuminaireTagParts = { num: number; suffix: string };

/** Parse TYPE tags like L1, L4A, L16 for schedule ordering. */
export function parseLuminaireTagParts(tag: string): LuminaireTagParts | null {
  const m = /^L(\d{1,2})([A-Z]{0,2})$/i.exec(tag.trim());
  if (!m) return null;
  return { num: Number.parseInt(m[1]!, 10), suffix: (m[2] ?? "").toUpperCase() };
}

/** Compare luminaire TYPE tags in standard schedule order (L3 < L4A < L4B < L5). */
export function compareLuminaireScheduleTags(a: string, b: string): number {
  const pa = parseLuminaireTagParts(a);
  const pb = parseLuminaireTagParts(b);
  if (pa && pb) {
    if (pa.num !== pb.num) return pa.num - pb.num;
    return pa.suffix.localeCompare(pb.suffix);
  }
  return a.localeCompare(b);
}
const CONTROL_SCHEDULE = /time\s+based\s+lighting\s+control/i;
const FIXTURE_TABLE_HEADER = /\b(type|mark)\b/i;
/** BPR-style card schedules: "Ref. L1 L2 L3" row defines column order (no TYPE header). */
const REF_TAG_ROW = /^ref\.?\b/i;

export type ParsedScheduleTableRow = {
  tag: string;
  cells: string[];
  /** Populated for horizontal fixture-card layouts (column parse). */
  fields?: ParsedScheduleFields;
};

type ParsedScheduleFields =
  Partial<Record<FixtureScheduleCanonicalField, string>> &
  Record<string, string | undefined>;

/** Split a TSV line into cells (tabs, else runs of 2+ spaces). */
function splitRow(line: string): string[] {
  if (line.includes("\t")) {
    return line.split("\t").map((c) => c.trim()).filter(Boolean);
  }
  return line
    .trim()
    .split(/\s{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** TYPE / mark at the start of a cell or line — not interior codes like "CSS L48". */
function tagFromCell(cell: string | undefined): string | null {
  if (!cell) return null;
  const s = cell.trim();
  if (LUMINAIRE_TAG.test(s)) return s.toUpperCase();
  const m = s.match(/^(L\d{1,2}[A-Z]{0,2})\b/i);
  return m ? m[0].toUpperCase() : null;
}

function luminaireTagsInText(text: string): string[] {
  const trimmed = text.trim();
  const tags: string[] = [];
  const seen = new Set<string>();

  if (REF_TAG_ROW.test(trimmed)) {
    const re = /\b(L\d{1,2}[A-Z]{0,2})\b/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(trimmed)) !== null) {
      const tag = m[1]!.toUpperCase();
      if (!seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
    }
    return tags;
  }

  const lead = tagFromCell(trimmed.split(/\s+/)[0]);
  if (lead) {
    tags.push(lead);
    seen.add(lead);
  }
  return tags;
}

function tagsInCells(cells: string[]): Array<{ colIdx: number; tag: string }> {
  const out: Array<{ colIdx: number; tag: string }> = [];
  cells.forEach((cell, colIdx) => {
    const tag = tagFromCell(cell);
    if (tag) out.push({ colIdx, tag });
  });
  return out;
}

/** Placeholder luminaire codes on BPR cards (still occupy a column slot). */
const BPR_PLACEHOLDER_LUMINAIRE_CODE =
  /^(?:N\/A|NA|TBD|TB[DS]|XXX|—|-|\?{2,}|NONE|UNKNOWN)$/i;

function normalizeMergedCardModel(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function isMergedCardModelToken(model: string): boolean {
  const t = normalizeMergedCardModel(model);
  if (!t) return false;
  if (BPR_PLACEHOLDER_LUMINAIRE_CODE.test(t)) return true;
  return /^[\dA-Za-z]/.test(t);
}

function trimMergedCardModelTail(raw: string): string {
  return raw
    .replace(/\s+A(?:c{1,2})essories\b[\s:].*$/is, "")
    .replace(/\s+\*Finish\b.*$/is, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** BPR card PDFs merge all column values into one text cell — split Range + Luminaire code pairs. */
export function parseMergedCardRangeSegments(
  text: string
): Array<{ productName: string; model: string }> {
  const segments: Array<{ productName: string; model: string }> = [];
  const parts = text.split(/(?=Range:\s)/i).filter((p) => /Range:\s/i.test(p));
  for (const part of parts) {
    const chunk = part.trim();
    const rangeMatch = /^Range:\s*(.+?)\s+Luminaire code:\s*([\s\S]+)$/i.exec(chunk);
    if (!rangeMatch) continue;
    const productName = rangeMatch[1]!.replace(/\s+/g, " ").trim();
    const model = normalizeMergedCardModel(trimMergedCardModelTail(rangeMatch[2]!));
    if (productName && isMergedCardModelToken(model)) {
      segments.push({ productName, model });
    }
  }
  return segments;
}

function parseMergedCardManufacturerSegments(text: string): string[] {
  return text
    .split(/(?=Company:\s)/i)
    .filter((p) => /Company:\s/i.test(p))
    .map((p) => {
      const m = /^Company:\s*(.+?)(?=\s+Contact:|\s+Company:|$)/is.exec(p.trim());
      return m ? m[1]!.replace(/\s+/g, " ").trim() : "";
    })
    .filter(Boolean);
}

function applyMergedCardRangeRow(
  dataByTag: Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>,
  tagOrder: string[],
  line: string
): boolean {
  const cells = splitRow(line);
  if (
    cells.length >= tagOrder.length &&
    cells.some((cell) => /Range:\s/i.test(cell) && /Luminaire code:\s/i.test(cell))
  ) {
    const segments = cells.flatMap((cell) => parseMergedCardRangeSegments(cell));
    if (segments.length === 0) return false;
    for (let i = 0; i < tagOrder.length && i < segments.length; i++) {
      const { productName, model } = segments[i]!;
      const row = dataByTag.get(tagOrder[i]!)!;
      row.productName = productName;
      row.model = model;
    }
    return true;
  }

  if (!/Range:\s/i.test(line) || !/Luminaire code:\s/i.test(line)) return false;
  const segments = parseMergedCardRangeSegments(line);
  if (segments.length === 0) return false;
  for (let i = 0; i < tagOrder.length && i < segments.length; i++) {
    const { productName, model } = segments[i]!;
    const row = dataByTag.get(tagOrder[i]!)!;
    row.productName = productName;
    row.model = model;
  }
  return true;
}

function parseSingleCompanyCell(cell: string): string | null {
  const m = /^Company:\s*(.+?)(?:\s+Contact:|\s+Company:|$)/is.exec(cell.trim());
  return m ? m[1]!.replace(/\s+/g, " ").trim() : null;
}

function companySegmentsFromLine(line: string): string[] {
  const cells = splitRow(line);
  const perCell = cells
    .map((cell) => parseSingleCompanyCell(cell))
    .filter((name): name is string => Boolean(name));
  if (perCell.length >= 2) return perCell;

  const normalized = cells.join(" ");
  return parseMergedCardManufacturerSegments(normalized);
}

function applyMergedCardCompanyRow(
  dataByTag: Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>,
  tagOrder: string[],
  line: string
): boolean {
  if (!/Company:\s/i.test(line)) return false;
  const segments = companySegmentsFromLine(line);
  if (segments.length === 0) return false;
  for (let i = 0; i < tagOrder.length && i < segments.length; i++) {
    dataByTag.get(tagOrder[i]!)!.manufacturer = segments[i]!;
  }
  return true;
}

/** Tags on a fixture-card row (tab-separated cells or "Ref. L1 L2 L3" in one PDF text cell). */
function tagsInTagRow(line: string): Array<{ colIdx: number; tag: string }> {
  const fromCells = tagsInCells(splitRow(line));
  if (fromCells.length >= 2) return fromCells;

  const tags = luminaireTagsInText(line);
  if (tags.length >= 2) {
    return tags.map((tag, colIdx) => ({ colIdx, tag }));
  }

  return fromCells;
}

function findTableHeader(
  lines: string[]
): { headerIdx: number; typeCol: number; colToField: Map<number, FixtureScheduleCanonicalField> } {
  let headerIdx = -1;
  let typeCol = 0;
  const colToField = new Map<number, FixtureScheduleCanonicalField>();

  for (let i = 0; i < lines.length; i++) {
    const cells = splitRow(lines[i]!);
    const lower = cells.map((c) => c.toLowerCase());
    let typeIdx = lower.findIndex(
      (h) => h === "type" || h === "mark" || h === "fixture" || h === "tag"
    );
    if (typeIdx < 0 && cells[0]) {
      const head = cells[0].toLowerCase();
      if (/^(type|mark|fixture|tag)\b/.test(head)) typeIdx = 0;
    }
    if (typeIdx >= 0) {
      const headerLead = (cells[typeIdx] ?? "").trim().split(/\s+/)[0] ?? "";
      if (!FIXTURE_TABLE_HEADER.test(headerLead)) continue;
      headerIdx = i;
      typeCol = typeIdx;
      cells.forEach((cell, idx) => {
        const field = canonicalFieldFromHeader(cell);
        if (field) colToField.set(idx, field);
      });
      if (cells.length === 1) {
        const tokens = cells[0]!.trim().split(/\s+/);
        tokens.forEach((token, idx) => {
          const field = canonicalFieldFromHeader(token);
          if (field) colToField.set(idx, field);
        });
      }
      break;
    }
  }

  return { headerIdx, typeCol, colToField };
}

function findFixtureColumnTagRow(
  lines: string[]
): { tagRowIdx: number; tagColumns: Array<{ colIdx: number; tag: string }> } | null {
  let best: {
    tagRowIdx: number;
    tagColumns: Array<{ colIdx: number; tag: string }>;
    score: number;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    if (CONTROL_SCHEDULE.test(lines[i]!)) break;
    const line = lines[i]!;
    const tags = tagsInTagRow(line);
    const uniqueTagCount = new Set(tags.map((t) => t.tag)).size;
    if (uniqueTagCount < 2) continue;

    const cells = splitRow(line);
    let score = tags.length;
    if (REF_TAG_ROW.test(line.trim()) || REF_TAG_ROW.test(cells[0] ?? "")) {
      score += 100;
    }

    if (!best || score > best.score) {
      best = { tagRowIdx: i, tagColumns: tags, score };
    }
  }

  if (!best) return null;
  return { tagRowIdx: best.tagRowIdx, tagColumns: best.tagColumns };
}

function collectCardLayoutOrphanTags(
  lines: string[],
  tagRowIdx: number,
  refTags: Set<string>
): string[] {
  const orphans: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    if (i === tagRowIdx) continue;
    if (CONTROL_SCHEDULE.test(lines[i]!)) break;

    const lineTags = tagsInTagRow(lines[i]!);
    if (lineTags.length !== 1) continue;

    const tag = lineTags[0]!.tag;
    if (refTags.has(tag) || seen.has(tag)) continue;
    seen.add(tag);
    orphans.push(tag);
  }
  return orphans.sort(compareLuminaireScheduleTags);
}

/**
 * BPR card sheets merge Range/Company rows for ref columns plus orphan TYPE tags (L4A, L4B, L10).
 * Leading orphans (L4B before Ref. L5…) take the first merged segments; trailing orphans follow ref tags.
 */
export function buildCardLayoutTagOrder(
  refTags: string[],
  orphanTags: string[]
): string[] {
  const orphans = [...orphanTags].sort(compareLuminaireScheduleTags);
  if (orphans.length === 0) return refTags;

  const firstRef = parseLuminaireTagParts(refTags[0] ?? "");
  const firstOrphan = parseLuminaireTagParts(orphans[0] ?? "");
  if (
    firstRef &&
    firstOrphan &&
    (firstOrphan.num < firstRef.num ||
      (firstOrphan.num === firstRef.num && Boolean(firstOrphan.suffix) && !firstRef.suffix))
  ) {
    return [...orphans, ...refTags];
  }
  return [...refTags, ...orphans];
}

function collectOrphanSingleTagRows(
  lines: string[],
  tagRowIdx: number,
  knownTags: Set<string>
): ParsedScheduleTableRow[] {
  const out: ParsedScheduleTableRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (i === tagRowIdx) continue;
    if (CONTROL_SCHEDULE.test(lines[i]!)) break;

    const line = lines[i]!;
    const lineTags = tagsInTagRow(line);
    if (lineTags.length !== 1) continue;

    const tag = lineTags[0]!.tag;
    if (knownTags.has(tag)) continue;
    knownTags.add(tag);
    out.push({ tag, cells: splitRow(line) });
  }

  return out;
}

const SINGLE_CARD_STOP_LINE =
  /^(?:IMPORTANT NOTES|Schedule:|Revision:|Status:|\d+\s+of\s+\d+\b)/i;

const SINGLE_CARD_LABEL =
  /^(?:Diameter|Height|Depth|Width|Length|Finish|Company|Range|Contact|Tel\.?|email|IP rating|Weight|Luminaire code|Lumin(?:aire|iare) lumens output|Power consumption|Power consumptions|Colour|Color|temperature|Colour rendering \(CRI\)|Color rendering \(CRI\)|Efficacy|Lam[pt] type)\s*:?\s*$/i;

function normalizeSingleCardValue(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().replace(/^:\s*/, "").trim();
}

function isSingleCardLabelCell(cell: string | undefined): boolean {
  const value = normalizeSingleCardValue(cell);
  if (!value) return true;
  if (SINGLE_CARD_LABEL.test(value)) return true;
  return Boolean(canonicalFieldFromHeader(value));
}

function firstValueAfterSingleCardLabel(
  rows: string[][],
  label: RegExp,
  options: { lookAheadRows?: number; allowNumber?: boolean } = {}
): string | null {
  const lookAheadRows = options.lookAheadRows ?? 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex]!;
    for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
      const cell = cells[cellIndex]!;
      const inline = cell.match(label);
      if (!inline) continue;

      const inlineValue = normalizeSingleCardValue(inline[1]);
      if (inlineValue && !isSingleCardLabelCell(inlineValue)) return inlineValue;

      for (let next = cellIndex + 1; next < cells.length; next += 1) {
        const value = normalizeSingleCardValue(cells[next]);
        if (!value || isSingleCardLabelCell(value)) continue;
        if (!options.allowNumber && /^\d+$/.test(value)) continue;
        return value;
      }

      for (
        let nextRowIndex = rowIndex + 1;
        nextRowIndex <= Math.min(rows.length - 1, rowIndex + lookAheadRows);
        nextRowIndex += 1
      ) {
        for (const nextCell of rows[nextRowIndex]!) {
          const value = normalizeSingleCardValue(nextCell);
          if (!value || isSingleCardLabelCell(value)) continue;
          if (!options.allowNumber && /^\d+$/.test(value)) continue;
          return value;
        }
      }
    }
  }
  return null;
}

function plausibleSingleCardRangeValue(cell: string | undefined): string | null {
  const value = normalizeSingleCardValue(cell);
  if (!value || isSingleCardLabelCell(value)) return null;
  if (value.length > 48) return null;
  if (/^(?:LED|lm|IP\d{2}|\d+(?:\.\d+)?\s*(?:W|kg|mm|K)|\d+)$/i.test(value)) return null;
  if (/\b(?:powder|coating|black|white|brown|rust|finish)\b/i.test(value)) return null;
  if (/\b(?:designed|product|screen|aluminium|aluminum|support|base|contractor)\b/i.test(value)) {
    return null;
  }
  return value;
}

function rangeValueFromSingleCardRows(rows: string[][]): string | null {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex]!;
    const rangeIndex = cells.findIndex((cell) => /^Range\s*:?\s*$/i.test(cell.trim()));
    if (rangeIndex < 0) continue;

    const sameRow = cells
      .slice(rangeIndex + 1)
      .map(plausibleSingleCardRangeValue)
      .filter((value): value is string => Boolean(value));
    if (sameRow.length > 0) return sameRow[0]!;

    const nearby = rows
      .slice(rowIndex + 1, rowIndex + 4)
      .flatMap((row) => row.map(plausibleSingleCardRangeValue))
      .filter((value): value is string => Boolean(value));
    if (nearby.length > 0) return nearby[0]!;
  }
  return null;
}

function isSingleCardModelValue(cell: string | undefined): boolean {
  const value = normalizeSingleCardValue(cell);
  if (!value || isSingleCardLabelCell(value)) return false;
  if (/^(?:lm|LED|IP\d{2}|\d+(?:\.\d+)?\s*(?:W|kg|mm|K)|\d+)$/i.test(value)) return false;
  if (/^\+?\d[\d\s().-]{6,}$/.test(value)) return false;
  return value.length <= 48 && /\d/.test(value) && /^[A-Z0-9][A-Z0-9.\-_/ ]*$/i.test(value);
}

function modelValueFromSingleCardRows(rows: string[][]): string | null {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex]!;
    const codeIndex = cells.findIndex((cell) => /^Luminaire code\s*:?\s*$/i.test(cell.trim()));
    if (codeIndex < 0) continue;

    for (let next = codeIndex + 1; next < cells.length; next += 1) {
      if (isSingleCardModelValue(cells[next])) return normalizeSingleCardValue(cells[next]);
    }

    for (
      let nextRowIndex = rowIndex + 1;
      nextRowIndex <= Math.min(rows.length - 1, rowIndex + 4);
      nextRowIndex += 1
    ) {
      for (const cell of rows[nextRowIndex]!) {
        if (isSingleCardModelValue(cell)) return normalizeSingleCardValue(cell);
      }
    }
  }
  return null;
}

function colorTemperatureFromSingleCardRows(rows: string[][]): string | null {
  const direct = firstValueAfterSingleCardLabel(rows, /^Colou?r temperature\s*:?\s*(.*)$/i);
  if (direct) return direct;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex]!;
    const temperatureIndex = cells.findIndex((cell) => /^temperature\s*:?\s*$/i.test(cell.trim()));
    if (temperatureIndex < 0) continue;
    const hasColourLabelNearby =
      cells.some((cell) => /^Colou?r\s*:?\s*$/i.test(cell.trim())) ||
      (rows[rowIndex - 1] ?? []).some((cell) => /^Colou?r\s*:?\s*$/i.test(cell.trim()));
    if (!hasColourLabelNearby) continue;
    for (let next = temperatureIndex + 1; next < cells.length; next += 1) {
      const value = normalizeSingleCardValue(cells[next]);
      if (/^\d{4}K$/i.test(value)) return value;
    }
  }
  return null;
}

function lumensFromSingleCardRows(rows: string[][]): string | null {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex]!;
    const lumensIndex = cells.findIndex((cell) =>
      /^Lumin(?:aire|iare) lumens output\s*:?\s*$/i.test(cell.trim())
    );
    if (lumensIndex < 0) continue;
    const raw = normalizeSingleCardValue(cells[lumensIndex + 1]);
    if (!raw) continue;
    if (/\blm\b/i.test(raw)) return raw;
    const nearbyUnit = rows
      .slice(rowIndex, Math.min(rows.length, rowIndex + 3))
      .flat()
      .some((cell) => /^lm$/i.test(cell.trim()));
    return nearbyUnit && /^\d+(?:\.\d+)?$/.test(raw) ? `${raw}lm` : raw;
  }
  return null;
}

function finishFromSingleCardRows(rows: string[][]): string | null {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex]!;
    const finishIndex = cells.findIndex((cell) => /^Finish\s*:?\s*$/i.test(cell.trim()));
    if (finishIndex < 0) continue;

    const parts: string[] = [];
    const first = normalizeSingleCardValue(cells[finishIndex + 1]);
    if (first && !isSingleCardLabelCell(first)) parts.push(first);

    for (
      let nextRowIndex = rowIndex + 1;
      nextRowIndex <= Math.min(rows.length - 1, rowIndex + 2);
      nextRowIndex += 1
    ) {
      for (const cell of rows[nextRowIndex]!) {
        const value = normalizeSingleCardValue(cell);
        if (!value || isSingleCardLabelCell(value)) continue;
        if (/^(?:black|white|grey|gray|silver|rust|brown|bronze|powder|coating|painted|anodised|anodized|\w+\s+powder|\w+\s+coating)$/i.test(value)) {
          parts.push(value);
        }
      }
    }

    return parts.length > 0 ? [...new Set(parts)].join(" ") : null;
  }
  return null;
}

function singleCardDescriptionFromRows(rows: string[][], tag: string): string | null {
  const pieces: string[] = [];
  let inBody = false;
  for (const cells of rows) {
    if (
      cells.some((cell) =>
        /^(?:Diameter|Height|Width|Length|Company|Range|Luminaire code|IP rating|Weight)\s*:?$/i.test(
          cell.trim()
        )
      )
    ) {
      inBody = true;
    }
    if (!inBody) continue;

    for (const cell of cells) {
      const value = normalizeSingleCardValue(cell);
      if (!value || value === tag || isSingleCardLabelCell(value)) continue;
      if (value.length < 18) continue;
      if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(value)) continue;
      if (/^(?:Schedule|Revision|Status|Date):/i.test(value)) continue;
      if (/\b(?:Company|Contact|email|Luminaire code|Power consumption|Colour rendering|Efficacy)\b/i.test(value)) {
        continue;
      }
      if (/^\+?\d[\d\s().-]{6,}$/.test(value)) continue;
      pieces.push(value);
    }
  }
  return pieces.length > 0 ? pieces.join(" ").replace(/\s+/g, " ").trim() : null;
}

function parseScheduleRowsFromSingleFixtureCardTsv(lines: string[]): ParsedScheduleTableRow[] | null {
  const stopIndex = lines.findIndex((line) => SINGLE_CARD_STOP_LINE.test(line.trim()));
  const cardLines = lines.slice(0, stopIndex >= 0 ? stopIndex : lines.length);
  const tagHits = cardLines.flatMap((line, rowIndex) =>
    tagsInTagRow(line).map((hit) => ({ ...hit, rowIndex }))
  );
  const uniqueTags = [...new Set(tagHits.map((hit) => hit.tag))];
  if (uniqueTags.length !== 1) return null;

  const cardText = cardLines.join("\n");
  if (!/Company\s*:/i.test(cardText) || !/Range\s*:/i.test(cardText) || !/Luminaire code\s*:/i.test(cardText)) {
    return null;
  }

  const rows = cardLines.map(splitRow).filter((row) => row.length > 0);
  const tag = uniqueTags[0]!;
  const fields: ParsedScheduleFields = {};
  const set = (field: string, value: string | null | undefined) => {
    const normalized = normalizeSingleCardValue(value);
    if (!normalized || isLabelOnlyScheduleValue(normalized)) return;
    fields[field] = normalized;
  };

  set("manufacturer", firstValueAfterSingleCardLabel(rows, /^Company\s*:?\s*(.*)$/i));
  set("productName", rangeValueFromSingleCardRows(rows));
  set("model", modelValueFromSingleCardRows(rows));
  set("lampType", firstValueAfterSingleCardLabel(rows, /^Lam[pt] type\s*:?\s*(.*)$/i));
  set("lumens", lumensFromSingleCardRows(rows));
  set("wattage", firstValueAfterSingleCardLabel(rows, /^Power consum(?:p?tion|ptions)\s*:?\s*(.*)$/i));
  set("colorTemp", colorTemperatureFromSingleCardRows(rows));
  set("remarks", firstValueAfterSingleCardLabel(rows, /^Colou?r rendering \(CRI\)\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("scheduleDescription", singleCardDescriptionFromRows(rows, tag));

  set("Diameter", firstValueAfterSingleCardLabel(rows, /^Diameter\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("Height", firstValueAfterSingleCardLabel(rows, /^Height\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("Width", firstValueAfterSingleCardLabel(rows, /^Width\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("Length", firstValueAfterSingleCardLabel(rows, /^Length\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("Finish", finishFromSingleCardRows(rows));
  set("IP rating", firstValueAfterSingleCardLabel(rows, /^IP rating\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("Weight", firstValueAfterSingleCardLabel(rows, /^Weight\s*:?\s*(.*)$/i, { allowNumber: true }));
  set("Efficacy", firstValueAfterSingleCardLabel(rows, /^Efficacy\s*:?\s*(.*)$/i, { allowNumber: true }));

  const values = Object.values(fields).filter(Boolean) as string[];
  if (values.length === 0) return null;
  return [{ tag, cells: [tag, ...values], fields }];
}

/**
 * BPR-style sheets place variant rows (L4a, L4b) on their own line after the Ref. row.
 * Insert each orphan before the first column tag with a higher luminaire number so L4B
 * precedes L5 on page 2 and follows L4A when pages are concatenated.
 */
function mergeColumnRowsAndOrphans(
  columnRows: ParsedScheduleTableRow[],
  orphans: ParsedScheduleTableRow[]
): ParsedScheduleTableRow[] {
  const result = [...columnRows];
  for (const orphan of orphans) {
    const o = parseLuminaireTagParts(orphan.tag);
    if (!o) {
      result.push(orphan);
      continue;
    }
    let insertAt = result.length;
    for (let i = 0; i < result.length; i++) {
      const p = parseLuminaireTagParts(result[i]!.tag);
      if (!p) continue;
      if (p.num > o.num) {
        insertAt = i;
        break;
      }
      if (p.num === o.num && p.suffix.localeCompare(o.suffix) > 0) {
        insertAt = i;
        break;
      }
    }
    result.splice(insertAt, 0, orphan);
  }
  return result;
}

/**
 * Horizontal fixture cards: one TSV row lists many TYPE tags (L1, L2, L3…), with specs in
 * rows below per column. The vertical parser only kept the first tag per line → wrong mfr/model.
 */
function parseScheduleRowsFromFixtureColumnsTsv(lines: string[]): ParsedScheduleTableRow[] | null {
  const tagRow = findFixtureColumnTagRow(lines);
  if (!tagRow || tagRow.tagColumns.length < 2) return null;

  const { tagRowIdx, tagColumns } = tagRow;

  const refCells = splitRow(lines[tagRowIdx] ?? "");
  const minTagCol = Math.min(...tagColumns.map((t) => t.colIdx));
  const refHasLeadingColumn =
    refCells.length > tagColumns.length &&
    (REF_TAG_ROW.test(refCells[0] ?? "") || /^ref\.?$/i.test(refCells[0]?.trim() ?? ""));

  const valueColumns = tagColumns.map((t) => ({
    tag: t.tag,
    colIdx: t.colIdx,
    valueColIdx: t.colIdx - minTagCol,
  }));

  function valueColIndexForRow(cells: string[], tagColIdx: number): number {
    if (!refHasLeadingColumn) return tagColIdx - minTagCol;
    const labelField = canonicalFieldFromHeader(cells[0] ?? "");
    const rowHasLabelColumn = Boolean(labelField && labelField !== "tag");
    return rowHasLabelColumn ? tagColIdx : tagColIdx - 1;
  }

  const refTags = valueColumns.map((t) => t.tag);
  const refTagSet = new Set(refTags);
  const orphanTags = collectCardLayoutOrphanTags(lines, tagRowIdx, refTagSet);
  const tagOrder = buildCardLayoutTagOrder(refTags, orphanTags);
  const dataByTag = new Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>();
  for (const tag of tagOrder) dataByTag.set(tag, {});

  let pendingField: FixtureScheduleCanonicalField | null = null;

  const dataRowIndexes = [
    ...Array.from({ length: tagRowIdx }, (_, i) => i),
    ...Array.from({ length: lines.length - tagRowIdx - 1 }, (_, j) => tagRowIdx + 1 + j),
  ];

  for (const i of dataRowIndexes) {
    applyMergedCardRangeRow(dataByTag, tagOrder, lines[i]!);
    applyMergedCardCompanyRow(dataByTag, tagOrder, lines[i]!);
  }

  for (const i of dataRowIndexes) {
    const line = lines[i]!;
    if (CONTROL_SCHEDULE.test(line)) break;

    if (/Range:\s/i.test(line) && /Luminaire code:\s/i.test(line)) continue;
    if (/Company:\s/i.test(line) && line.split(/Company:\s/i).length > 2) continue;

    const cells = splitRow(line);
    if (cells.length === 0) continue;

    const labelField = canonicalFieldFromHeader(cells[0] ?? "");
    if (labelField === "tag") {
      pendingField = null;
      continue;
    }

    if (cells.length === 1 && labelField) {
      if (labelField === "productName" && /&$|\bcode no\.?$/i.test(cells[0]!)) {
        pendingField = null;
        continue;
      }
      pendingField = labelField;
      continue;
    }

    if (labelField) {
      pendingField = null;
      for (const { colIdx, tag } of valueColumns) {
        const valueColIdx = valueColIndexForRow(cells, colIdx);
        const val = cells[valueColIdx]?.trim();
        if (!val || tagFromCell(val)) continue;
        if (
          (labelField === "productName" || labelField === "model" || labelField === "manufacturer") &&
          dataByTag.get(tag)![labelField]
        ) {
          continue;
        }
        dataByTag.get(tag)![labelField] = val;
      }
      continue;
    }

    if (pendingField) {
      const field = pendingField;
      pendingField = null;
      for (const { colIdx, tag } of valueColumns) {
        const valueColIdx = valueColIndexForRow(cells, colIdx);
        const val = cells[valueColIdx]?.trim();
        if (!val || tagFromCell(val)) continue;
        if (
          (field === "productName" || field === "model" || field === "manufacturer") &&
          dataByTag.get(tag)![field]
        ) {
          continue;
        }
        dataByTag.get(tag)![field] = val;
      }
      continue;
    }
    for (const { colIdx, tag } of valueColumns) {
      const valueColIdx = valueColIndexForRow(cells, colIdx);
      const val = cells[valueColIdx]?.trim();
      if (!val || tagFromCell(val)) continue;
      const row = dataByTag.get(tag)!;
      if (!row.scheduleDescription) {
        row.scheduleDescription = val;
      } else if (!row.remarks) {
        row.remarks = val;
      }
    }
  }

  finalizeBprCardFields(dataByTag, tagColumns, lines, valueColIndexForRow);

  return tagOrder.map((tag) => {
    const fields = dataByTag.get(tag) ?? {};
    const vals = Object.values(fields).filter(Boolean) as string[];
    return { tag, cells: [tag, ...vals], fields };
  });
}

function finalizeBprCardFields(
  dataByTag: Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>,
  tagColumns: Array<{ colIdx: number; tag: string }>,
  lines: string[],
  valueColIndexForRow: (cells: string[], tagColIdx: number) => number
) {
  applyBprLampMetricsToCardFields({
    dataByTag,
    tagColumns,
    lines,
    valueColIndexForRow,
  });

  for (const fields of dataByTag.values()) {
    for (const [key, rawValue] of Object.entries(fields) as Array<
      [FixtureScheduleCanonicalField, string | undefined]
    >) {
      if (!rawValue) continue;
      const normalized = stripScheduleValuePrefix(rawValue);
      if (!normalized || isLabelOnlyScheduleValue(normalized)) {
        delete fields[key];
        continue;
      }
      fields[key] = normalized;
    }
  }
}

/** True multi-tag fixture-card row (L1 L2 L3), not a duplicate echo at line end (… L3A). */
function isDistinctMultiTagRow(lineTags: Array<{ colIdx: number; tag: string }>): boolean {
  if (lineTags.length < 2) return false;
  const unique = new Set(lineTags.map((t) => t.tag));
  return unique.size > 1;
}

function parseScheduleRowsVerticalTableTsv(lines: string[]): ParsedScheduleTableRow[] {
  const { headerIdx, typeCol } = findTableHeader(lines);
  const rows: ParsedScheduleTableRow[] = [];
  const seen = new Set<string>();
  const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]!;
    if (CONTROL_SCHEDULE.test(line)) break;

    const cells = splitRow(line);
    if (cells.length === 0) continue;

    const lineTags = tagsInTagRow(line);
    if (isDistinctMultiTagRow(lineTags)) {
      continue;
    }

    const tag =
      (lineTags.length > 0 ? lineTags[0]!.tag : null) ??
      tagFromCell(cells[typeCol]) ??
      tagFromCell(cells[0]) ??
      tagFromCell(line.trim().split(/\s+/)[0]);

    if (!tag) continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    rows.push({ tag, cells });
  }

  return rows;
}

/**
 * Read fixture schedule rows from position-reconstructed TSV in drawing order.
 * TYPE / mark column is usually first; falls back to leading L-tag on the line.
 */
export function parseScheduleRowsFromTableTsv(tableTsv: string): ParsedScheduleTableRow[] {
  const lines = tableTsv.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const singleCardRows = parseScheduleRowsFromSingleFixtureCardTsv(lines);
  if (singleCardRows && singleCardRows.length > 0) return singleCardRows;

  const tagRow = findFixtureColumnTagRow(lines);
  if (tagRow && tagRow.tagColumns.length >= 2) {
    const columnRows = parseScheduleRowsFromFixtureColumnsTsv(lines);
    if (columnRows && columnRows.length > 0) {
      const known = new Set(columnRows.map((r) => r.tag));
      const orphans = collectOrphanSingleTagRows(lines, tagRow.tagRowIdx, known);
      if (orphans.length === 0) return columnRows;
      return mergeColumnRowsAndOrphans(columnRows, orphans);
    }
  }

  const verticalRows = parseScheduleRowsVerticalTableTsv(lines);
  return verticalRows;
}

export type ScheduleLayoutKind = "bpr_card" | "vertical_table" | "unknown";

/** TYPE tags the PDF table layout parser expects on this page/sheet. */
export function expectedTagsFromTableTsv(tableTsv: string): string[] {
  const parsed = parseScheduleRowsFromTableTsv(tableTsv);
  return parsed.map((row) => row.tag.trim().toUpperCase()).filter(Boolean);
}

/** Detect common schedule layout families from reconstructed TSV. */
export function detectScheduleLayoutFromTableTsv(tableTsv: string): ScheduleLayoutKind {
  const text = tableTsv.trim();
  if (!text) return "unknown";
  if (
    /ref\.?\s+/i.test(text) &&
    /range:\s/i.test(text) &&
    /luminaire code:/i.test(text)
  ) {
    return "bpr_card";
  }
  const lines = text.split("\n");
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (
      (/\btype\b/.test(lower) || /\bmark\b/.test(lower)) &&
      (/\bmodel\b/.test(lower) || /\bmanufacturer\b/.test(lower))
    ) {
      return "vertical_table";
    }
  }
  return "unknown";
}

/**
 * Re-order extracted lines to match PDF table TSV order across schedule sheets.
 * Fixes multi-page BPR layouts where per-page scheduleRowIndex resets (column-major sort bug).
 */
export function orderFixtureLinesBySchedulePages(
  lines: FixtureScheduleLineDraft[],
  schedulePages: ReadonlyArray<{ pageNumber: number; tableTsv?: string }>
): FixtureScheduleLineDraft[] {
  if (lines.length === 0 || schedulePages.length === 0) return lines;

  const byTag = new Map<string, FixtureScheduleLineDraft>();
  for (const line of lines) {
    const tag = line.tag.trim().toUpperCase();
    if (!tag) continue;
    const existing = byTag.get(tag);
    byTag.set(tag, existing ? { ...existing, ...line, tag } : { ...line, tag });
  }

  const ordered: FixtureScheduleLineDraft[] = [];
  const used = new Set<string>();
  let scheduleRowIndex = 0;

  for (const page of schedulePages) {
    const tableTsv = page.tableTsv?.trim() ?? "";
    if (!tableTsv) continue;
    const parsed = parseScheduleRowsFromTableTsv(tableTsv);
    for (const row of parsed) {
      const tag = row.tag.trim().toUpperCase();
      const line = byTag.get(tag);
      if (!line || used.has(tag)) continue;
      used.add(tag);
      const pages = new Set([
        ...(line.sourcePageNumbers ?? []),
        page.pageNumber,
      ]);
      ordered.push({
        ...line,
        tag,
        scheduleRowIndex: scheduleRowIndex++,
        sourcePageNumbers: [...pages].sort((a, b) => a - b),
      });
    }
  }

  for (const line of lines) {
    const tag = line.tag.trim().toUpperCase();
    if (!tag || used.has(tag)) continue;
    used.add(tag);
    ordered.push({
      ...line,
      tag,
      scheduleRowIndex: scheduleRowIndex++,
    });
  }

  return ordered.length > 0 ? ordered : lines;
}

/** After extraction, sort luminaire TYPE rows when most tags match L## pattern. */
export function applyLuminaireTypeOrderIfApplicable(
  lines: FixtureScheduleLineDraft[]
): FixtureScheduleLineDraft[] {
  if (lines.length < 3) return lines;
  const tags = lines.map((l) => l.tag.trim().toUpperCase()).filter(Boolean);
  const luminaireRatio =
    tags.filter((t) => parseLuminaireTagParts(t) !== null).length / tags.length;
  if (luminaireRatio < 0.75) return lines;

  const sorted = [...lines].sort((a, b) =>
    compareLuminaireScheduleTags(a.tag.trim().toUpperCase(), b.tag.trim().toUpperCase())
  );
  return sorted.map((line, scheduleRowIndex) => ({ ...line, scheduleRowIndex }));
}
