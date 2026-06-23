import {
  approveLocalIntakeFixture,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function POST(
  _req: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  try {
    const { fixtureId } = await context.params;

    try {
      return Response.json(await approveLocalIntakeFixture(fixtureId));
    } catch (error) {
      if (error instanceof LocalIntakeError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    return Response.json({ error: `Could not approve fixture. ${message}` }, { status: 500 });
  }
}
