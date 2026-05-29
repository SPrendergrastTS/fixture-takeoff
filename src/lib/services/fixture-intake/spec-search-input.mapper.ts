import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type { FixtureContact, FixtureEvidence } from "@/lib/services/fixture-intake/types";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

function descriptionFromSeed(seed: FixtureSeed): string | undefined {
  const direct = seed.description?.trim();
  if (direct) return direct;

  for (const item of seed.sourceEvidence) {
    if (
      item.fieldName !== "productName" &&
      item.fieldName !== "scheduleDescription" &&
      item.fieldName !== "description"
    ) {
      continue;
    }
    const value = item.value?.trim() || item.rawText?.trim();
    if (value) return value;
  }

  return undefined;
}

/** Client-safe mapper — no spec searcher / Playwright imports. */
export function mapFixtureSeedToSpecSearchInput(seed: FixtureSeed): SpecSearchInput {
  return {
    fixtureId: seed.fixtureId,
    tag: seed.tag ?? undefined,
    manufacturerRaw: seed.manufacturerRaw ?? undefined,
    manufacturerNormalized: seed.manufacturerNormalized ?? undefined,
    modelNumberRaw: seed.modelNumberRaw ?? undefined,
    modelNumberCleanGuess: seed.modelNumberCleanGuess ?? undefined,
    description: descriptionFromSeed(seed),
    technicalAttributes: seed.technicalAttributes,
    contacts: seed.contacts as unknown as FixtureContact[],
    intakeEvidence: seed.sourceEvidence.map(
      (item): FixtureEvidence => ({
        field: item.fieldName,
        value: item.value ?? item.rawText,
        sourceFileId: item.id ?? seed.fixtureId,
        sourceFileName: item.sourceFile,
        pageNumber: item.page ?? undefined,
        sheetName: item.sheet ?? undefined,
        row: item.row ?? undefined,
        column: item.column ?? undefined,
        evidenceText: item.rawText,
        confidence: 0.8,
        ...(item.highlight
          ? {
              highlight: {
                x: item.highlight.x,
                y: item.highlight.y,
                width: item.highlight.width,
                height: item.highlight.height,
              },
            }
          : {}),
      })
    ),
    searchHints: seed.searchHints,
  };
}
