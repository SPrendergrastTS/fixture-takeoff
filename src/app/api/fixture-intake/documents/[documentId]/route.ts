import { NextResponse } from "next/server";

import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import {
  deleteLocalIntakeDocument,
  LocalIntakeError,
  renameLocalIntakeDocument,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  if (!isRemoteFixtureIntakeConfigured()) {
    try {
      const body = (await req.json()) as { projectName?: string };
      const document = await renameLocalIntakeDocument(documentId, body.projectName ?? "");
      return Response.json({ document });
    } catch (error) {
      if (error instanceof LocalIntakeError) {
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      const message = error instanceof Error ? error.message : "Rename failed.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  return proxyJson(
    await fetchFixtureIntake(`/documents/${encodeURIComponent(documentId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(await req.json()),
    })
  );
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  if (!isRemoteFixtureIntakeConfigured()) {
    try {
      await deleteLocalIntakeDocument(documentId);
      return new NextResponse(null, { status: 204 });
    } catch (error) {
      if (error instanceof LocalIntakeError) {
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      const message = error instanceof Error ? error.message : "Delete failed.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  return proxyJson(
    await fetchFixtureIntake(`/documents/${encodeURIComponent(documentId)}`, {
      method: "DELETE",
    })
  );
}
