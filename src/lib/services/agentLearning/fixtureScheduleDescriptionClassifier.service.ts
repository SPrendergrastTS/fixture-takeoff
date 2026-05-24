import { chatCompletionJson } from "@/lib/services/openAiChat";
import { DESCRIPTION_CORRECTION_CATALOG } from "@/lib/services/agentLearning/fixtureScheduleDescriptionHypothesis";
import {
  fixtureDescriptionCorrectionClassifySchema,
  type FixtureDescriptionCorrectionClassify,
} from "@/schemas/fixtureDescriptionCorrectionClassify";
import type { AgentLearningNomination } from "@/schemas/agentLearning";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

const MIN_CLASSIFIER_CONFIDENCE = 0.78;

function normStr(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function buildPrompt(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): string {
  return [
    "Classify why a user edited the DESCRIPTION field on a lighting fixture schedule row.",
    "Return JSON with: reasonKey, confidence (0-1), optional title, instruction, rationale.",
    "",
    "Allowed reasonKey values:",
    "- location_not_description: install location was in description; belongs in roomOrArea",
    "- description_product_not_location: description should be product/spec text, not location",
    "- model_not_in_description: catalog/model number was wrongly in description",
    "- manufacturer_not_in_description: manufacturer name was wrongly in description",
    "- tag_not_in_description: TYPE/MARK (L1, L4A) duplicated in description",
    "- cosmetic: typo or trivial rewording with no field-semantics lesson",
    "- unknown: cannot infer a repeatable rule",
    "",
    "Only use a non-cosmetic/non-unknown reasonKey when confidence >= 0.78.",
    "instruction must be a reusable rule for future AI takeoffs (not row-specific text).",
    "",
    `TAG: ${generated.tag}`,
    `Before description: ${normStr(generated.description) || "(empty)"}`,
    `After description: ${normStr(committed.description) || "(empty)"}`,
    `Before roomOrArea: ${normStr(generated.roomOrArea) || "(empty)"}`,
    `After roomOrArea: ${normStr(committed.roomOrArea) || "(empty)"}`,
    `Before manufacturer: ${normStr(generated.manufacturer) || "(empty)"}`,
    `After manufacturer: ${normStr(committed.manufacturer) || "(empty)"}`,
    `Before model: ${normStr(generated.model) || "(empty)"}`,
    `After model: ${normStr(committed.model) || "(empty)"}`,
  ].join("\n");
}

export async function classifyDescriptionCorrectionReason(
  generated: FixtureScheduleLineDraft,
  committed: FixtureScheduleLineDraft
): Promise<FixtureDescriptionCorrectionClassify | null> {
  const raw = await chatCompletionJson<unknown>(
    [
      {
        role: "system",
        content:
          "You classify fixture schedule user corrections for a self-learning extraction system. Respond as JSON only.",
      },
      { role: "user", content: buildPrompt(generated, committed) },
    ],
    { temperature: 0.1, maxOutputTokens: 512, timeoutMs: 20_000 }
  );
  const parsed = fixtureDescriptionCorrectionClassifySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function nominationFromDescriptionClassification(
  result: FixtureDescriptionCorrectionClassify
): AgentLearningNomination | null {
  if (result.reasonKey === "unknown" || result.reasonKey === "cosmetic") return null;
  if (result.confidence < MIN_CLASSIFIER_CONFIDENCE) return null;

  const catalog = DESCRIPTION_CORRECTION_CATALOG[result.reasonKey];
  if (!catalog) return null;

  return {
    key: result.reasonKey,
    title: (result.title?.trim() || catalog.title).slice(0, 160),
    instruction: (result.instruction?.trim() || catalog.instruction).slice(0, 800),
  };
}

export async function deriveFallbackDescriptionNominations(input: {
  previewLines: FixtureScheduleLineDraft[];
  committedLines: FixtureScheduleLineDraft[];
  /** Tags already explained by deterministic inference (skip LLM). */
  coveredTags: ReadonlySet<string>;
}): Promise<AgentLearningNomination[]> {
  const genMap = new Map(
    input.previewLines.map((l) => [l.tag.trim().toUpperCase(), l] as const)
  );
  const comMap = new Map(
    input.committedLines.map((l) => [l.tag.trim().toUpperCase(), l] as const)
  );

  const nominations: AgentLearningNomination[] = [];
  const keys = new Set<string>();

  for (const tag of comMap.keys()) {
    if (!genMap.has(tag)) continue;
    if (input.coveredTags.has(tag)) continue;
    const gen = genMap.get(tag)!;
    const com = comMap.get(tag)!;
    if (normStr(gen.description) === normStr(com.description)) continue;

    const classified = await classifyDescriptionCorrectionReason(gen, com);
    if (!classified) continue;

    const nomination = nominationFromDescriptionClassification(classified);
    if (!nomination || keys.has(nomination.key)) continue;
    keys.add(nomination.key);
    nominations.push(nomination);
  }

  return nominations;
}
