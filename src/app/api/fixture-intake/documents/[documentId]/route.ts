import { NextResponse } from "next/server";

import { getLocalIntakeDocumentResultFast } from "@/lib/services/fixture-intake-local/intake-read.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    return Response.json(await getLocalIntakeDocumentResultFast(documentId));
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Could not load project.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    const { renameLocalIntakeDocument } = await import(
      "@/lib/services/fixture-intake-local/intake-api.service"
    );
    const body = (await req.json()) as { projectName?: string };
    const document = await renameLocalIntakeDocument(documentId, body.projectName ?? "");
    return Response.json({ document });
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Rename failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    const { deleteLocalIntakeDocument } = await import(
      "@/lib/services/fixture-intake-local/intake-api.service"
    );
    await deleteLocalIntakeDocument(documentId);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Delete failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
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
