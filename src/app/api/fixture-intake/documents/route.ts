import { fetchFixtureIntake, proxyJson } from "@/lib/fixture-intake/proxy";

export async function GET() {
  return proxyJson(await fetchFixtureIntake("/documents"));
}
