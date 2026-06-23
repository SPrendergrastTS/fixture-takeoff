import type { BidFilesResponse } from "@/lib/fixture-intake/bids";
import type { IntakeDocument } from "@/lib/fixture-intake/types";
import { inferBidVendorName } from "@/lib/services/fixture-intake/bid-comparison.service";
import { listPersistedBidLinks } from "@/lib/services/fixture-intake-local/bid-persistence.service";
import {
  listLocalIntakeDocumentMetadataByIdsFast,
  LocalIntakeReadError,
} from "@/lib/services/fixture-intake-local/intake-read.service";
import { listLocalProjectContextFilesFast } from "@/lib/services/fixture-intake-local/project-context-read.service";

export async function listLocalBidFileGroupsFast(
  specDocumentId: string
): Promise<BidFilesResponse> {
  const links = await listPersistedBidLinks(specDocumentId);
  const documentsById = await listLocalIntakeDocumentMetadataByIdsFast([
    specDocumentId,
    ...links.map((link) => link.bidDocumentId),
  ]);
  if (!documentsById.has(specDocumentId)) {
    throw new LocalIntakeReadError("Document not found.", 404);
  }

  const contextFilesByDocumentId = new Map(
    await Promise.all(
      links.map(async (link) => {
        const files = await listLocalProjectContextFilesFast(link.bidDocumentId)
          .then((response) => response.files)
          .catch(() => []);
        return [link.bidDocumentId, files] as const;
      })
    )
  );
  const groups = new Map<string, BidFilesResponse["groups"][number]>();
  const groupOrder: string[] = [];

  for (const link of links) {
    const bidDocument = documentsById.get(link.bidDocumentId);
    if (!bidDocument) continue;

    const bidderName = bidFileBidderName({
      document: bidDocument,
      linkedVendorName: link.vendorName,
    });
    const key = bidderName.toLowerCase();
    if (!groups.has(key)) {
      groups.set(key, {
        bidderName,
        bidDocumentIds: [],
        files: [],
      });
      groupOrder.push(key);
    }

    const group = groups.get(key)!;
    group.bidDocumentIds.push(link.bidDocumentId);

    const contextFiles = contextFilesByDocumentId.get(link.bidDocumentId) ?? [];

    if (contextFiles.length > 0) {
      group.files.push(
        ...contextFiles.map((file) => ({
          id: file.id,
          documentId: file.documentId,
          filename: file.filename,
          contentType: file.contentType,
          size: file.size,
          uploadedAt: file.uploadedAt,
          contextLineCount: file.contextLineCount,
          warnings: file.warnings,
          source: "context" as const,
          viewUrl: projectContextFileApiUrl(file.documentId, file.id, true),
          downloadUrl: projectContextFileApiUrl(file.documentId, file.id, false),
        }))
      );
      continue;
    }

    group.files.push({
      id: bidDocument.id,
      documentId: bidDocument.id,
      filename: bidDocument.filename,
      contentType: bidDocument.contentType,
      size: null,
      uploadedAt: link.uploadedAt,
      contextLineCount: null,
      warnings: [],
      source: "document",
      viewUrl: intakeDocumentDownloadUrl(bidDocument.id, true),
      downloadUrl: intakeDocumentDownloadUrl(bidDocument.id, false),
    });
  }

  const groupsOut = groupOrder.map((key) => {
    const group = groups.get(key)!;
    return {
      ...group,
      bidDocumentIds: [...new Set(group.bidDocumentIds)],
      files: group.files.sort(compareBidFileItems),
    };
  });

  return {
    specDocumentId,
    groups: groupsOut,
    totalFiles: groupsOut.reduce((count, group) => count + group.files.length, 0),
  };
}

function bidFileBidderName(input: {
  document: IntakeDocument;
  linkedVendorName?: string | null;
}): string {
  return (
    input.linkedVendorName?.trim() ||
    inferBidVendorName(input.document, [])?.trim() ||
    "Bidder"
  );
}

function compareBidFileItems(
  left: BidFilesResponse["groups"][number]["files"][number],
  right: BidFilesResponse["groups"][number]["files"][number]
): number {
  const uploadedCompare = (left.uploadedAt ?? "").localeCompare(right.uploadedAt ?? "");
  if (uploadedCompare) return uploadedCompare;
  return left.filename.localeCompare(right.filename, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function projectContextFileApiUrl(
  documentId: string,
  fileId: string,
  inline: boolean
): string {
  const base = `/api/fixture-intake/documents/${encodeURIComponent(
    documentId
  )}/context/${encodeURIComponent(fileId)}`;
  return inline ? `${base}?inline=1` : base;
}

function intakeDocumentDownloadUrl(documentId: string, inline: boolean): string {
  const base = `/api/fixture-intake/documents/${encodeURIComponent(documentId)}/download`;
  return inline ? `${base}?inline=1` : base;
}
