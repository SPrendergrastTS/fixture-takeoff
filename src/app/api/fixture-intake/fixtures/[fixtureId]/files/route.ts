import { NextResponse } from "next/server";

import { isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import {
  listLocalFixtureFiles,
  LocalIntakeError,
  uploadLocalFixtureFile,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  const { fixtureId } = await context.params;

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Fixture files are not available for remote intake yet." },
      { status: 501 }
    );
  }

  try {
    return NextResponse.json({ files: listLocalFixtureFiles(fixtureId) });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not list files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  const { fixtureId } = await context.params;

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Fixture files are not available for remote intake yet." },
      { status: 501 }
    );
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "File is required." }, { status: 400 });
    }

    const uploaded = await uploadLocalFixtureFile(fixtureId, file);
    return NextResponse.json({ file: uploaded }, { status: 201 });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Upload failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
