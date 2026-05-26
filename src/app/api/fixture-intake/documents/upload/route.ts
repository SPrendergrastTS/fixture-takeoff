import { NextResponse } from "next/server";

import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import {
  uploadLocalIntakeDocument,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function POST(req: Request) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Upload payload could not be read." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "PDF or Excel file is required." }, { status: 400 });
  }

  const projectNameRaw = formData.get("projectName");
  const projectName =
    typeof projectNameRaw === "string" && projectNameRaw.trim()
      ? projectNameRaw.trim()
      : null;

  if (!isRemoteFixtureIntakeConfigured()) {
    try {
      return NextResponse.json(await uploadLocalIntakeDocument(file, { projectName }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload failed.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  const upstream = new FormData();
  upstream.append("file", file, file.name);
  if (projectName) upstream.append("projectName", projectName);
  return proxyJson(await fetchFixtureIntake("/documents/upload", { method: "POST", body: upstream }));
}
