import { NextResponse } from "next/server";

import { getCachedPreviewBytes } from "@/lib/fixture-intake/preview-response-cache";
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

  const renderOptions =
    size === "large"
      ? { maxPixelWidth: 1600, dpi: 150 }
      : { maxPixelWidth: 960, dpi: 120 };

  try {
    const preview = await getCachedPreviewBytes(
      "fixture-intake:document-page-preview",
      `${documentId}:${pageNumber}:${size === "large" ? "large" : "default"}`,
      async () => {
        const bytes = await getLocalIntakeDocumentBytes(documentId);
        return renderPdfPageFromBytes(new Uint8Array(bytes), pageNumber, renderOptions);
      },
      { maxEntries: 96, ttlMs: 24 * 60 * 60 * 1000 }
    );

    return new NextResponse(new Uint8Array(preview.bytes), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=86400",
        "X-Preview-Cache": preview.cacheStatus,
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
