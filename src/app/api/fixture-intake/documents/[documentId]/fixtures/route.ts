import { fetchFixtureIntake, proxyJson } from "@/lib/fixture-intake/proxy";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;
  return proxyJson(
    await fetchFixtureIntake(`/documents/${encodeURIComponent(documentId)}/fixtures`)
  );
}

