import { NextResponse } from "next/server";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import { trimBidComparisonForTransport } from "@/lib/fixture-intake/bid-comparison-transport";
import { validateLocalBidOemEvidence } from "@/lib/services/fixture-intake-local/bid-api.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";

function parseBidDocumentIds(body: unknown): string[] | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as { bidDocumentIds?: unknown }).bidDocumentIds;
  if (!Array.isArray(value)) return undefined;
  const ids = [...new Set(value.map((item) => String(item).trim()).filter(Boolean))];
  return ids.length > 0 ? ids : undefined;
}

function parseBidFixtures(
  body: unknown
): Array<{ bidDocumentId: string; bidFixtureId: string }> | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as { bidFixtures?: unknown }).bidFixtures;
  if (!Array.isArray(value)) return undefined;
  const fixtures = new Map<string, { bidDocumentId: string; bidFixtureId: string }>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const bidDocumentId = String(
      (item as { bidDocumentId?: unknown }).bidDocumentId ?? ""
    ).trim();
    const bidFixtureId = String((item as { bidFixtureId?: unknown }).bidFixtureId ?? "").trim();
    if (!bidDocumentId || !bidFixtureId) continue;
    fixtures.set(`${bidDocumentId}:${bidFixtureId}`, { bidDocumentId, bidFixtureId });
  }
  return fixtures.size > 0 ? [...fixtures.values()] : undefined;
}

export async function POST(req: Request, context: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await context.params;
  const body = await req.json().catch(() => null);
  const bidDocumentIds = parseBidDocumentIds(body);
  const bidFixtures = parseBidFixtures(body);

  try {
    await ensureOpenAiApiKeyAvailable();
    const payload = await validateLocalBidOemEvidence(documentId, { bidDocumentIds, bidFixtures });
    return Response.json({
      ...payload,
      comparison: trimBidComparisonForTransport(payload.comparison),
    });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not validate bid fixtures.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
