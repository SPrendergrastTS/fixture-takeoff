import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import {
  listLocalAgentResultsForDocument,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  try {
    const { documentId } = await context.params;

    if (!isRemoteFixtureIntakeConfigured()) {
      try {
        return Response.json(await listLocalAgentResultsForDocument(documentId));
      } catch (error) {
        if (error instanceof LocalIntakeError) {
          return Response.json({ error: error.message }, { status: error.status });
        }
        throw error;
      }
    }

    return proxyJson(
      await fetchFixtureIntake(
        `/documents/${encodeURIComponent(documentId)}/agent-results`
      )
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    return Response.json({ error: `Could not load agent results. ${message}` }, { status: 500 });
  }
}
