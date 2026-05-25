import { parseOrderingGuideColumnsFromSpecText } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import type { FetchedSource, SpecEvidence } from "@/lib/services/spec-searcher/types";

export type ExtractedSpecFacts = {
  manufacturer?: string;
  productFamily?: string;
  baseModel?: string;
  specSheetTitle?: string;
  catalogExamples: string[];
  evidence: SpecEvidence[];
};

export function extractSpecFacts(source: FetchedSource, scheduleModel?: string): ExtractedSpecFacts {
  const text = source.pdfText ?? source.text;
  const evidence: SpecEvidence[] = [];
  const catalogExamples: string[] = [];

  const familyMatch =
    /\b(OPM4|EVO|CPX|WL\d|BPRO\d|P\d{2})\b/i.exec(scheduleModel ?? text) ??
    /\bSeries[:\s]+([A-Z0-9-]+)/i.exec(text);
  const productFamily = familyMatch?.[1]?.toUpperCase();

  if (productFamily) {
    evidence.push(makeEvidence("productFamily", productFamily, source, productFamily, 0.75));
  }

  const modelPattern = /\b[A-Z]{2,}\d[\w/-]{2,}\b/g;
  for (const match of text.match(modelPattern) ?? []) {
    if (catalogExamples.includes(match)) continue;
    catalogExamples.push(match);
    if (catalogExamples.length >= 8) break;
  }

  if (scheduleModel && text.toUpperCase().includes(scheduleModel.toUpperCase())) {
    evidence.push(makeEvidence("modelNumberRaw", scheduleModel, source, scheduleModel, 0.85));
  }

  const titleMatch = /^(Spec(?:ification)? Sheet|Cut Sheet|Catalog)[^\n]{0,80}/im.exec(text);
  const specSheetTitle = titleMatch?.[0]?.trim();

  return {
    productFamily,
    baseModel: productFamily,
    specSheetTitle,
    catalogExamples,
    evidence,
  };
}

function makeEvidence(
  field: string,
  value: string,
  source: FetchedSource,
  evidenceText: string,
  confidence: number
): SpecEvidence {
  return {
    field,
    value,
    sourceUrl: source.url,
    sourceType: source.sourceType,
    evidenceText: evidenceText.slice(0, 400),
    confidence,
  };
}

export function extractOrderingGuideColumns(source: FetchedSource): string[] {
  const text = source.pdfText ?? source.text;
  return parseOrderingGuideColumnsFromSpecText(text);
}
