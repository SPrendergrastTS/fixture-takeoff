import { NextResponse } from "next/server";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import { trimBidComparisonForTransport } from "@/lib/fixture-intake/bid-comparison-transport";
import { validateLocalBidOemEvidence } from "@/lib/services/fixture-intake-local/bid-api.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";

export async function POST(
  _req: Request,
  context: { params: Promise<{ documentId: string; bidDocumentId: string }> }
) {
  const { documentId, bidDocumentId } = await context.params;

  try {
    await ensureOpenAiApiKeyAvailable();
    const payload = await validateLocalBidOemEvidence(documentId, {
      bidDocumentIds: [bidDocumentId],
    });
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
