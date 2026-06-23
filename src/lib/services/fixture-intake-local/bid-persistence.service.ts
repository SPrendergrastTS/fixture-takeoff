import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type {
  BidFixtureDecision,
  BidFixtureDecisionRecord,
  BidFixtureLinkRecord,
} from "@/lib/fixture-intake/bids";
import {
  listAllBidLinksFromDb,
  listBidLinksFromDb,
  removeBidLinksForDocumentFromDb,
  upsertBidLinkInDb,
} from "@/lib/repos/fixture-intake-bid-link.repo";
import type { BidLinkRecord } from "@/lib/services/fixture-intake/bid-comparison.service";

const BID_LINKS_PATH = path.join(
  process.cwd(),
  "storage",
  "fixture-intake",
  "bid-links.json"
);

type BidLinksFile = {
  links: BidLinkRecord[];
};

async function readBidLinksFile(): Promise<BidLinksFile> {
  try {
    const text = await readFile(BID_LINKS_PATH, "utf8");
    const parsed = JSON.parse(text) as Partial<BidLinksFile>;
    return { links: Array.isArray(parsed.links) ? parsed.links : [] };
  } catch {
    return { links: [] };
  }
}

async function writeBidLinksFile(file: BidLinksFile): Promise<void> {
  await mkdir(path.dirname(BID_LINKS_PATH), { recursive: true });
  await writeFile(BID_LINKS_PATH, `${JSON.stringify(file, null, 2)}\n`, "utf8");
}

let legacyMigrationStarted = false;

async function migrateLegacyBidLinksOnce(): Promise<void> {
  if (legacyMigrationStarted) return;
  legacyMigrationStarted = true;

  const existing = await listAllBidLinksFromDb();
  if (existing.length > 0) return;

  const legacy = await readBidLinksFile();
  for (const link of legacy.links) {
    await upsertBidLinkInDb(link);
  }
}

export async function listPersistedBidLinks(specDocumentId: string): Promise<BidLinkRecord[]> {
  await migrateLegacyBidLinksOnce();
  return listBidLinksFromDb(specDocumentId);
}

export async function listPersistedBidDocumentIds(): Promise<Set<string>> {
  await migrateLegacyBidLinksOnce();
  const links = await listAllBidLinksFromDb();
  return new Set(links.map((link) => link.bidDocumentId));
}

export async function upsertPersistedBidLink(link: BidLinkRecord): Promise<void> {
  await migrateLegacyBidLinksOnce();
  const links = await listAllBidLinksFromDb();
  const existing = links.findIndex(
    (entry) =>
      entry.specDocumentId === link.specDocumentId &&
      entry.bidDocumentId === link.bidDocumentId
  );
  if (existing >= 0) {
    await upsertBidLinkInDb({
      ...links[existing],
      ...link,
      fixtureDecisions: {
        ...links[existing]?.fixtureDecisions,
        ...link.fixtureDecisions,
      },
      fixtureLinks: {
        ...links[existing]?.fixtureLinks,
        ...link.fixtureLinks,
      },
    });
  } else {
    await upsertBidLinkInDb(link);
  }
}

export async function setPersistedBidFixtureDecision(input: {
  specDocumentId: string;
  bidDocumentId: string;
  bidFixtureId: string;
  decision: BidFixtureDecision;
  note?: string | null;
}): Promise<BidFixtureDecisionRecord> {
  await migrateLegacyBidLinksOnce();
  const links = await listAllBidLinksFromDb();
  const link = links.find(
    (entry) =>
      entry.specDocumentId === input.specDocumentId &&
      entry.bidDocumentId === input.bidDocumentId
  );
  if (!link) {
    throw new Error("Bid link not found.");
  }

  const record: BidFixtureDecisionRecord = {
    decision: input.decision,
    note: input.note?.trim() || null,
    updatedAt: new Date().toISOString(),
  };
  link.fixtureDecisions = {
    ...(link.fixtureDecisions ?? {}),
    [input.bidFixtureId]: record,
  };
  await upsertBidLinkInDb(link);
  return record;
}

export async function setPersistedBidFixtureLink(input: {
  specDocumentId: string;
  bidDocumentId: string;
  bidFixtureId: string;
  specFixtureId?: string | null;
  rank?: number | null;
}): Promise<BidFixtureLinkRecord> {
  await migrateLegacyBidLinksOnce();
  const links = await listAllBidLinksFromDb();
  const link = links.find(
    (entry) =>
      entry.specDocumentId === input.specDocumentId &&
      entry.bidDocumentId === input.bidDocumentId
  );
  if (!link) {
    throw new Error("Bid link not found.");
  }

  const existingRecord = link.fixtureLinks?.[input.bidFixtureId];
  const hasSpecFixtureId = Object.prototype.hasOwnProperty.call(input, "specFixtureId");
  const hasRank = Object.prototype.hasOwnProperty.call(input, "rank");
  const normalizedRank =
    typeof input.rank === "number" && Number.isFinite(input.rank) ? input.rank : null;
  const record: BidFixtureLinkRecord = {
    specFixtureId: hasSpecFixtureId
      ? input.specFixtureId?.trim() || null
      : existingRecord?.specFixtureId ?? null,
    ...(hasRank ? { rank: normalizedRank } : { rank: existingRecord?.rank ?? null }),
    updatedAt: new Date().toISOString(),
  };
  link.fixtureLinks = {
    ...(link.fixtureLinks ?? {}),
    [input.bidFixtureId]: record,
  };
  await upsertBidLinkInDb(link);
  return record;
}

export async function setPersistedBidVendorName(input: {
  specDocumentId: string;
  bidDocumentId: string;
  vendorName: string;
}): Promise<BidLinkRecord> {
  await migrateLegacyBidLinksOnce();
  const links = await listAllBidLinksFromDb();
  const link = links.find(
    (entry) =>
      entry.specDocumentId === input.specDocumentId &&
      entry.bidDocumentId === input.bidDocumentId
  );
  if (!link) {
    throw new Error("Bid link not found.");
  }

  const vendorName = input.vendorName.trim();
  if (!vendorName) {
    throw new Error("Bidder name is required.");
  }

  const nextLink: BidLinkRecord = {
    ...link,
    vendorName,
  };
  await upsertBidLinkInDb(nextLink);
  return nextLink;
}

export async function removePersistedBidLinksForDocument(documentId: string): Promise<void> {
  await migrateLegacyBidLinksOnce();
  await removeBidLinksForDocumentFromDb(documentId);
  const legacy = await readBidLinksFile();
  const nextLinks = legacy.links.filter(
    (link) => link.specDocumentId !== documentId && link.bidDocumentId !== documentId
  );
  if (nextLinks.length !== legacy.links.length) {
    await writeBidLinksFile({ links: nextLinks });
  }
}
