import { NextResponse } from "next/server";

import {
  findBestOrderingGuidePreviewTarget,
} from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import { fetchDocumentWithCap, normalizeWeEfSpecSheetPdfUrl, safeHttpsUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  getLocalFixtureFileBytes,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import { getLocalProjectContextFileBytes } from "@/lib/services/fixture-intake-local/project-context.service";
import { getCachedPreviewBytes } from "@/lib/fixture-intake/preview-response-cache";
import {
  renderPdfPageFromBytes,
  renderPdfPageRegionFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";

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

  const renderOptions =
    size === "large"
      ? { maxPixelWidth: 1600, dpi: 150 }
      : { maxPixelWidth: 640, dpi: 72 };

  try {
    const preview = await getCachedPreviewBytes(
      "fixture-intake:spec-sheet-preview",
      specSheetPreviewCacheKey(url),
      async () => {
        const loaded = await loadSpecSheetPdfBytes(specUrl);
        if ("error" in loaded) {
          throw new SpecSheetPreviewHttpError(loaded.error, loaded.status);
        }
        const bytes = Uint8Array.from(loaded.bytes);

        let png: Uint8Array;
        let resolvedPage = pageNumber ?? 1;

        if (cropGuide) {
          const target = await findBestOrderingGuidePreviewTarget(
            bytes,
            autoPage ? undefined : pageNumber
          );
          if (target) {
            resolvedPage = target.pageNumber;
            png = await renderPdfPageRegionFromBytes(
              bytes,
              target.pageNumber,
              target.cropRect,
              {
                dpi: 150,
                maxPixelWidth: 1400,
              }
            );
          } else {
            png = await renderPdfPageFromBytes(bytes, resolvedPage, {
              ...renderOptions,
            });
          }
        } else {
          png = await renderPdfPageFromBytes(bytes, resolvedPage, {
            ...renderOptions,
          });
        }

        return png;
      },
      { maxEntries: 128 }
    );

    return new NextResponse(new Uint8Array(preview.bytes), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
        "X-Preview-Cache": preview.cacheStatus,
      }
    });
  } catch (error) {
    if (error instanceof SpecSheetPreviewHttpError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to render spec sheet preview.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

class SpecSheetPreviewHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function specSheetPreviewCacheKey(url: URL): string {
  return url.searchParams.toString();
}

async function loadSpecSheetPdfBytes(
  specUrl: string
): Promise<{ bytes: Buffer } | { error: string; status: number }> {
  const local = localFixtureFileRef(specUrl);
  if (local) {
    const file = await getLocalFixtureFileBytes(local.fixtureId, local.fileId);
    const bytes = Buffer.from(file.bytes);
    if (!isPdfBytes(bytes)) {
      return { error: "Spec sheet preview requires a PDF source.", status: 415 };
    }
    return { bytes };
  }

  const context = localProjectContextFileRef(specUrl);
  if (context) {
    const { bytes } = await getLocalProjectContextFileBytes(context.documentId, context.fileId);
    if (!isPdfBytes(bytes)) {
      return { error: "Spec sheet preview requires a PDF source.", status: 415 };
    }
    return { bytes };
  }

  const safe = normalizeWeEfSpecSheetPdfUrl(safeHttpsUrl(specUrl) ?? specUrl);
  if (!safe) {
    return { error: "Invalid spec sheet url.", status: 400 };
  }

  const fetched = await fetchDocumentWithCap(safe);
  if (fetched.kind !== "pdf") {
    return { error: "Spec sheet preview requires a PDF source.", status: 415 };
  }
  return { bytes: fetched.bytes };
}

function localFixtureFileRef(raw: string): { fixtureId: string; fileId: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(raw, "http://takeoff.local");
  } catch {
    return null;
  }
  if (parsed.origin !== "http://takeoff.local") return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (
    parts.length !== 6 ||
    parts[0] !== "api" ||
    parts[1] !== "fixture-intake" ||
    parts[2] !== "fixtures" ||
    parts[4] !== "files"
  ) {
    return null;
  }
  return {
    fixtureId: decodeURIComponent(parts[3] ?? ""),
    fileId: decodeURIComponent(parts[5] ?? ""),
  };
}

function localProjectContextFileRef(
  raw: string
): { documentId: string; fileId: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(raw, "http://takeoff.local");
  } catch {
    return null;
  }
  if (parsed.origin !== "http://takeoff.local") return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (
    parts.length !== 6 ||
    parts[0] !== "api" ||
    parts[1] !== "fixture-intake" ||
    parts[2] !== "documents" ||
    parts[4] !== "context"
  ) {
    return null;
  }

  return {
    documentId: decodeURIComponent(parts[3] ?? ""),
    fileId: decodeURIComponent(parts[5] ?? ""),
  };
}

function isPdfBytes(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-";
}
