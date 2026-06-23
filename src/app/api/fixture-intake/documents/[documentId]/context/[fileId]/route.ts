import { NextResponse } from "next/server";

import { getLocalProjectContextFileBytesFast } from "@/lib/services/fixture-intake-local/project-context-read.service";

export async function GET(
  req: Request,
  context: { params: Promise<{ documentId: string; fileId: string }> }
) {
  const { documentId, fileId } = await context.params;

  try {
    const { file, bytes } = await getLocalProjectContextFileBytesFast(documentId, fileId);
    const disposition = new URL(req.url).searchParams.get("inline") === "1" ? "inline" : "attachment";
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": file.contentType ?? "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `${disposition}; filename="${safeDownloadFilename(file.filename)}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Could not load project file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ documentId: string; fileId: string }> }
) {
  const { documentId, fileId } = await context.params;

  try {
    const { deleteLocalProjectContextFile } = await import(
      "@/lib/services/fixture-intake-local/project-context.service"
    );
    return Response.json(await deleteLocalProjectContextFile(documentId, fileId));
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Could not delete project file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function safeDownloadFilename(filename: string): string {
  return filename.split(/[\\/]/).pop()?.replace(/["\r\n]/g, "_") || "project-file";
}

function statusFromError(error: unknown): number | null {
  if (typeof error === "object" && error && "status" in error) {
    const status = Number((error as { status: unknown }).status);
    if (Number.isInteger(status) && status >= 400 && status < 600) return status;
  }
  return null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Request failed.";
}
