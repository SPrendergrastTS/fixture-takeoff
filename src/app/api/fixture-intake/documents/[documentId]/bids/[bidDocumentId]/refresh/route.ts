import { NextResponse } from "next/server";

import { bidUploadFilesFromFormData } from "@/lib/fixture-intake/bid-upload-server";
import {
  startFixtureIntakeRun,
} from "@/lib/services/fixture-intake-local/intake-run-orchestrator.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";

export async function POST(
  req: Request,
  context: { params: Promise<{ documentId: string; bidDocumentId: string }> }
) {
  const { documentId, bidDocumentId } = await context.params;

  try {
    const input = await refreshInputFromRequest(req);
    const started = await startFixtureIntakeRun({
      targetKind: "bid",
      mode: "refresh",
      projectDocumentId: documentId,
      bidDocumentId,
      files: input.files,
      resolveOem: input.resolveOem,
    });
    return NextResponse.json(
      { run: started.run, document: started.document },
      { status: 202 }
    );
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not refresh bid.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function refreshInputFromRequest(req: Request): Promise<{
  files: File[];
  resolveOem: boolean;
}> {
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData();
    return {
      files: await bidUploadFilesFromFormData(formData),
      resolveOem: resolveOemFromFormData(formData),
    };
  }
  const body = await req.json().catch(() => null);
  return {
    files: [],
    resolveOem: resolveOemFromJson(body),
  };
}

function resolveOemFromFormData(formData: FormData): boolean {
  const raw = formData.get("resolveOem");
  if (typeof raw !== "string") return true;
  return !["0", "false", "no"].includes(raw.trim().toLowerCase());
}

function resolveOemFromJson(body: unknown): boolean {
  if (!body || typeof body !== "object" || !("resolveOem" in body)) return true;
  return (body as { resolveOem?: unknown }).resolveOem !== false;
}
