import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { encodeFixtureIdForUrl } from "@/lib/fixture-intake/fixture-paths";
import {
  isModelLikeDescription,
  modelPrefixHintForFixtureSeed,
  type FixtureModelPrefixHint,
} from "@/lib/fixture-intake/model-prefix-hints";
import type { FixtureContact, FixtureEvidence } from "@/lib/services/fixture-intake/types";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

function descriptionFromSeed(seed: FixtureSeed): string | undefined {
  const hint = modelPrefixHintForFixtureSeed(seed);
  const candidates = [
    ...evidenceValues(seed, ["productName", "product"]),
    ...evidenceValues(seed, ["scheduleDescription"]),
    ...evidenceValues(seed, ["description"]),
    seed.description,
    hint?.productName,
  ];

  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (!value || isSeedModelLikeDescription(seed, value)) continue;
    return value;
  }

  return undefined;
}

function evidenceValues(seed: FixtureSeed, fieldNames: string[]): string[] {
  const matches = new Set(fieldNames.map(normalizeEvidenceFieldName));
  return seed.sourceEvidence
    .filter((item) => matches.has(normalizeEvidenceFieldName(item.fieldName)))
    .map((item) => item.value?.trim() || item.rawText?.trim() || "")
    .filter(Boolean);
}

function normalizeEvidenceFieldName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function modelCandidates(seed: FixtureSeed): string[] {
  return [seed.modelNumberRaw, seed.modelNumberCleanGuess].filter(
    (value): value is string => Boolean(value?.trim())
  );
}

function isSeedModelLikeDescription(seed: FixtureSeed, value: string): boolean {
  return modelCandidates(seed).some((model) => isModelLikeDescription(value, model));
}

function isSearchDescriptionField(fieldName: string): boolean {
  return new Set(["productname", "product", "scheduledescription", "description"]).has(
    normalizeEvidenceFieldName(fieldName)
  );
}

function mapSourceEvidence(
  seed: FixtureSeed,
  hint: FixtureModelPrefixHint | null
): FixtureEvidence[] {
  const evidence = seed.sourceEvidence
    .filter((item) => {
      const value = item.value?.trim() || item.rawText?.trim() || "";
      return !isSearchDescriptionField(item.fieldName) || !isSeedModelLikeDescription(seed, value);
    })
    .map(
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
      })
    );

  if (!hint) return evidence;

  const hasManufacturerEvidence = evidence.some((item) =>
    ["manufacturer", "manufacturerraw"].includes(normalizeEvidenceFieldName(item.field))
  );
  const hasProductEvidence = evidence.some((item) =>
    ["product", "productname"].includes(normalizeEvidenceFieldName(item.field))
  );

  if (!hasManufacturerEvidence) {
    evidence.push(modelPrefixEvidence(seed, "manufacturerRaw", hint.manufacturer, hint));
  }
  if (!hasProductEvidence) {
    evidence.push(modelPrefixEvidence(seed, "productName", hint.productName, hint));
  }

  return evidence;
}

function modelPrefixEvidence(
  seed: FixtureSeed,
  field: string,
  value: string,
  hint: FixtureModelPrefixHint
): FixtureEvidence {
  return {
    field,
    value,
    sourceFileId: seed.fixtureId,
    sourceFileName: "model-prefix-hints",
    evidenceText: `${hint.source}: ${value}`,
    confidence: 0.72,
  };
}

function trimmedOrUndefined(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function sourceProductImageUrl(seed: FixtureSeed): string | undefined {
  const fileId = seed.scheduleProductImageFileId?.trim();
  if (!fileId) return undefined;
  return `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(
    seed.fixtureId
  )}/files/${encodeURIComponent(fileId)}?inline=1`;
}

/** Client-safe mapper: no spec searcher / Playwright imports. */
export function mapFixtureSeedToSpecSearchInput(seed: FixtureSeed): SpecSearchInput {
  const hint = modelPrefixHintForFixtureSeed(seed);
  const manufacturerRaw = trimmedOrUndefined(seed.manufacturerRaw) ?? hint?.manufacturer;
  const manufacturerNormalized =
    trimmedOrUndefined(seed.manufacturerNormalized) ?? manufacturerRaw;

  return {
    fixtureId: seed.fixtureId,
    tag: seed.tag ?? undefined,
    manufacturerRaw,
    manufacturerNormalized,
    modelNumberRaw: seed.modelNumberRaw ?? undefined,
    modelNumberCleanGuess: seed.modelNumberCleanGuess ?? undefined,
    description: descriptionFromSeed(seed),
    productImageUrl: sourceProductImageUrl(seed),
    technicalAttributes: seed.technicalAttributes,
    contacts: seed.contacts as unknown as FixtureContact[],
    intakeEvidence: mapSourceEvidence(seed, hint),
    searchHints: seed.searchHints,
  };
}
