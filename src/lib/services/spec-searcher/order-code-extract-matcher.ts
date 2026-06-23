const LUMEN_NEAR_MATCH_MAX_DELTA = 1;
const LUMEN_NEAR_MATCH_MAX_RELATIVE_DELTA = 0.002;

export type ExtractToSpecOptionMatch = {
  value: string;
  kind: "exact" | "near_numeric" | "label";
  delta?: number;
  unit?: string;
  label?: string;
};

export function matchExtractedOrderCodeValueToSpecOption(
  segmentName: string,
  extractedValue: string | undefined,
  options: string[],
  context?: { sourceText?: string | null }
): ExtractToSpecOptionMatch | null {
  const value = normalizedOrderCodeValue(extractedValue);
  if (!value || options.length === 0) return null;

  const exact = options.find((option) => sameOption(option, value));
  if (exact) return { value: exact, kind: "exact" };

  return (
    nearestLumenSpecOptionMatch(segmentName, value, options) ??
    beamAngleSpecOptionMatch(segmentName, value, options) ??
    finishLabelSpecOptionMatch(segmentName, value, options, context?.sourceText)
  );
}

export function formatNumericDelta(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, "");
}

function normalizedOrderCodeValue(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed;
}

function sameOption(a: string, b: string | null | undefined): boolean {
  return a.trim().toUpperCase() === b?.trim().toUpperCase();
}

function nearestLumenSpecOptionMatch(
  segmentName: string,
  extractedValue: string,
  options: string[]
): ExtractToSpecOptionMatch | null {
  if (!/\blumens?\b/i.test(segmentName)) return null;
  const extracted = parseLumenQuantity(extractedValue);
  if (!extracted) return null;

  let best: { value: string; delta: number } | null = null;
  for (const option of options) {
    const optionQuantity = parseLumenQuantity(option);
    if (!optionQuantity) continue;
    const delta = Math.abs(optionQuantity.amount - extracted.amount);
    if (!best || delta < best.delta) best = { value: option, delta };
  }

  if (!best) return null;
  const relativeDelta = best.delta / Math.max(Math.abs(extracted.amount), 1);
  if (
    best.delta > LUMEN_NEAR_MATCH_MAX_DELTA ||
    relativeDelta > LUMEN_NEAR_MATCH_MAX_RELATIVE_DELTA
  ) {
    return null;
  }

  return {
    value: best.value,
    kind: best.delta === 0 ? "exact" : "near_numeric",
    delta: best.delta,
    unit: "lm",
  };
}

function parseLumenQuantity(value: string): { amount: number } | null {
  const match = value.match(/\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(?:lm|lumens?)?\b/i);
  if (!match) return null;
  const whole = match[1]?.replace(/,/g, "");
  if (!whole) return null;
  const amount = Number(`${whole}${match[2] ? `.${match[2]}` : ""}`);
  return Number.isFinite(amount) ? { amount } : null;
}

function beamAngleSpecOptionMatch(
  segmentName: string,
  extractedValue: string,
  options: string[]
): ExtractToSpecOptionMatch | null {
  if (!/\bbeam\b/i.test(segmentName)) return null;
  const extracted = parseBeamAngleToken(extractedValue);
  if (!extracted) return null;
  const match = options.find((option) => parseBeamAngleToken(option) === extracted);
  return match ? { value: match, kind: "exact" } : null;
}

function parseBeamAngleToken(value: string): string | null {
  const trimmed = value.trim();
  const match = trimmed.match(/\b(\d{1,3})([A-Z])?\s*(?:°|deg(?:rees?)?)?\b/i);
  if (!match?.[1]) return null;
  return `${Number.parseInt(match[1], 10)}${match[2]?.toUpperCase() ?? ""}`;
}

function finishLabelSpecOptionMatch(
  segmentName: string,
  extractedValue: string,
  options: string[],
  sourceText?: string | null
): ExtractToSpecOptionMatch | null {
  if (!/\b(?:finish|colou?r)\b/i.test(segmentName)) return null;
  const extractedWords = significantFinishWords(extractedValue);
  if (extractedWords.length === 0) return null;

  const matches = new Map<string, string>();
  for (const option of options) {
    const labels = finishLabelsForOption(option, sourceText);
    const matchedLabel = labels.find((label) => finishLabelMatches(extractedWords, label));
    if (matchedLabel) matches.set(option, matchedLabel);
  }

  const match = uniqueFinishLabelMatch(matches);
  if (!match) return null;
  const [value, label] = match;
  return { value, kind: "label", label };
}

