import {
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import {
  startFixtureIntakeRun,
} from "@/lib/services/fixture-intake-local/intake-run-orchestrator.service";

export async function POST(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    const result = await startFixtureIntakeRun(
      {
        targetKind: "project",
        mode: "refresh",
        projectDocumentId: documentId,
        resolveOem: true,
      },
      { awaitCompletion: true }
    );
    if (result.payload?.kind !== "project") {
      throw new Error("Project extraction did not return a project payload.");
    }
    return Response.json({
      ...result.payload.extraction,
      runId: result.run.id,
    });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Extraction failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}
