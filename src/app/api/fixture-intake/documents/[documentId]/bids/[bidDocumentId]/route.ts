import { z } from "zod";

import { trimBidComparisonForTransport } from "@/lib/fixture-intake/bid-comparison-transport";
import {
  deleteLocalBidDocument,
  renameLocalBidDocument,
} from "@/lib/services/fixture-intake-local/bid-api.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";

const bidDocumentPatchSchema = z.object({
  vendorName: z.string().trim().min(1).max(160),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ documentId: string; bidDocumentId: string }> }
) {
  const { documentId, bidDocumentId } = await context.params;
  const parsed = bidDocumentPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Bidder name is required." }, { status: 400 });
  }

  try {
    return Response.json(
      trimBidComparisonForTransport(
        await renameLocalBidDocument({
          specDocumentId: documentId,
          bidDocumentId,
          vendorName: parsed.data.vendorName,
        })
      )
    );
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Bidder rename failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ documentId: string; bidDocumentId: string }> }
) {
  const { documentId, bidDocumentId } = await context.params;

  try {
    return Response.json(
      trimBidComparisonForTransport(await deleteLocalBidDocument(documentId, bidDocumentId))
    );
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Bid delete failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}
