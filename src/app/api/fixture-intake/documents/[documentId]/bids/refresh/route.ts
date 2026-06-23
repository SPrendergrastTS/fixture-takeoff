import { NextResponse } from "next/server";

import {
  startFixtureIntakeRun,
} from "@/lib/services/fixture-intake-local/intake-run-orchestrator.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";
import { listPersistedBidLinks } from "@/lib/services/fixture-intake-local/bid-persistence.service";

export async function POST(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;
  const body = await req.json().catch(() => null);

  try {
    const bidDocumentIds = await bidDocumentIdsForBatch(documentId, body);
    const resolveOem = resolveOemFromJson(body);
    const runs = [];
    for (const bidDocumentId of bidDocumentIds) {
      const started = await startFixtureIntakeRun({
        targetKind: "bid",
        mode: "refresh",
        projectDocumentId: documentId,
        bidDocumentId,
        resolveOem,
      });
      runs.push(started.run);
    }
    return NextResponse.json({ runs }, { status: 202 });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not refresh bids.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function bidDocumentIdsForBatch(
  projectDocumentId: string,
  body: unknown
): Promise<string[]> {
  const requested = parseBidDocumentIds(body);
  if (requested.length > 0) return requested;
  return (await listPersistedBidLinks(projectDocumentId)).map((link) => link.bidDocumentId);
}

function parseBidDocumentIds(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const value = (body as { bidDocumentIds?: unknown }).bidDocumentIds;
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item).trim()).filter(Boolean))];
}

function resolveOemFromJson(body: unknown): boolean {
  if (!body || typeof body !== "object" || !("resolveOem" in body)) return true;
  return (body as { resolveOem?: unknown }).resolveOem !== false;
}
