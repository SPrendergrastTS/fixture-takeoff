import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import {
  LocalIntakeError,
  updateLocalIntakeFixtureCanonicalFields,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import { canonicalScheduleFieldSchema } from "@/schemas/fixtureScheduleColumns";
import { z } from "zod";

const patchCanonicalFieldsSchema = z.object({
  fields: z.array(canonicalScheduleFieldSchema).min(1),
  page: z.number().int().positive().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  try {
    const { fixtureId } = await context.params;
    const body = patchCanonicalFieldsSchema.parse(await req.json());

    if (!isRemoteFixtureIntakeConfigured()) {
      try {
        return Response.json(
          await updateLocalIntakeFixtureCanonicalFields(fixtureId, body.fields, body.page)
        );
      } catch (error) {
        if (error instanceof LocalIntakeError) {
          return Response.json({ error: error.message }, { status: error.status });
        }
        throw error;
      }
    }

    return proxyJson(
      await fetchFixtureIntake(
        `/fixtures/${encodeURIComponent(fixtureId)}/canonical-fields`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      )
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.flatten() }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Unknown error.";
    return Response.json({ error: `Could not update fixture fields. ${message}` }, { status: 500 });
  }
}
