import { lookupKnownManufacturerDomain } from "@/lib/services/fixtureManufacturerWeb.service";
import type {
  DocumentClassification,
  ExtractedDocumentFileContext,
  FixtureCandidate,
  FixtureContact,
  FixtureHandoffPackage,
} from "@/lib/services/fixture-intake/types";

export function buildFixtureHandoffPackage(input: {
  projectId?: string;
  sourceDocuments: DocumentClassification[];
  extractedFileContexts?: ExtractedDocumentFileContext[];
  fixtures: FixtureCandidate[];
  globalContacts: FixtureContact[];
  warnings: string[];
}): FixtureHandoffPackage {
  const fixtures = input.fixtures.map((fixture) => ({
    ...fixture,
    searchHints: buildSearchHints(fixture),
  }));

  const manufacturerDomainHints = collectDomainHints(fixtures, input.globalContacts);
  const readyCount = fixtures.filter((f) => f.status === "ready_for_search").length;
  const needsReviewCount = fixtures.length - readyCount;

  return {
    projectId: input.projectId,
    sourceDocuments: input.sourceDocuments,
    extractedFileContexts: input.extractedFileContexts ?? [],
    fixtures,
    globalContacts: input.globalContacts,
    manufacturerDomainHints,
    extractionSummary: {
      fileCount: input.sourceDocuments.length,
      fixtureCount: fixtures.length,
      readyCount,
      needsReviewCount,
    },
    warnings: input.warnings,
    needsReview: needsReviewCount > 0,
  };
}

function buildSearchHints(fixture: FixtureCandidate): string[] {
  const hints = new Set<string>();
  const mfr = fixture.manufacturerNormalized ?? fixture.manufacturerRaw;
  const model = fixture.modelNumberRaw;
  const clean = fixture.modelNumberCleanGuess;

  if (mfr && model) hints.add(`${mfr} ${model}`);
  if (mfr && clean && clean !== model) hints.add(`${mfr} ${clean}`);
  if (fixture.description && mfr) hints.add(`${mfr} ${fixture.description}`);
  if (fixture.description) hints.add(fixture.description);

  const attrs = fixture.technicalAttributes;
  const attrParts = [attrs.size, attrs.colorTemp, attrs.mounting, attrs.voltage]
    .filter(Boolean)
    .join(" ");
  if (mfr && attrParts) hints.add(`${mfr} ${attrParts}`);

  if (mfr) {
    const domain = lookupKnownManufacturerDomain(mfr);
    if (domain) hints.add(`${mfr} site:${domain} spec sheet PDF`);
  }

  return [...hints].slice(0, 8);
}

function collectDomainHints(
  fixtures: FixtureCandidate[],
  contacts: FixtureContact[]
): string[] {
  const domains = new Set<string>();
  for (const contact of contacts) {
    if (contact.domain && contact.roleGuess === "manufacturer") {
      domains.add(contact.domain);
    }
  }
  for (const fixture of fixtures) {
    const mfr = fixture.manufacturerNormalized ?? fixture.manufacturerRaw;
    if (!mfr) continue;
    const known = lookupKnownManufacturerDomain(mfr);
    if (known) domains.add(known);
  }
  return [...domains];
}
