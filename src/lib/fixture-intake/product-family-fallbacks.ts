import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  isModelLikeDescription,
  modelPrefixHintForFixtureSeed,
} from "@/lib/fixture-intake/model-prefix-hints";

export function productFamilyFallbacksForSeed(
  seed: FixtureSeed | null | undefined
): Array<string | null | undefined> {
  if (!seed) return [];

  const candidates: Array<string | null | undefined> = [];
  const hint = modelPrefixHintForFixtureSeed(seed);
  candidates.push(hint?.productFamily, hint?.productName);

  for (const key of ["productFamily", "productName", "product"]) {
    const value = seed.technicalAttributes?.[key];
    if (typeof value === "string") candidates.push(value);
  }
  for (const item of seed.sourceEvidence) {
    if (!/^(?:productFamily|productName|product)$/i.test(item.fieldName)) continue;
    candidates.push(item.value ?? item.rawText);
  }
  if (
    seed.description &&
    ![seed.modelNumberRaw, seed.modelNumberCleanGuess].some((model) =>
      isModelLikeDescription(seed.description ?? "", model)
    )
  ) {
    candidates.push(seed.description);
  }
  return candidates;
}
