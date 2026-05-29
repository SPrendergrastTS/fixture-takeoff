import { z } from "zod";

import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import {
  createLocalIntakeSearchTasks,
  LocalIntakeError,
} from "@/lib/services/fixture-intake-local/intake-api.service";

const createTasksSchema = z.object({
  fixtureIds: z.array(z.string().trim().min(1)).min(1).max(50),
});

export async function POST(req: Request) {
  try {
    const parsed = createTasksSchema.safeParse(await req.json());
    if (!parsed.success) {
      return Response.json(
        { error: "fixtureIds must be a non-empty array of fixture ids." },
        { status: 400 }
      );
    }

    if (!isRemoteFixtureIntakeConfigured()) {
      try {
        return Response.json(await createLocalIntakeSearchTasks(parsed.data.fixtureIds));
      } catch (error) {
        if (error instanceof LocalIntakeError) {
          return Response.json({ error: error.message }, { status: error.status });
        }
        throw error;
      }
    }

    return proxyJson(
      await fetchFixtureIntake("/search-tasks/create-from-fixtures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    return Response.json({ error: `Could not create search tasks. ${message}` }, { status: 500 });
  }
}
