import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

export function planSearchQueries(input: {
  fixture: SpecSearchInput;
  manufacturerDomain?: string | null;
}): string[] {
  const queries = new Set<string>();
  const mfr = input.fixture.manufacturerNormalized ?? input.fixture.manufacturerRaw ?? "";
  const rawModel = input.fixture.modelNumberRaw ?? "";
  const cleanModel = input.fixture.modelNumberCleanGuess ?? "";
  const domain = input.manufacturerDomain?.replace(/^www\./, "");

  for (const hint of input.fixture.searchHints ?? []) {
    if (hint.trim()) queries.add(hint.trim());
  }

  if (mfr && rawModel) {
    queries.add(`"${mfr}" "${rawModel}"`);
    queries.add(`${mfr} ${rawModel} spec sheet PDF`);
    queries.add(`${mfr} ${rawModel} ordering guide`);
  }

  if (domain && rawModel) {
    queries.add(`site:${domain} "${rawModel}"`);
    queries.add(`site:${domain} ${rawModel} spec sheet PDF`);
    queries.add(`site:${domain} ${rawModel} ordering guide`);
  }

  for (const mutation of modelMutations(rawModel, cleanModel)) {
    if (mfr) queries.add(`${mfr} ${mutation}`);
    if (domain) queries.add(`site:${domain} ${mutation}`);
  }

  if (input.fixture.description && mfr) {
    queries.add(`${mfr} ${input.fixture.description} spec sheet`);
  }

  const attrs = input.fixture.technicalAttributes;
  if (mfr && attrs?.size) {
    queries.add(`${mfr} ${attrs.size} LED spec sheet`);
  }

  return [...queries].slice(0, 24);
}

/** Search-only mutations — never used as final model values without evidence. */
export function modelMutations(rawModel: string, cleanModel: string): string[] {
  const out = new Set<string>();
  const raw = rawModel.trim();
  if (!raw) return [];

  out.add(raw);
  out.add(raw.replace(/\s+/g, "-"));
  out.add(raw.replace(/-/g, " "));
  out.add(raw.replace(/([A-Za-z])(\d)/g, "$1 $2"));
  if (cleanModel && cleanModel !== raw) out.add(cleanModel);

  const parts = raw.split(/\s+/);
  if (parts.length > 2) {
    out.add(parts.slice(0, 2).join(" "));
    out.add(parts[0] ?? raw);
  }

  return [...out].filter(Boolean);
}
