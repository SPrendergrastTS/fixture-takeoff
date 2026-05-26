import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import {
  extractLocalIntakeDocument,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function POST(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  if (!isRemoteFixtureIntakeConfigured()) {
    try {
      return Response.json(await extractLocalIntakeDocument(documentId));
    } catch (error) {
      if (error instanceof LocalIntakeError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      const message = error instanceof Error ? error.message : "Extraction failed.";
      return Response.json({ error: message }, { status: 500 });
    }
  }

  return proxyJson(
    await fetchFixtureIntake(`/documents/${encodeURIComponent(documentId)}/extract`, {
      method: "POST",
    })
  );
}
