import { NextResponse } from "next/server";

import {
  getIntakeRunStatus,
} from "@/lib/services/fixture-intake-local/intake-run-orchestrator.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ runId: string }> }
) {
  const { runId } = await context.params;

  try {
    return Response.json(await getIntakeRunStatus(runId));
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not load intake run.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
