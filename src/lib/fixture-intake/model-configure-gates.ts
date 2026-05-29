import { hasUsableSpecSheetText } from "@/lib/services/spec-searcher/spec-sheet-identity";
import type { SpecFindResult } from "@/lib/services/spec-searcher/types";

/** Client-safe gate: Agent 3 requires completed Agent 2 OEM evidence. */
export function isSpecFindReadyForModelConfigure(specFind: SpecFindResult): boolean {
  if (specFind.status === "not_found") return false;
  if ((specFind.orderingGuidePreview?.segments.length ?? 0) > 0) return true;
  if (!specFind.specSheetUrl?.trim()) return false;
  return hasUsableSpecSheetText(specFind.fetchedSource);
}
