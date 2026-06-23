import { z } from "zod";

import {
  LocalIntakeError,
  updateLocalModelConfiguratorSelections,
} from "@/lib/services/fixture-intake-local/intake-api.service";

const configuratorSelectionsSchema = z.object({
  clearSegments: z.array(z.string().trim().min(1)).optional(),
  selections: z.record(z.string(), z.string().nullable().optional()).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  const { fixtureId } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = configuratorSelectionsSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Provide configurator selections." }, { status: 400 });
  }

  const selections = normalizeSelections(parsed.data.selections ?? {});

  try {
    return Response.json(
      await updateLocalModelConfiguratorSelections({
        fixtureId,
        selections,
        clearSegments: parsed.data.clearSegments,
      })
    );
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Configurator update failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}

function normalizeSelections(
  selections: Record<string, string | null | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [segment, value] of Object.entries(selections)) {
    const key = segment.trim();
    const selected = value?.trim();
    if (key && selected) out[key] = selected;
  }
  return out;
}
