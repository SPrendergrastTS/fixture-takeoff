import { NextResponse } from "next/server";

import { listLocalBidFileGroupsFast } from "@/lib/services/fixture-intake-local/bid-files-read.service";
import { LocalIntakeReadError } from "@/lib/services/fixture-intake-local/intake-read.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    return Response.json(await listLocalBidFileGroupsFast(documentId));
  } catch (error) {
    if (error instanceof LocalIntakeReadError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not load bid files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
