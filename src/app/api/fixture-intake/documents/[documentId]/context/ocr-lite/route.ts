import { NextResponse } from "next/server";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";
import { runLiteOcrForLocalProjectContext } from "@/lib/services/fixture-intake-local/project-context.service";

export async function POST(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    await ensureOpenAiApiKeyAvailable();
    return Response.json(await runLiteOcrForLocalProjectContext(documentId));
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not run OCR.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
