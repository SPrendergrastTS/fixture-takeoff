import { parseLuminaireTagParts } from "@/lib/services/fixtureScheduleTableParse.service";
import {
  isLocationLikeText,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import type { AgentLearningNomination } from "@/schemas/agentLearning";
import type {
  FixtureScheduleLineDiff,
} from "@/lib/services/fixtureScheduleCommitDiff.service";
import type { FixtureCorrectionNomination } from "@/lib/services/fixtureScheduleCommitDiff.service";

const LUMINAIRE_PRODUCT_HINT =
  /\b(led|downlight|troffer|pendant|sconce|luminaire|strip|linear|recessed|surface|track|flood|high[\s-]?bay|w\/ft|watt|lumen|cri|dimming|cct|vandal)\b/i;

const LUMINAIRE_TAG_IN_TEXT = /\bL\d{1,2}[A-Z]{0,2}\b/i;

const MODEL_LIKE_IN_TEXT =
  /\b[A-Z]{0,3}\d{2,}[A-Z0-9-]{2,}\b|\b\d{2,}[A-Z]{2,}[A-Z0-9-]*\b/i;

const MIN_CONFIDENCE = 0.62;

type DescriptionCorrectionCatalogEntry = {
  title: string;
  instruction: string;
};

export const DESCRIPTION_CORRECTION_CATALOG: Record<string, DescriptionCorrectionCatalogEntry> = {
  location_not_description: {
    title: "Location vs product text",
    instruction:
      "Map LOCATION, AREA, PATHWAY, and ROOM drawing columns to roomOrArea. Never put corridor, lobby, pathway, zone, or other install locations in description.",
  },
  description_product_not_location: {
    title: "Product description vs install location",
    instruction:
      "Put luminaire product text (fixture type, lamp, wattage, CCT, distribution) in description. Put install locations (corridor, lobby, pathway, room names) in roomOrArea — not in description.",
  },
  model_not_in_description: {
    title: "Model belongs in model column",
    instruction:
      "Extract catalog / model numbers into the model field only. Do not duplicate the schedule MODEL or CATALOG # in description.",
  },
  manufacturer_not_in_description: {
    title: "Manufacturer belongs in manufacturer column",
    instruction:
      "Put the schedule manufacturer name in the manufacturer field only — not in description.",
  },
  tag_not_in_description: {
    title: "TYPE tag not in description",
    instruction:
      "TYPE/MARK (L1, L4A, …) is the tag field only. Do not repeat the luminaire mark inside description.",
  },
};

type DescriptionInference = {
  key: keyof typeof DESCRIPTION_CORRECTION_CATALOG;
  score: number;
  /** Human-readable rationale (debug/tests; not stored in memory). */
  reason: string;
};

function normStr(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function containsInsensitive(haystack: string, needle: string): boolean {
  const n = needle.trim();
  if (!n) return false;
  return haystack.toLowerCase().includes(n.toLowerCase());
}

function tokenJaccard(a: string, b: string): number {
  const tokens = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .split(/[^a-z0-9]+/i)
        .map((t) => t.trim())
        .filter((t) => t.length > 1)
    );
  const A = tokens(a);
  const B = tokens(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  const union = A.size + B.size - inter;
  return union === 0 ? 0 : inter / union;
}

function lineMap(lines: FixtureScheduleLineDraft[]): Map<string, FixtureScheduleLineDraft> {
  return new Map(lines.map((l) => [l.tag.trim().toUpperCase(), l]));
}

function inferLocationMovedToRoom(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): DescriptionInference | null {
  const genDesc = normStr(generated.description);
  const genLoc = normStr(generated.roomOrArea);
  const comLoc = normStr(committed.roomOrArea);

  if (genLoc || !comLoc) return null;
  if (!genDesc && !comLoc) return null;

  const genHadLocationInDesc = isLocationLikeText(genDesc);
  const userSetLocation =
    comLoc !== genLoc &&
    (genHadLocationInDesc ||
      isLocationLikeText(comLoc) ||
      normStr(committed.description) !== genDesc);

  if (!genHadLocationInDesc || !userSetLocation) return null;

  return {
    key: "location_not_description",
    score: 0.92,
    reason: "Install-location text was in description; user set roomOrArea.",
  };
}

function inferProductReplacedLocation(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): DescriptionInference | null {
  const genDesc = normStr(generated.description);
  const comDesc = normStr(committed.description);
  if (!genDesc || !comDesc) return null;
  if (!isLocationLikeText(genDesc)) return null;
  if (isLocationLikeText(comDesc)) return null;
  if (!LUMINAIRE_PRODUCT_HINT.test(comDesc)) return null;

  return {
    key: "description_product_not_location",
    score: 0.84,
    reason: "Description changed from location-like text to product/spec wording.",
  };
}

function inferModelRemovedFromDescription(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): DescriptionInference | null {
  const genDesc = normStr(generated.description);
  const comDesc = normStr(committed.description);
  const comModel = normStr(committed.model);
  const genModel = normStr(generated.model);

  if (!comModel) return null;
  if (!genDesc || genDesc === comDesc) return null;

  const modelInGenDesc = containsInsensitive(genDesc, comModel);
  const modelLikeGen = MODEL_LIKE_IN_TEXT.test(genDesc);
  const userFixedModel =
    comModel !== genModel || !genModel;

  if (!userFixedModel) return null;
  if (!modelInGenDesc && !modelLikeGen) return null;
  if (containsInsensitive(comDesc, comModel) && comDesc.length < genDesc.length) {
    return {
      key: "model_not_in_description",
      score: 0.88,
      reason: "Catalog/model text was removed from description and belongs in model.",
    };
  }
  if (modelInGenDesc && !containsInsensitive(comDesc, comModel)) {
    return {
      key: "model_not_in_description",
      score: 0.86,
      reason: "Model number appeared in description; user separated it into model field.",
    };
  }
  return null;
}

function inferManufacturerRemovedFromDescription(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): DescriptionInference | null {
  const genDesc = normStr(generated.description);
  const comDesc = normStr(committed.description);
  const comMfr = normStr(committed.manufacturer);
  const genMfr = normStr(generated.manufacturer);

  if (!comMfr) return null;
  if (!genDesc || genDesc === comDesc) return null;

  const mfrInGenDesc = containsInsensitive(genDesc, comMfr);
  const userFixedMfr = comMfr !== genMfr || !genMfr;
  if (!userFixedMfr || !mfrInGenDesc) return null;

  if (!containsInsensitive(comDesc, comMfr) || comDesc.length < genDesc.length) {
    return {
      key: "manufacturer_not_in_description",
      score: 0.87,
      reason: "Manufacturer name was in description; user set manufacturer column.",
    };
  }
  return null;
}

function inferTagRemovedFromDescription(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): DescriptionInference | null {
  const tag = normStr(generated.tag).toUpperCase();
  const genDesc = normStr(generated.description);
  const comDesc = normStr(committed.description);
  if (!tag || !parseLuminaireTagParts(tag)) return null;
  if (!genDesc) return null;

  const tagInGen =
    containsInsensitive(genDesc, tag) || LUMINAIRE_TAG_IN_TEXT.test(genDesc);
  const tagInCom =
    containsInsensitive(comDesc, tag) ||
    (comDesc ? LUMINAIRE_TAG_IN_TEXT.test(comDesc) : false);

  if (!tagInGen || tagInCom) return null;

  return {
    key: "tag_not_in_description",
    score: 0.83,
    reason: "TYPE/MARK was duplicated in description; user removed it.",
  };
}

/**
 * For one row, infer the most likely reason the user edited description (logic-first, no LLM).
 */
export function inferDescriptionCorrectionReason(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): DescriptionInference | null {
  const genDesc = normStr(generated.description);
  const comDesc = normStr(committed.description);
  if (genDesc === comDesc) return null;

  if (genDesc && comDesc && tokenJaccard(genDesc, comDesc) > 0.88) {
    return null;
  }

  const candidates = [
    inferLocationMovedToRoom(generated, committed),
    inferProductReplacedLocation(generated, committed),
    inferModelRemovedFromDescription(generated, committed),
    inferManufacturerRemovedFromDescription(generated, committed),
    inferTagRemovedFromDescription(generated, committed),
  ].filter((c): c is DescriptionInference => c !== null);

  if (candidates.length === 0) return null;

  const best = candidates.sort((a, b) => b.score - a.score)[0]!;
  return best.score >= MIN_CONFIDENCE ? best : null;
}

export function tagsWithDeterministicDescriptionInference(
  diff: FixtureScheduleLineDiff,
  generated: FixtureScheduleLineDraft[],
  committed: FixtureScheduleLineDraft[]
): Set<string> {
  const genMap = lineMap(generated);
  const comMap = lineMap(committed);
  const tags = new Set<string>();
  for (const change of diff.fieldChanges) {
    if (change.field !== "description") continue;
    const tag = change.tag.trim().toUpperCase();
    const gen = genMap.get(tag);
    const com = comMap.get(tag);
    if (!gen || !com) continue;
    if (inferDescriptionCorrectionReason(gen, com)) tags.add(tag);
  }
  return tags;
}

export function deriveDescriptionCorrectionNominations(
  diff: FixtureScheduleLineDiff,
  generated: FixtureScheduleLineDraft[],
  committed: FixtureScheduleLineDraft[]
): FixtureCorrectionNomination[] {
  const genMap = lineMap(generated);
  const comMap = lineMap(committed);
  const keys = new Set<string>();
  const out: FixtureCorrectionNomination[] = [];

  for (const change of diff.fieldChanges) {
    if (change.field !== "description") continue;
    const tag = change.tag.trim().toUpperCase();
    const gen = genMap.get(tag);
    const com = comMap.get(tag);
    if (!gen || !com) continue;

    const inference = inferDescriptionCorrectionReason(gen, com);
    if (!inference || keys.has(inference.key)) continue;

    const catalog = DESCRIPTION_CORRECTION_CATALOG[inference.key];
    if (!catalog) continue;

    keys.add(inference.key);
    out.push({
      key: inference.key,
      title: catalog.title,
      instruction: catalog.instruction,
    });
  }

  return out;
}

/** Row-level inference exposed for tests and tooling. */
export function inferDescriptionCorrectionNomination(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): (AgentLearningNomination & { reason: string }) | null {
  const inference = inferDescriptionCorrectionReason(generated, committed);
  if (!inference) return null;
  const catalog = DESCRIPTION_CORRECTION_CATALOG[inference.key];
  return {
    key: inference.key,
    title: catalog.title,
    instruction: catalog.instruction,
    reason: inference.reason,
  };
}