function uniqueFinishLabelMatch(
  matches: Map<string, string>
): [value: string, label: string] | null {
  if (matches.size === 0) return null;
  if (matches.size === 1) return [...matches.entries()][0]!;

  const groups = new Map<string, Array<[string, string]>>();
  for (const entry of matches.entries()) {
    const [option] = entry;
    const key = finishOptionCode(option)?.replace(/^RAL/i, "") ?? option.trim().toUpperCase();
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }

  if (groups.size !== 1) return null;
  const candidates = [...groups.values()][0] ?? [];
  return (
    candidates.find(([option]) => /^RAL\s*\d{4}$/i.test(option.trim())) ??
    candidates.find(([option]) => /^RAL/i.test(option.trim())) ??
    candidates[0] ??
    null
  );
}

function finishLabelsForOption(option: string, sourceText?: string | null): string[] {
  const labels = new Set<string>();
  for (const label of collectFinishLabels(option)) labels.add(label);
  if (!sourceText?.trim()) return [...labels];

  for (const snippet of finishOptionEvidenceSnippets(option, sourceText)) {
    for (const label of collectFinishLabels(snippet)) labels.add(label);
  }
  for (const label of pairedFinishLabelsForOption(option, sourceText)) labels.add(label);
  return [...labels];
}

function finishOptionEvidenceSnippets(option: string, sourceText: string): string[] {
  const lines = sourceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const code = finishOptionCode(option);
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!finishLineContainsOption(line, option, code)) continue;
    if (finishCodesInText(line).length > 1) continue;
    out.push([line, lines[index + 1], lines[index + 2]].filter(Boolean).join(" "));
  }
  return out;
}

function pairedFinishLabelsForOption(option: string, sourceText: string): string[] {
  const lines = sourceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const code = finishOptionCode(option);
  if (!code) return [];

  const labels: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const codeLine = lines[index] ?? "";
    const codeEntries = finishCodesInText(codeLine);
    const codeIndex = codeEntries.findIndex((entry) => sameFinishCode(entry, code));
    if (codeIndex < 0) continue;

    const labelText = [codeLine, lines[index + 1], lines[index + 2]].filter(Boolean).join(" ");
    const labelEntries = collectFinishLabels(labelText);
    const paired = labelEntries[codeIndex] ?? (codeEntries.length === 1 ? labelEntries[0] : undefined);
    if (paired) labels.push(paired);
  }
  return dedupe(labels);
}

function finishLineContainsOption(line: string, option: string, code: string | null): boolean {
  if (sameTextContains(line, option)) return true;
  return code ? finishCodesInText(line).some((entry) => sameFinishCode(entry, code)) : false;
}

function collectFinishLabels(text: string): string[] {
  const labels = text.match(
    /\b(?:signal\s+black|traffic\s+white|white\s+aluminium|white\s+aluminum|grey\s+aluminium|gray\s+aluminum|anthracite\s+grey|anthracite\s+gray|matt\s+black|matte\s+black|black\s+anodi[sz]ed|black|white|grey|gray|anthracite|bronze|silver|aluminium|aluminum)\b/gi
  );
  return dedupe((labels ?? []).map((label) => label.replace(/\s+/g, " ").trim()));
}

function finishLabelMatches(extractedWords: string[], label: string): boolean {
  const labelWords = significantFinishWords(label);
  if (labelWords.length === 0) return false;
  return extractedWords.every((word) => labelWords.includes(word));
}

function significantFinishWords(value: string): string[] {
  const normalized = value
    .toLowerCase()
    .replace(/\bral\s*\d{4}\b/g, " ")
    .replace(/\b\d{4}\b/g, " ")
    .replace(/[^a-z]+/g, " ");
  return dedupe(
    normalized
      .split(/\s+/)
      .map((word) => word.trim())
      .filter((word) => word.length > 0 && !finishStopWords.has(word))
  );
}

const finishStopWords = new Set([
  "color",
  "colour",
  "colors",
  "colours",
  "finish",
  "finishes",
]);

function finishOptionCode(option: string): string | null {
  const ral = option.match(/\bRAL\s*(\d{4})\b/i)?.[1];
  if (ral) return `RAL${ral.toUpperCase()}`;
  const fourDigit = option.match(/\b(\d{4})\b/)?.[1];
  return fourDigit ?? null;
}

function finishCodesInText(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/\bRAL\s*(\d{4})\b/gi)) {
    if (match[1]) out.push(`RAL${match[1].toUpperCase()}`);
  }
  for (const match of text.matchAll(/\b(?:XXX-XXXX-|[-\s])(\d{4})\b/gi)) {
    if (match[1]) out.push(match[1]);
  }
  return dedupe(out);
}

function sameFinishCode(a: string, b: string): boolean {
  const normalizedA = a.replace(/^RAL/i, "");
  const normalizedB = b.replace(/^RAL/i, "");
  return normalizedA === normalizedB;
}

function sameTextContains(haystack: string, needle: string): boolean {
  return haystack.toUpperCase().includes(needle.trim().toUpperCase());
}

function dedupe(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const key = value.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}
