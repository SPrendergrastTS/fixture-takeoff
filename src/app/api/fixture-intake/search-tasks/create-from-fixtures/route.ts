import { fetchFixtureIntake, proxyJson } from "@/lib/fixture-intake/proxy";

export async function POST(req: Request) {
  try {
    const body = await req.text();
    return proxyJson(
      await fetchFixtureIntake("/search-tasks/create-from-fixtures", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";

    return Response.json(
      { error: `Could not create search tasks. ${message}` },
      { status: 500 }
    );
  }
}
