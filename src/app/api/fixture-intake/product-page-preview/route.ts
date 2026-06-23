import { NextResponse } from "next/server";

import { getCachedPreviewBytes } from "@/lib/fixture-intake/preview-response-cache";
import { renderProductPagePreviewPng } from "@/lib/services/fixture-intake/product-page-preview.service";
import { safeHttpsUrl } from "@/lib/services/fixtureManufacturerWeb.service";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const productUrl = url.searchParams.get("url");
  const size = url.searchParams.get("size");

  if (!productUrl) {
    return NextResponse.json({ error: "Missing product page url." }, { status: 400 });
  }

  const safe = safeHttpsUrl(productUrl);
  if (!safe) {
    return NextResponse.json({ error: "Invalid product page url." }, { status: 400 });
  }

  try {
    const preview = await getCachedPreviewBytes(
      "fixture-intake:product-page-preview",
      url.searchParams.toString(),
      () =>
        renderProductPagePreviewPng({
          url: safe,
          size: size === "large" ? "large" : "default",
        }),
      { maxEntries: 48 }
    );

    return new NextResponse(new Uint8Array(preview.bytes), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
        "X-Preview-Cache": preview.cacheStatus,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to render product page preview.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
