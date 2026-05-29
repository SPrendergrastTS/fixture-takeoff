import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";
import { fixtureProductName } from "@/lib/services/spec-searcher/fixture-intake-context";
import { sanitizeFixtureIdentifier } from "@/schemas/fixtureSchedule";
import {
  buildOemSiteRestrictedQueries,
  buildWebSpecSearchQueries,
  modelNumberSearchPrefixes,
} from "@/lib/services/spec-searcher/spec-search-query-builder";

export function planSearchQueries(input: {
  fixture: SpecSearchInput;
  manufacturerDomain?: string | null;
  manufacturer?: string | null;
}): string[] {
  const queries = new Set<string>();
  const mfr =
    input.manufacturer?.trim() ??
    input.fixture.manufacturerNormalized ??
    input.fixture.manufacturerRaw ??
    "";
  const rawModel = input.fixture.modelNumberRaw ?? "";
  const model = sanitizeFixtureIdentifier(rawModel) ?? "";
  const productName = fixtureProductName(input.fixture);

  if (!mfr) return [];

  for (const query of buildWebSpecSearchQueries({ fixture: input.fixture, manufacturer: mfr })) {
    queries.add(query);
  }

  for (const query of buildOemSiteRestrictedQueries({
    manufacturerDomain: input.manufacturerDomain,
    model,
    productName,
  })) {
    queries.add(query);
  }

  for (const prefix of modelNumberSearchPrefixes(model)) {
    queries.add(`${mfr} ${prefix}`);
  }

  return [...queries].slice(0, 24);
}

/** @deprecated Prefer modelNumberSearchPrefixes from spec-search-query-builder. */
export function modelMutations(rawModel: string, cleanModel: string): string[] {
  void cleanModel;
  return modelNumberSearchPrefixes(rawModel);
}
