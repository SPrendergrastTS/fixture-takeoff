import type { FixtureSeed } from "@/lib/fixture-intake/types";

const BLOCKED_SEARCH_STATUSES = new Set([
  "missing_required_data",
  "conflicting_data",
]);

export function isFixtureSearchable(
  fixture: Pick<
    FixtureSeed,
    "tag" | "manufacturerRaw" | "modelNumberRaw" | "description" | "status"
  >
): boolean {
  if (BLOCKED_SEARCH_STATUSES.has(fixture.status)) return false;
  if (!fixture.tag?.trim()) return false;

  return Boolean(
    fixture.manufacturerRaw?.trim() ||
      fixture.modelNumberRaw?.trim() ||
      (fixture.description?.trim().length ?? 0) >= 12
  );
}

export function searchableFixtureIds(fixtures: FixtureSeed[]): string[] {
  return fixtures.filter(isFixtureSearchable).map((fixture) => fixture.fixtureId);
}
