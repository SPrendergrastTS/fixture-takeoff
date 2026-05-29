import { NextResponse } from "next/server";

import { readManufacturerUrlHeadless } from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  normalizeWeEfSpecSheetPdfUrl,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";

async function fetchSpecSheetPdfBytes(url: string): Promise<Buffer | null> {
  const fetched = await fetchDocumentWithCap(url);
  if (fetched.kind === "pdf") {
    return fetched.bytes;
  }

  const host = hostnameFromUrl(url);
  if (!host || (fetched.kind !== "blocked" && fetched.kind !== "error")) {
    return null;
  }

  const headless = await readManufacturerUrlHeadless({
    url,
    allowedDomains: [host],
  });
  if (headless.kind === "pdf" && headless.bytes?.length) {
    return Buffer.from(headless.bytes);
  }

  return null;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const specUrl = url.searchParams.get("url");

  if (!specUrl) {
    return NextResponse.json({ error: "Missing spec sheet url." }, { status: 400 });
  }

  const safe = normalizeWeEfSpecSheetPdfUrl(safeHttpsUrl(specUrl) ?? specUrl);
  if (!safe) {
    return NextResponse.json({ error: "Invalid spec sheet url." }, { status: 400 });
  }

  try {
    const bytes = await fetchSpecSheetPdfBytes(safe);
    if (!bytes?.length) {
      return NextResponse.json({ error: "Could not fetch spec sheet PDF." }, { status: 502 });
    }

    const fileName =
      safe
        .split("/")
        .pop()
        ?.replace(/\?.*$/, "")
        .replace(/[^\w.-]+/g, "_") || "spec-sheet.pdf";

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${fileName}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to download spec sheet.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
