import { NextResponse } from "next/server";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

import {
  getLocalIntakeDocumentFileStreamFast,
  LocalIntakeReadError,
} from "@/lib/services/fixture-intake-local/intake-read.service";

export async function GET(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    const { document, path, size } = await getLocalIntakeDocumentFileStreamFast(documentId);
    const filename = document.filename;
    const contentType = document.contentType || "application/octet-stream";
    const disposition = new URL(req.url).searchParams.get("inline") === "1" ? "inline" : "attachment";
    const stream = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;

    return new Response(stream, {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(size),
        "Content-Disposition": `${disposition}; filename="${safeDownloadFilename(filename)}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    if (error instanceof LocalIntakeReadError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Download failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function safeDownloadFilename(filename: string): string {
  return filename.split(/[\\/]/).pop()?.replace(/["\r\n]/g, "_") || "document";
}
