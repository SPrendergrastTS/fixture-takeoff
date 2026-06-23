import { NextResponse } from "next/server";

import { bidUploadFilesFromFormData } from "@/lib/fixture-intake/bid-upload-server";
import {
  startFixtureIntakeRun,
} from "@/lib/services/fixture-intake-local/intake-run-orchestrator.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";

export async function POST(req: Request) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Upload payload could not be read." }, { status: 400 });
  }

  const files = await bidUploadFilesFromFormData(formData);
  if (files.length === 0) {
    return NextResponse.json({ error: "At least one project file is required." }, { status: 400 });
  }

  const projectNameRaw = formData.get("projectName");
  const projectName =
    typeof projectNameRaw === "string" && projectNameRaw.trim()
      ? projectNameRaw.trim()
      : null;

  try {
    const resolveOem = resolveOemFromFormData(formData);
    const started = await startFixtureIntakeRun({
      targetKind: "project",
      mode: "intake",
      files,
      projectName,
      resolveOem,
    });
    return NextResponse.json({
      ...started.document,
      runId: started.run.id,
      processingState: started.run.status,
    });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Upload failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function resolveOemFromFormData(formData: FormData): boolean {
  const raw = formData.get("resolveOem");
  if (typeof raw !== "string") return true;
  return !["0", "false", "no"].includes(raw.trim().toLowerCase());
}
