import { NextResponse } from "next/server";

import { fetchFixtureIntake, proxyJson } from "@/lib/fixture-intake/proxy";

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

  const upstream = new FormData();
  upstream.append("file", file, file.name);
  return proxyJson(await fetchFixtureIntake("/documents/upload", { method: "POST", body: upstream }));
}

