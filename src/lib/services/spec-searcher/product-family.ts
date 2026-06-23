import { productFamilyNameFromPageTitle } from "@/lib/services/fixtureManufacturerWeb.service";
import type {
  FetchedSource,
  OrderingGuide,
  SpecEvidence,
  SpecSearchInput,
} from "@/lib/services/spec-searcher/types";

const KNOWN_FAMILY_CODE_RE =
  /\b(FLC\d{3}|FRC\d{3}|FPL\d{3}|FTB\d{3}|FSC\d{3}|FMC\d{3}|OPM\d+|BPRO\d+|CPX|EVO|WL\d+|LEDSTAR\d*)\b/i;

const GENERIC_FAMILY_LABELS = new Set(
  [
    "accessories",
    "catalog",
    "contact",
    "cut sheet",
    "datasheet",
    "downloads",
    "fixtures",
    "home",
    "lighting",
    "literature library",
    "model number",
    "not found",
    "page not found",
    "product",
    "product page",
    "product specification",
    "products",
    "resources",
    "spec sheet",
    "specification",
    "technical data",
  ].map((value) => value.toLowerCase())
);

export function resolveProductFamily(input: {
  existing?: string | null;
  guide?: OrderingGuide | null;
  fixture?: SpecSearchInput | null;
  source?: FetchedSource | null;
  evidence?: SpecEvidence[];
  productPageUrl?: string | null;
  manufacturer?: string | null;
  fallbackCandidates?: Array<string | null | undefined>;
}): string | undefined {
  const sourceText = input.source?.pdfText ?? input.source?.text;
  const candidates: Array<string | null | undefined> = [
    input.existing,
    input.guide?.productFamily,
    input.guide?.baseModel,
    ...evidenceFamilyCandidates(input.evidence ?? []),
    productFamilyNameFromPageTitle(input.source?.title, input.manufacturer),
    productFamilyFromProductPageUrl(input.productPageUrl, input.fixture?.modelNumberRaw),
    productFamilyFromProductPageUrl(input.source?.url, input.fixture?.modelNumberRaw),
    productFamilyNearModel(sourceText, input.fixture?.modelNumberRaw, input.manufacturer),
    ...fixtureFamilyCandidates(input.fixture),
    ...(input.fallbackCandidates ?? []),
  ];

  for (const candidate of candidates) {
    const cleaned = cleanProductFamilyCandidate(candidate, {
      manufacturer: input.manufacturer,
      modelNumber: input.fixture?.modelNumberRaw,
    });
    if (cleaned) return cleaned;
  }

  return undefined;
}

export function productFamilyFromProductPageUrl(
  url: string | null | undefined,
  modelNumber?: string | null
): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://takeoff.local");
  } catch {
    return null;
  }

  const segments = parsed.pathname
    .split("/")
    .map((segment) => decodeURIComponent(segment).trim())
    .filter(Boolean);
  if (segments.length === 0) return null;

  const modelCompact = compactProductFamilyText(modelNumber);
  const groupIndex = segments.findIndex((segment) => /^group[_-]/i.test(segment));
  if (groupIndex >= 0) {
    const next = segments[groupIndex + 1];
    if (next && !slugMatchesModel(next, modelCompact)) return titleFromSlug(next);
    return titleFromSlug(segments[groupIndex]!.replace(/^group[_-]/i, ""));
  }

  const usable = segments
    .filter((segment) => !isIgnoredUrlSegment(segment))
    .filter((segment) => !/^\d+$/.test(segment))
    .filter((segment) => !slugMatchesModel(segment, modelCompact));

  const selected = usable.at(-1);
  return selected ? titleFromSlug(stripKnownUrlSuffix(selected)) : null;
}

function evidenceFamilyCandidates(evidence: SpecEvidence[]): string[] {
  return evidence
    .filter((item) => /^(?:productFamily|baseModel|productName|product)$/i.test(item.field))
    .map((item) => item.value);
}

function fixtureFamilyCandidates(fixture: SpecSearchInput | null | undefined): string[] {
  if (!fixture) return [];

  const candidates: string[] = [];
  const attrs = (fixture.technicalAttributes ?? {}) as Record<string, unknown>;
  for (const key of ["productFamily", "productName", "product"]) {
    const value = attrs[key];
    if (typeof value === "string") candidates.push(value);
  }

  for (const item of fixture.intakeEvidence ?? []) {
    if (!/^(?:productFamily|productName|product)$/i.test(item.field)) continue;
    if (item.value) candidates.push(item.value);
  }

  if (fixture.description) candidates.push(fixture.description);
  return candidates;
}

