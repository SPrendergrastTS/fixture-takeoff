import { NextResponse } from "next/server";

import { isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import {
  deleteLocalFixtureFile,
  getLocalFixtureFileBytes,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ fixtureId: string; fileId: string }> }
) {
  const { fixtureId, fileId } = await context.params;

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Fixture files are not available for remote intake yet." },
      { status: 501 }
    );
  }

  try {
    const file = await getLocalFixtureFileBytes(fixtureId, fileId);
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(file.filename)}"`,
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

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ fixtureId: string; fileId: string }> }
) {
  const { fixtureId, fileId } = await context.params;

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Fixture files are not available for remote intake yet." },
      { status: 501 }
    );
  }

  try {
    deleteLocalFixtureFile(fixtureId, fileId);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Delete failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
