import { toPdfUint8Array } from "@/lib/services/fixtureSchedulePdf.service";
import {
  buildTagHighlightCache,
  type NormalizedHighlight,
} from "@/lib/services/fixture-intake/pdf-page-highlights";
import type { DocumentFileInput, FixtureCandidate } from "@/lib/services/fixture-intake/types";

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
    const lookups: Array<{ pageNumber: number; tag: string }> = [];
    const seen = new Set<string>();

    for (const candidate of candidates) {
      if (!candidate.tag) continue;
      const pageEvidence = candidate.evidence.find(
        (item) => item.sourceFileId === fileId && item.pageNumber
      );
      if (!pageEvidence?.pageNumber) continue;

      const cacheKey = `${pageEvidence.pageNumber}:${candidate.tag.trim().toUpperCase()}`;
      if (seen.has(cacheKey)) continue;
      seen.add(cacheKey);
      lookups.push({ pageNumber: pageEvidence.pageNumber, tag: candidate.tag });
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

    const cacheKey = `${pageEvidence.sourceFileId}:${pageEvidence.pageNumber}:${candidate.tag.trim().toUpperCase()}`;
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
