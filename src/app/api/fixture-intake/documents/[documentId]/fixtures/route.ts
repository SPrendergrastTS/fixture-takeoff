import {
  getLocalIntakeDocumentResult,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;
  try {
    const result = await getLocalIntakeDocumentResult(documentId);
    return Response.json(result.fixtures);
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not load fixtures.";
    return Response.json({ error: message }, { status: 500 });
  }
}

