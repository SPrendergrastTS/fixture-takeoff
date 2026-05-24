import type {
  AgentLearningMemoryPayloadV1,
  AgentLearningNomination,
} from "@/schemas/agentLearning";

export const DEFAULT_PROMOTION_SOURCE_THRESHOLD = 3;
export const DEFAULT_MAX_STANDING_RULES = 24;

export function sanitizeLearningKey(raw: string, fallback = "rule"): string {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return s || fallback;
}

export type MergeStandingRulesOptions = {
  promotionSourceThreshold?: number;
  maxStandingRules?: number;
  /** When false, nomination is skipped (e.g. supplier one-off signals). */
  isEligible?: (nomination: AgentLearningNomination) => boolean;
};

/**
 * Pure merge: accumulate evidence by sourceId until threshold, then promote standing rule.
 */
export function mergeStandingRules(
  payload: AgentLearningMemoryPayloadV1,
  nominations: ReadonlyArray<AgentLearningNomination>,
  sourceId: string,
  options?: MergeStandingRulesOptions
): AgentLearningMemoryPayloadV1 {
  const threshold = options?.promotionSourceThreshold ?? DEFAULT_PROMOTION_SOURCE_THRESHOLD;
  const maxRules = options?.maxStandingRules ?? DEFAULT_MAX_STANDING_RULES;
  const isEligible = options?.isEligible ?? (() => true);

  let standingRules = [...payload.standingRules];
  const promotedKeys = new Set(standingRules.map((r) => r.key));
  const pendingByKey: AgentLearningMemoryPayloadV1["pendingByKey"] = {
    ...payload.pendingByKey,
  };

  for (const raw of nominations) {
    if (!isEligible(raw)) continue;

    const key = sanitizeLearningKey(raw.key);
    if (promotedKeys.has(key)) continue;

    const title = raw.title.trim().slice(0, 160) || key;
    const instruction = raw.instruction.trim().slice(0, 800);
    if (!instruction) continue;

    const prior = pendingByKey[key];
    const sourceIds = [...(prior?.sourceIds ?? [])];
    if (!sourceIds.includes(sourceId)) sourceIds.push(sourceId);

    if (sourceIds.length >= threshold) {
      standingRules = standingRules.filter((r) => r.key !== key);
      standingRules.push({
        key,
        title: (prior?.title || title).slice(0, 160),
        instruction: (prior?.instruction || instruction).slice(0, 800),
        promotedAt: new Date().toISOString(),
        sourceIds: sourceIds.slice(0, 30),
      });
      if (standingRules.length > maxRules) {
        standingRules.sort(
          (a, b) => new Date(a.promotedAt).getTime() - new Date(b.promotedAt).getTime()
        );
        standingRules = standingRules.slice(-maxRules);
      }
      promotedKeys.add(key);
      delete pendingByKey[key];
    } else {
      pendingByKey[key] = {
        title: (prior?.title || title).slice(0, 160),
        instruction: (prior?.instruction || instruction).slice(0, 800),
        sourceIds,
      };
    }
  }

  return { version: 1, standingRules, pendingByKey };
}
