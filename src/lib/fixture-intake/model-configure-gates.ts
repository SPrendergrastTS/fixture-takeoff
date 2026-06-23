import { hasUsableSpecSheetText } from "@/lib/services/spec-searcher/spec-sheet-identity";
import type { SpecFindResult } from "@/lib/services/spec-searcher/types";

/** Client-safe gate: Agent 3 requires completed Agent 2 OEM evidence. */
export function isSpecFindReadyForModelConfigure(specFind: SpecFindResult): boolean {
  if (specFind.status === "not_found") return false;
  if (!specFind.officialSource) return false;
  if (!specFind.specSheetUrl?.trim()) return false;
  if (!hasUsableSpecSheetText(specFind.fetchedSource)) return false;

  const hasOrderingGuide = (specFind.orderingGuidePreview?.segments.length ?? 0) > 0;
  const hasExactModelEvidence = specFind.evidence.some(
    (item) => /model|catalog|order/i.test(item.field) && item.confidence >= 0.7
  );
  const confidenceReady = specFind.confidence.score >= 0.5;

  return hasExactModelEvidence || (hasOrderingGuide && confidenceReady);
}
