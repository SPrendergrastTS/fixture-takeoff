import { fetchFixtureIntake, proxyJson } from "@/lib/fixture-intake/proxy";

export async function POST(
  _req: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  try {
    const { fixtureId } = await context.params;
    return proxyJson(
      await fetchFixtureIntake(`/fixtures/${encodeURIComponent(fixtureId)}/approve-for-search`, {
        method: "POST",
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";

    return Response.json(
      { error: `Could not approve fixture. ${message}` },
      { status: 500 }
    );
  }
}
