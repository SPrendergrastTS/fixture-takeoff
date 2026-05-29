import { NextResponse } from "next/server";

import { isRemoteFixtureIntakeConfigured } from "@/lib/fixture-intake/proxy";
import { renderPdfPageFromBytes } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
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
  const size = new URL(req.url).searchParams.get("size");

  if (!Number.isFinite(pageNumber) || pageNumber < 1) {
    return NextResponse.json({ error: "Invalid page number." }, { status: 400 });
  }

  if (isRemoteFixtureIntakeConfigured()) {
    return NextResponse.json(
      { error: "Page previews are only available for local intake documents." },
      { status: 501 }
    );
  }

  const renderOptions =
    size === "large"
      ? { maxPixelWidth: 1600, dpi: 150 }
      : { maxPixelWidth: 960, dpi: 120 };

  try {
    const bytes = await getLocalIntakeDocumentBytes(documentId);
    const png = await renderPdfPageFromBytes(new Uint8Array(bytes), pageNumber, renderOptions);

    return new NextResponse(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to render page preview.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
