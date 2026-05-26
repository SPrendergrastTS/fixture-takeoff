import type { FixtureEvidence, NormalizedHighlight } from "@/lib/services/fixture-intake/types";

export type EvidenceInput = {
  field: string;
  value: string;
  sourceFileId: string;
  sourceFileName: string;
  pageNumber?: number;
  sheetName?: string;
  row?: number;
  column?: string;
  cell?: string;
  evidenceText: string;
  confidence: number;
  highlight?: NormalizedHighlight;
};

export function buildEvidence(input: EvidenceInput): FixtureEvidence {
  return {
    field: input.field,
    value: input.value.trim(),
    sourceFileId: input.sourceFileId,
    sourceFileName: input.sourceFileName,
    pageNumber: input.pageNumber,
    sheetName: input.sheetName,
    row: input.row,
    column: input.column,
    cell: input.cell,
    evidenceText: input.evidenceText.trim().slice(0, 500),
    confidence: clampConfidence(input.confidence),
    ...(input.highlight ? { highlight: input.highlight } : {}),
  };
}

export function appendEvidence(
  target: FixtureEvidence[],
  input: EvidenceInput
): FixtureEvidence[] {
  const next = buildEvidence(input);
  const duplicate = target.some(
    (e) =>
      e.field === next.field &&
      e.value === next.value &&
      e.sourceFileId === next.sourceFileId &&
      e.pageNumber === next.pageNumber &&
      e.row === next.row
  );
  if (duplicate) return target;
  return [...target, next];
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
