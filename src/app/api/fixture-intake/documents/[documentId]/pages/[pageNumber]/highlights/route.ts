import { NextResponse } from "next/server";

import { isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import { computeTagHighlightOnPage } from "@/lib/services/fixture-intake/pdf-page-highlights";
import {
  getLocalIntakeDocumentBytes,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  req: Request,
  context: { params: Promise<{ documentId: string; pageNumber: string }> }
) {
  const { documentId, pageNumber: pageNumberRaw } = await context.params;
  const pageNumber = Number.parseInt(pageNumberRaw, 10);
  const tag = new URL(req.url).searchParams.get("tag")?.trim();

  if (!Number.isFinite(pageNumber) || pageNumber < 1) {
    return NextResponse.json({ error: "Invalid page number." }, { status: 400 });
  }
  if (!tag) {
    return NextResponse.json({ error: "Missing tag query parameter." }, { status: 400 });
  }

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Page highlights are only available for local intake documents." },
      { status: 501 }
    );
  }

  try {
    const values = new URL(req.url).searchParams
      .getAll("value")
      .map((value) => value.trim())
      .filter(Boolean);

    const bytes = await getLocalIntakeDocumentBytes(documentId);
    const highlight = await computeTagHighlightOnPage(
      new Uint8Array(bytes),
      pageNumber,
      tag,
      values
    );
    return NextResponse.json({ highlights: highlight ? [highlight] : [] });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to compute page highlights.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
