import { toPdfUint8Array } from "@/lib/services/fixtureSchedulePdf.service";
import {
  buildTagHighlightCache,
  lookupCacheKey,
  type NormalizedHighlight,
} from "@/lib/services/fixture-intake/pdf-page-highlights";
import type { DocumentFileInput, FixtureCandidate } from "@/lib/services/fixture-intake/types";

function evidenceValuesForCandidate(candidate: FixtureCandidate): string[] {
  const values = new Set<string>();

  for (const item of candidate.evidence) {
    if (item.field === "tag") continue;
    const value = item.value?.trim();
    if (value && value.length >= 2) values.add(value);
  }

  if (candidate.manufacturerRaw?.trim()) values.add(candidate.manufacturerRaw.trim());
  if (candidate.modelNumberRaw?.trim()) values.add(candidate.modelNumberRaw.trim());
  if (candidate.description?.trim()) values.add(candidate.description.trim());

  return [...values];
}

export async function attachPdfEvidenceHighlights(
  candidates: FixtureCandidate[],
  files: DocumentFileInput[]
): Promise<FixtureCandidate[]> {
  const bytesByFileId = new Map<string, Uint8Array>();
  for (const file of files) {
    if (file.content) {
      bytesByFileId.set(file.id, toPdfUint8Array(file.content));
    }
  }

  const highlightCache = new Map<string, NormalizedHighlight | null>();

  for (const [fileId, bytes] of bytesByFileId) {
    const lookups: Array<{ pageNumber: number; tag: string; evidenceValues: string[] }> = [];
    const seen = new Set<string>();

    for (const candidate of candidates) {
      if (!candidate.tag) continue;
      const pageEvidence = candidate.evidence.find(
        (item) => item.sourceFileId === fileId && item.pageNumber
      );
      if (!pageEvidence?.pageNumber) continue;

      const evidenceValues = evidenceValuesForCandidate(candidate);
      const cacheKey = lookupCacheKey({
        pageNumber: pageEvidence.pageNumber,
        tag: candidate.tag,
        evidenceValues,
      });
      if (seen.has(cacheKey)) continue;
      seen.add(cacheKey);
      lookups.push({
        pageNumber: pageEvidence.pageNumber,
        tag: candidate.tag,
        evidenceValues,
      });
    }

    if (lookups.length === 0) continue;

    const fileCache = await buildTagHighlightCache(bytes, lookups);
    for (const [pageTagKey, highlight] of fileCache) {
      highlightCache.set(`${fileId}:${pageTagKey}`, highlight);
    }
  }

  return candidates.map((candidate) => {
    if (!candidate.tag) return candidate;

    const pageEvidence = candidate.evidence.find((item) => item.pageNumber);
    if (!pageEvidence?.pageNumber) return candidate;

    const cacheKey = `${pageEvidence.sourceFileId}:${lookupCacheKey({
      pageNumber: pageEvidence.pageNumber,
      tag: candidate.tag,
      evidenceValues: evidenceValuesForCandidate(candidate),
    })}`;
    const highlight = highlightCache.get(cacheKey);
    if (!highlight) return candidate;

    const evidence = candidate.evidence.map((item) => {
      if (item.field !== "tag") return item;
      if (item.pageNumber !== pageEvidence.pageNumber) return item;
      return { ...item, highlight };
    });

    return { ...candidate, evidence };
  });
}