function productFamilyNearModel(
  sourceText: string | null | undefined,
  modelNumber: string | null | undefined,
  manufacturer: string | null | undefined
): string | null {
  const model = modelNumber?.trim();
  if (!sourceText?.trim() || !model) return null;

  const lines = sourceText
    .split(/\r?\n/)
    .map((line) => line.replace(/^---\s*Page\s+\d+\s*---$/i, "").trim())
    .filter(Boolean);
  const compactModel = compactProductFamilyText(model);

  for (let index = 0; index < lines.length; index++) {
    if (!lineContainsCompact(lines[index]!, compactModel)) continue;
    for (let offset = 1; offset <= 6 && index - offset >= 0; offset++) {
      const cleaned = cleanProductFamilyCandidate(lines[index - offset], {
        manufacturer,
        modelNumber,
      });
      if (cleaned) return cleaned;
    }
  }

  return null;
}

export function cleanProductFamilyCandidate(
  value: string | null | undefined,
  options?: {
    manufacturer?: string | null;
    modelNumber?: string | null;
  }
): string | null {
  const raw = value?.replace(/\s+/g, " ").trim();
  if (!raw) return null;

  const knownCode = raw.match(KNOWN_FAMILY_CODE_RE)?.[1];
  if (knownCode) return knownCode.toUpperCase();

  let cleaned = productFamilyNameFromPageTitle(raw, options?.manufacturer) ?? raw;
  cleaned = cleaned
    .replace(/\b(?:spec(?:ification)? sheet|cut sheet|datasheet|product specification|technical data)\b/gi, "")
    .replace(/\b(?:model|catalog|part)\s*(?:number|no\.?|#)\s*[:#-]?\s*[A-Z0-9][\w./-]+/gi, "")
    .replace(/\s*[|:]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;
  cleaned = normalizeFamilyCase(cleaned);

  const normalized = cleaned.toLowerCase();
  if (GENERIC_FAMILY_LABELS.has(normalized)) return null;
  if (cleaned.length < 2 || cleaned.length > 80) return null;
  if (/^https?:\/\//i.test(cleaned)) return null;
  if (compactProductFamilyText(cleaned) === compactProductFamilyText(options?.modelNumber)) {
    return null;
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 7) return null;
  if (!/[A-Za-z]/.test(cleaned)) return null;

  return cleaned;
}

function isIgnoredUrlSegment(segment: string): boolean {
  return /^(?:en|ru|us|usa|products?|product|resources?|downloads?|fixtures?|lighting|catalog|support|pdf|api|v\d+|public|luminaires?)$/i.test(
    segment
  );
}

function slugMatchesModel(slug: string, compactModel: string): boolean {
  return Boolean(compactModel) && compactProductFamilyText(slug) === compactModel;
}

function stripKnownUrlSuffix(slug: string): string {
  return slug.replace(/-utm(?:[a-z0-9]+)?$/i, "").replace(/-utom[a-z0-9]+$/i, "");
}

function titleFromSlug(slug: string): string {
  const cleaned = stripKnownUrlSuffix(slug)
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalizeFamilyCase(cleaned);
}

function normalizeFamilyCase(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (KNOWN_FAMILY_CODE_RE.test(trimmed)) return trimmed;
  if (!/[a-z]/.test(trimmed) || /^[a-z0-9 _/-]+$/.test(trimmed)) {
    return trimmed
      .toLowerCase()
      .split(/\s+/)
      .map((word) => {
        if (/^(?:led|rgb|ip|cri|cct)$/i.test(word)) return word.toUpperCase();
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(" ");
  }
  return trimmed;
}

function lineContainsCompact(line: string, compactNeedle: string): boolean {
  return Boolean(compactNeedle) && compactProductFamilyText(line).includes(compactNeedle);
}

function compactProductFamilyText(value: string | null | undefined): string {
  return value?.toUpperCase().replace(/[^A-Z0-9]+/g, "") ?? "";
}
