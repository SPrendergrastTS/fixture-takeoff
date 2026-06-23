import { NextResponse } from "next/server";

import {
  fetchSpecSheetPdfBytes,
  normalizeSpecSheetPdfUrl,
  specSheetFileNameFromUrl,
} from "@/lib/services/fixture-intake/spec-sheet-pdf.service";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const specUrl = url.searchParams.get("url");

  if (!specUrl) {
    return NextResponse.json({ error: "Missing spec sheet url." }, { status: 400 });
  }

  const safe = normalizeSpecSheetPdfUrl(specUrl);
  if (!safe) {
    return NextResponse.json({ error: "Invalid spec sheet url." }, { status: 400 });
  }

  try {
    const bytes = await fetchSpecSheetPdfBytes(safe);
    if (!bytes?.length) {
      return NextResponse.json({ error: "Could not fetch spec sheet PDF." }, { status: 502 });
    }

    const fileName = specSheetFileNameFromUrl(safe);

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
