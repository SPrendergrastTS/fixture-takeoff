import { NextResponse } from "next/server";

import { isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import {
  getLocalIntakeDocumentBytes,
  listLocalIntakeDocuments,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Document download is not available for remote intake yet." },
      { status: 501 }
    );
  }

  try {
    const documents = await listLocalIntakeDocuments();
    const match = documents.find((entry) => entry.document.id === documentId);
    if (!match) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 });
    }

    const bytes = await getLocalIntakeDocumentBytes(documentId);
    const filename = match.document.filename;
    const contentType = match.document.contentType || "application/octet-stream";

    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${encodeURIComponent(filename)}"`,
      },
    });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Download failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
