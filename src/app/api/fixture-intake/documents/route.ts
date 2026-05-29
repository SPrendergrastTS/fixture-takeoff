import { fetchFixtureIntake, isRemoteFixtureIntakeConfigured, proxyJson } from "@/lib/fixture-intake/proxy";
import { listLocalIntakeDocuments } from "@/lib/services/fixture-intake-local/intake-api.service";

export async function GET() {
  if (!isRemoteFixtureIntakeConfigured()) {
    return Response.json(await listLocalIntakeDocuments());
  }
  return proxyJson(await fetchFixtureIntake("/documents"));
}
