import { z } from "zod";

const trimmed = z.string().trim();

export const fixtureDescriptionCorrectionReasonKeySchema = z.enum([
  "location_not_description",
  "description_product_not_location",
  "model_not_in_description",
  "manufacturer_not_in_description",
  "tag_not_in_description",
  "unknown",
  "cosmetic",
]);

export const fixtureDescriptionCorrectionClassifySchema = z.object({
  reasonKey: fixtureDescriptionCorrectionReasonKeySchema,
  confidence: z.number().min(0).max(1),
  title: trimmed.max(160).optional(),
  instruction: trimmed.max(800).optional(),
  rationale: trimmed.max(300).optional(),
});

export type FixtureDescriptionCorrectionClassify = z.infer<
  typeof fixtureDescriptionCorrectionClassifySchema
>;
