import { db } from "@/lib/repos/db";
import type { BidLinkRecord } from "@/lib/services/fixture-intake/bid-comparison.service";

type BidLinkRow = {
  specDocumentId: string;
  bidDocumentId: string;
  linkJson: string;
  uploadedAt: string;
  updatedAt: Date;
  createdAt: Date;
};

function parseBidLink(row: BidLinkRow): BidLinkRecord {
  const parsed = JSON.parse(row.linkJson) as BidLinkRecord;
  return {
    ...parsed,
    specDocumentId: row.specDocumentId,
    bidDocumentId: row.bidDocumentId,
    uploadedAt: parsed.uploadedAt || row.uploadedAt,
  };
}

export async function listBidLinksFromDb(
  specDocumentId: string
): Promise<BidLinkRecord[]> {
  const rows = (await db.fixtureIntakeBidLink.findMany({
    where: { specDocumentId },
    orderBy: { uploadedAt: "desc" },
  })) as BidLinkRow[];
  return rows.map(parseBidLink);
}

export async function listAllBidLinksFromDb(): Promise<BidLinkRecord[]> {
  const rows = (await db.fixtureIntakeBidLink.findMany({
    orderBy: { uploadedAt: "desc" },
  })) as BidLinkRow[];
  return rows.map(parseBidLink);
}

export async function upsertBidLinkInDb(link: BidLinkRecord): Promise<void> {
  const now = new Date();
  const linkJson = JSON.stringify(link);
  await db.fixtureIntakeBidLink.upsert({
    where: {
      specDocumentId_bidDocumentId: {
        specDocumentId: link.specDocumentId,
        bidDocumentId: link.bidDocumentId,
      },
    },
    create: {
      specDocumentId: link.specDocumentId,
      bidDocumentId: link.bidDocumentId,
      uploadedAt: link.uploadedAt,
      linkJson,
      updatedAt: now,
    },
    update: {
      uploadedAt: link.uploadedAt,
      linkJson,
      updatedAt: now,
    },
  });
}

export async function removeBidLinksForDocumentFromDb(documentId: string): Promise<void> {
  await db.fixtureIntakeBidLink.deleteMany({ where: { specDocumentId: documentId } });
  await db.fixtureIntakeBidLink.deleteMany({ where: { bidDocumentId: documentId } });
}
