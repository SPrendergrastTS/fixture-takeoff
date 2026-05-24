import { NextResponse } from "next/server";

import { requireUserId } from "@/lib/auth/requireUser";
import { createDrawingUploadFromPdf } from "@/lib/services/drawingUpload.service";

/**
 * Multipart upload for large architectural PDFs. Route handlers are not subject to the
 * Server Actions 1MB default body limit, so files up to MAX_DRAWING_PDF_BYTES are accepted here.
 */
export async function POST(req: Request) {
  const authz = await requireUserId();
  if (!authz.ok) {
    return NextResponse.json(
      { ok: false, error: authz.error, code: authz.code },
      { status: 401 }
    );
  }
  const userId = authz.userId;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch (e) {
    const detail = e instanceof Error ? e.message : "request body could not be parsed";
    return NextResponse.json(
      {
        ok: false,
        error: `Upload payload could not be read (${detail}). Large PDFs require proxyClientMaxBodySize in next.config.`,
      },
      { status: 400 }
    );
  }

  const label = String(formData.get("label") ?? "").trim() || null;
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ ok: false, error: "PDF file is required." }, { status: 400 });
  }

  try {
    const result = await createDrawingUploadFromPdf({
      file,
      userId,
      label,
    });
    return NextResponse.json({
      ok: true,
      drawingUploadId: result.drawingUploadId,
      extractionRunId: result.extractionRunId,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Upload failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
