import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type {
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";

const PRODUCT_FIELD_NAMES = ["product", "productName"];
const DESCRIPTION_FIELD_NAMES = ["description", "scheduleDescription"];

export function fixtureOemSearchIdentityChanged(
  before: FixtureSeed | null | undefined,
  after: FixtureSeed
): boolean {
  if (!before) return true;
  return fixtureOemSearchIdentityKey(before) !== fixtureOemSearchIdentityKey(after);
}

export function isReusableOemResolution(input: {
  fixture: FixtureSeed;
  specFind: SpecFindResult | null | undefined;
  modelConfigure: ResolvedFixture | null | undefined;
}): boolean {
  const { fixture, specFind, modelConfigure } = input;
  if (!specFind || !modelConfigure) return false;
  if (specFind.fixtureId !== fixture.fixtureId || modelConfigure.fixtureId !== fixture.fixtureId) {
    return false;
  }
  if (specFind.status === "not_found" || modelConfigure.status === "not_found") return false;
  if (!hasOemEvidence(specFind, modelConfigure)) return false;

  if (!sameRequiredValue(fixture.tag, modelConfigure.tag ?? specFind.tag)) return false;

  const manufacturer = fixtureManufacturer(fixture);
  const resultManufacturer = modelConfigure.manufacturer ?? specFind.manufacturer;
  if (manufacturer && resultManufacturer && !looseSame(manufacturer, resultManufacturer)) {
    return false;
  }

  const model = fixtureModel(fixture);
  const resultModel = modelConfigure.modelNumberRaw ?? modelConfigure.configuratorMirror?.modelNumberRaw;
  if (!sameRequiredValue(model, resultModel)) return false;

  return true;
}

function fixtureOemSearchIdentityKey(fixture: FixtureSeed): string {
  return [
    fixture.tag,
    fixtureManufacturer(fixture),
    fixtureModel(fixture),
    fixtureProduct(fixture),
    fixtureDescription(fixture),
  ]
    .map(normalizeValue)
    .join("|");
}

function fixtureManufacturer(fixture: FixtureSeed): string {
  return fixture.manufacturerNormalized ?? fixture.manufacturerRaw ?? "";
}

function fixtureModel(fixture: FixtureSeed): string {
  return fixture.modelNumberRaw ?? fixture.modelNumberCleanGuess ?? "";
}

function fixtureProduct(fixture: FixtureSeed): string {
  return fieldValue(fixture, PRODUCT_FIELD_NAMES);
}

function fixtureDescription(fixture: FixtureSeed): string {
  return fixture.description ?? fieldValue(fixture, DESCRIPTION_FIELD_NAMES);
}

function fieldValue(fixture: FixtureSeed, fieldNames: readonly string[]): string {
  const wanted = new Set(fieldNames.map(normalizeFieldName));
  for (const key of fieldNames) {
    const value = fixture.technicalAttributes?.[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  for (const evidence of fixture.sourceEvidence ?? []) {
    if (!wanted.has(normalizeFieldName(evidence.fieldName))) continue;
    const value = evidence.value?.trim();
    if (value) return value;
  }
  return "";
}

function hasOemEvidence(
  specFind: SpecFindResult,
  modelConfigure: ResolvedFixture
): boolean {
  return Boolean(
    specFind.savedSpecSheetUrl?.trim() ||
      specFind.specSheetUrl?.trim() ||
      specFind.productPageUrl?.trim() ||
      modelConfigure.specSheetUrl?.trim() ||
      modelConfigure.productPageUrl?.trim()
  );
}

function sameRequiredValue(current: string | null | undefined, cached: string | null | undefined): boolean {
  const a = normalizeValue(current);
  const b = normalizeValue(cached);
  if (!a && !b) return true;
  return a === b;
}

function looseSame(a: string, b: string): boolean {
  const left = normalizeValue(a);
  const right = normalizeValue(b);
  if (!left || !right) return true;
  return left === right || left.includes(right) || right.includes(left);
}

function normalizeFieldName(value: string): string {
  return normalizeValue(value).replace(/[^a-z0-9]/g, "");
}

function normalizeValue(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
