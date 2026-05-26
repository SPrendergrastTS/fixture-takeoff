import { NextResponse } from "next/server";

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
    const png = await renderProductPagePreviewPng({
      url: safe,
      size: size === "large" ? "large" : "default",
    });

    return new NextResponse(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to render product page preview.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
