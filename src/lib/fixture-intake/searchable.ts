import type { FixtureSeed } from "@/lib/fixture-intake/types";

const BLOCKED_SEARCH_STATUSES = new Set([
  "missing_required_data",
  "conflicting_data",
]);

type FixtureSearchFields = Pick<
  FixtureSeed,
  "tag" | "manufacturerRaw" | "modelNumberRaw" | "description" | "status"
>;

export function isFixtureAiEnrichable(fixture: FixtureSearchFields): boolean {
  if (!fixture.tag?.trim()) return false;

  return Boolean(
    fixture.manufacturerRaw?.trim() ||
      fixture.modelNumberRaw?.trim() ||
      (fixture.description?.trim().length ?? 0) >= 12
  );
}

export function isFixtureSearchable(fixture: FixtureSearchFields): boolean {
  if (BLOCKED_SEARCH_STATUSES.has(fixture.status)) return false;
  return isFixtureAiEnrichable(fixture);
}

export function searchableFixtureIds(fixtures: FixtureSeed[]): string[] {
  return fixtures.filter(isFixtureSearchable).map((fixture) => fixture.fixtureId);
}
