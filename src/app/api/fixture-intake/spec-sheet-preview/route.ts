import { NextResponse } from "next/server";

import { findBestOrderingGuidePreviewTarget } from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import { fetchDocumentWithCap, normalizeWeEfSpecSheetPdfUrl, safeHttpsUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import { hasUsableSpecSheetText } from "@/lib/services/spec-searcher/spec-sheet-identity";
import {
  renderPdfPageFromBytes,
  renderPdfPageRegionFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { extractTextFromPdfBytes } from "@/lib/services/fixtureSchedulePdf.service";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const specUrl = url.searchParams.get("url");
  const pageParam = url.searchParams.get("page") ?? "1";
  const cropGuide = url.searchParams.get("crop") === "guide";
  const size = url.searchParams.get("size");
  const autoPage = pageParam === "auto";
  const pageNumber = autoPage ? undefined : Number.parseInt(pageParam, 10);

  if (!specUrl) {
    return NextResponse.json({ error: "Missing spec sheet url." }, { status: 400 });
  }
  if (!autoPage && (!Number.isFinite(pageNumber!) || pageNumber! < 1)) {
    return NextResponse.json({ error: "Invalid page number." }, { status: 400 });
  }

  const safe = normalizeWeEfSpecSheetPdfUrl(safeHttpsUrl(specUrl) ?? specUrl);
  if (!safe) {
    return NextResponse.json({ error: "Invalid spec sheet url." }, { status: 400 });
  }

  const renderOptions =
    size === "large"
      ? { maxPixelWidth: 1600, dpi: 150 }
      : { maxPixelWidth: 960, dpi: 120 };

  try {
    const fetched = await fetchDocumentWithCap(safe);
    if (fetched.kind !== "pdf") {
      return NextResponse.json(
        { error: "Spec sheet preview requires a PDF source." },
        { status: 415 }
      );
    }

    const bytes = Uint8Array.from(fetched.kind === "pdf" ? fetched.bytes : []);
    const pdfText = await extractTextFromPdfBytes(bytes);
    if (
      !hasUsableSpecSheetText({
        fetchStatus: "ok",
        mimeType: "application/pdf",
        pdfText,
        text: pdfText,
      })
    ) {
      return NextResponse.json(
        { error: "Spec sheet PDF has no readable ordering content." },
        { status: 422 }
      );
    }

    let png: Uint8Array;
    let resolvedPage = pageNumber ?? 1;

    if (cropGuide) {
      const target = await findBestOrderingGuidePreviewTarget(
        bytes,
        autoPage ? undefined : pageNumber
      );
      if (target) {
        resolvedPage = target.pageNumber;
        png = await renderPdfPageRegionFromBytes(bytes, target.pageNumber, target.cropRect, {
          dpi: 150,
          maxPixelWidth: 1400,
        });
      } else {
        png = await renderPdfPageFromBytes(bytes, resolvedPage, renderOptions);
      }
    } else {
      png = await renderPdfPageFromBytes(bytes, resolvedPage, renderOptions);
    }

    return new NextResponse(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
        "X-Ordering-Guide-Page": String(resolvedPage),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to render spec sheet preview.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
