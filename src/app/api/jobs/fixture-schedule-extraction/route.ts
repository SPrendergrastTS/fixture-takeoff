import { NextResponse } from "next/server";

import { processFixtureScheduleExtractionRun } from "@/lib/services/fixtureScheduleExtraction.service";
import { ensureOpenAiApiKeyAvailable } from "@/lib/env";

/**
 * Fallback when `after()` from `next/server` is unavailable: POST with
 * `Authorization: Bearer <FIXTURE_SCHEDULE_JOB_SECRET>` and JSON `{ "runId": "…" }`.
 */
export async function POST(req: Request) {
  const secret = process.env.FIXTURE_SCHEDULE_JOB_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "Fixture schedule job endpoint is not configured." },
      { status: 503 }
    );
  }

  const auth = req.headers.get("authorization")?.trim() ?? "";
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const runId =
    typeof body === "object" &&
    body !== null &&
    "runId" in body &&
    typeof (body as { runId: unknown }).runId === "string"
      ? (body as { runId: string }).runId.trim()
      : "";

  if (!runId) {
    return NextResponse.json({ ok: false, error: "Missing runId." }, { status: 400 });
  }

  await ensureOpenAiApiKeyAvailable();
  void processFixtureScheduleExtractionRun(runId);
  return NextResponse.json({ ok: true, accepted: true });
}
