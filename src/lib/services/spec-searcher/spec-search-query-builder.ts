import {
  catalogSearchQueryVariants,
  scheduleOrderCodeSegments,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { primaryOemManufacturerName } from "@/lib/services/spec-searcher/manufacturer-resolver";
import { fixtureProductName } from "@/lib/services/spec-searcher/fixture-intake-context";
import { sanitizeFixtureIdentifier } from "@/schemas/fixtureSchedule";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

function effectiveScheduleModel(rawModel: string | null | undefined): string {
  return sanitizeFixtureIdentifier(rawModel ?? "") ?? "";
}

/** First portion of a schedule model for search (139-2512→139, 77416M12→77416, 4531…→4531). */
export function modelNumberSearchPrefixes(rawModel: string): string[] {
  const raw = rawModel.trim();
  if (!raw) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed || trimmed.length < 2) return;
    const key = trimmed.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  add(raw);

  const dashFirst = scheduleOrderCodeSegments(raw)[0];
  if (dashFirst) add(dashFirst);

  const spaceFirst = raw.split(/\s+/)[0];
  if (spaceFirst) add(spaceFirst);

  const compact = raw.replace(/[\s\-_./|\\]+/g, "");
  const digitLead = /^(\d{3,})/.exec(compact)?.[1];
  if (digitLead) add(digitLead);

  const alphaNumLead = /^(\d{3,}[A-Za-z]{0,3})/.exec(compact)?.[1];
  if (alphaNumLead && alphaNumLead !== digitLead) add(alphaNumLead);

  for (const variant of catalogSearchQueryVariants(raw).slice(0, 4)) add(variant);

  return out.slice(0, 8);
}

/** Pairwise and triple combinations of manufacturer, product, spec, pdf. */
export function combinatorialSpecPdfQueries(manufacturer: string, productName?: string | null): string[] {
  const mfr = manufacturer.trim();
  if (!mfr) return [];

  const terms = [mfr, productName?.trim(), "spec", "pdf"].filter(
    (term): term is string => Boolean(term && term.length > 0)
  );

  const out = new Set<string>();
  for (let i = 0; i < terms.length; i++) {
    for (let j = i + 1; j < terms.length; j++) {
      out.add(`${terms[i]} ${terms[j]}`);
      for (let k = j + 1; k < terms.length; k++) {
        out.add(`${terms[i]} ${terms[j]} ${terms[k]}`);
      }
    }
  }
  return [...out];
}

/** Open-web queries: manufacturer + product/spec/pdf combos + model prefixes. */
export function buildWebSpecSearchQueries(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
}): string[] {
  const ordered: string[] = [];
  const out = new Set<string>();
  const add = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || out.has(trimmed)) return;
    out.add(trimmed);
    ordered.push(trimmed);
  };

  const mfr = primaryOemManufacturerName(input.manufacturer).trim() || input.manufacturer.trim();
  const model = effectiveScheduleModel(input.fixture.modelNumberRaw);
  const product = fixtureProductName(input.fixture);

  if (product) {
    add(`${mfr} ${product}`);
    add(`${mfr} ${product} spec sheet`);
    add(`${mfr} ${product} datasheet pdf`);
  }

  for (const query of combinatorialSpecPdfQueries(mfr, product)) {
    add(query);
  }

  for (const prefix of modelNumberSearchPrefixes(model)) {
    add(`${mfr} ${prefix} spec pdf`);
    add(`${mfr} ${prefix} spec sheet pdf`);
    add(`"${mfr}" "${prefix}" pdf`);
    if (product) {
      add(`${mfr} ${product} ${prefix} pdf`);
    }
  }

  for (const hint of input.fixture.searchHints ?? []) {
    if (hint.trim()) add(hint.trim());
  }

  return ordered.slice(0, 20);
}

/**
 * site: queries — model number (full + prefixes) and product name only.
 * Never search manufacturer name alone on the OEM domain.
 */
export function buildOemSiteRestrictedQueries(input: {
  manufacturerDomain?: string | null;
  model?: string | null;
  productName?: string | null;
}): string[] {
  const domain = input.manufacturerDomain?.replace(/^www\./, "").toLowerCase();
  if (!domain) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  const model = input.model?.trim() ?? "";
  const product = input.productName?.trim() ?? "";

  if (product) {
    add(`site:${domain} "${product}"`);
    add(`site:${domain} ${product} filetype:pdf`);
    add(`site:${domain} ${product} spec sheet pdf`);
  }

  for (const prefix of modelNumberSearchPrefixes(model)) {
    add(`site:${domain} "${prefix}"`);
    add(`site:${domain} ${prefix} filetype:pdf`);
    add(`site:${domain} ${prefix} spec sheet pdf`);
  }

  return out.slice(0, 12);
}

/** Intake batch queries — web combos + site-restricted model/product only. */
export function buildIntakeDrivenSearchQueries(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
}): string[] {
  const out = new Set<string>();
  const mfr = input.manufacturer.trim();
  const domain = input.manufacturerDomain?.replace(/^www\./, "").toLowerCase();
  const model = effectiveScheduleModel(input.fixture.modelNumberRaw);
  const product = fixtureProductName(input.fixture);

  for (const query of buildWebSpecSearchQueries(input)) out.add(query);
  for (const query of buildOemSiteRestrictedQueries({
    manufacturerDomain: domain,
    model,
    productName: product,
  })) {
    out.add(query);
  }

  if (domain?.includes("we-ef") || /we-ef|we ef/i.test(mfr)) {
    if (product) out.add(`site:api.we-ef.com "${product}" filetype:pdf`);
    if (model) out.add(`site:api.we-ef.com "${model}" pdf`);
  }

  if ((domain === "lightprojects.co.uk" || domain === "designlightprojects.co.uk") && model) {
    const compact = model.replace(/[\s\-_]+/g, "").toLowerCase();
    if (compact.length >= 8) out.add(`site:${domain} ${compact.slice(0, 12)} pdf`);
  }

  return [...out].slice(0, 16);
}
