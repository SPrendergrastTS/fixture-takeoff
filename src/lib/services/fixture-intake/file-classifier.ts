import type {
  DocumentClassification,
  DocumentClassificationType,
  DocumentFileInput,
  ExcelExtractionUnit,
  PdfExtractionUnit,
} from "@/lib/services/fixture-intake/types";

const CLASSIFICATION_KEYWORDS: Record<DocumentClassificationType, RegExp[]> = {
  fixture_schedule: [
    /\bfixture\s+schedule\b/i,
    /\bluminaire\s+schedule\b/i,
    /\blighting\s+fixture\s+schedule\b/i,
  ],
  lighting_schedule: [/\blighting\s+schedule\b/i, /\billumination\s+schedule\b/i],
  equipment_schedule: [/\bequipment\s+schedule\b/i, /\bdevice\s+schedule\b/i],
  reflected_ceiling_plan: [/\breflected\s+ceiling\b/i, /\brcp\b/i, /\bceiling\s+plan\b/i],
  floor_plan: [/\bfloor\s+plan\b/i, /\barchitectural\s+plan\b/i],
  quote: [/\bquote\b/i, /\bquotation\b/i, /\bproposal\b/i, /\bbid\b/i],
  submittal: [/\bsubmittal\b/i, /\bshop\s+drawing\b/i],
  spec_book: [/\bspecifications?\b/i, /\bspec\s+book\b/i, /\bproject\s+manual\b/i],
  catalog: [
    /\bcatalog\b/i,
    /\bcut\s+sheet\b/i,
    /\bdata\s*sheet\b/i,
    /\bdatasheet\b/i,
    /\bspec\s*sheet\b/i,
    /\bproduct\s+specification\b/i,
  ],
  unknown: [],
};

const SCHEDULE_HEADER_HINT =
  /\b(tag|type|mark|manufacturer|mfr|model|catalog|cat\.?\s*no|description|qty|quantity|voltage|wattage|lumens|cct|cri|finish|mounting|remarks)\b/i;

export function classifyDocumentFile(
  file: DocumentFileInput,
  extraction?: PdfExtractionUnit | ExcelExtractionUnit
): DocumentClassification {
  const haystack = buildHaystack(file, extraction);
  const scores = new Map<DocumentClassificationType, { score: number; reasons: string[] }>();

  for (const [type, patterns] of Object.entries(CLASSIFICATION_KEYWORDS) as Array<
    [DocumentClassificationType, RegExp[]]
  >) {
    if (type === "unknown") continue;
    const reasons: string[] = [];
    let score = 0;
    for (const pattern of patterns) {
      if (pattern.test(file.filename)) {
        score += 0.35;
        reasons.push(`Filename matches ${pattern.source}`);
      }
      if (pattern.test(haystack)) {
        score += 0.25;
        reasons.push(`Content matches ${pattern.source}`);
      }
    }
    if (score > 0) scores.set(type, { score, reasons });
  }

  if (SCHEDULE_HEADER_HINT.test(haystack) && !isProductSpecSheetLike(file.filename, haystack)) {
    bump(scores, "fixture_schedule", 0.2, "Schedule-like column headers detected");
  }

  if (extraction && "sheets" in extraction) {
    for (const sheet of extraction.sheets) {
      if (SCHEDULE_HEADER_HINT.test(sheet.name)) {
        bump(scores, "fixture_schedule", 0.15, `Sheet name "${sheet.name}" looks like a schedule`);
      }
    }
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1].score - a[1].score);
  if (ranked.length === 0) {
    return {
      fileId: file.id,
      classification: "unknown",
      confidence: 0.2,
      reasons: ["No strong classification signals"],
    };
  }

  const [bestType, best] = ranked[0]!;
  const confidence = Math.min(0.98, 0.45 + best.score);
  return {
    fileId: file.id,
    classification: bestType,
    confidence,
    reasons: best.reasons.slice(0, 6),
  };
}

function isProductSpecSheetLike(filename: string, haystack: string): boolean {
  const normalizedFilename = filename.replace(/[_-]+/g, " ");
  if (
    /\b(data\s*sheet|datasheet|spec\s*sheet|cut\s*sheet|catalog|product\s+specification)\b/i.test(
      normalizedFilename
    )
  ) {
    return true;
  }
  return (
    /\b(specifications?\s*[•\-–—]*\s*ordering|product\s+specification|ordering\s+information)\b/i.test(
      haystack
    ) && !/\b(schedule\s+of\s+(luminaires?|fixtures?)|fixture\s+schedule|luminaire\s+schedule)\b/i.test(haystack)
  );
}

function buildHaystack(
  file: DocumentFileInput,
  extraction?: PdfExtractionUnit | ExcelExtractionUnit
): string {
  const parts = [file.filename];
  if (extraction && "pages" in extraction) {
    parts.push(...extraction.pages.slice(0, 3).map((p) => p.text.slice(0, 1500)));
  }
  if (extraction && "sheets" in extraction) {
    parts.push(...extraction.sheets.map((s) => s.name));
    const first = extraction.sheets[0]?.rows.slice(0, 5).flat().join(" ");
    if (first) parts.push(first);
  }
  return parts.join("\n");
}

function bump(
  scores: Map<DocumentClassificationType, { score: number; reasons: string[] }>,
  type: DocumentClassificationType,
  amount: number,
  reason: string
): void {
  const prev = scores.get(type) ?? { score: 0, reasons: [] };
  scores.set(type, {
    score: prev.score + amount,
    reasons: [...prev.reasons, reason],
  });
}
