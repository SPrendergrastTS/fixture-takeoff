import { z } from "zod";

/** Canonical schedule fields shown in UI and passed to spec search. */
export const canonicalScheduleFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
  source: z.enum(["schedule", "parsed", "inferred"]),
});

export type CanonicalScheduleField = z.infer<typeof canonicalScheduleFieldSchema>;

export const normalizedFixtureAttributesSchema = z.object({
  manufacturer: z.string().optional(),
  model: z.string().optional(),
  product: z.string().optional(),
  description: z.string().optional(),
  quantity: z.string().optional(),
  location: z.string().optional(),
  type: z.string().optional(),
  mounting: z.string().optional(),
  size: z.string().optional(),
  length: z.string().optional(),
  wattage: z.string().optional(),
  lumens: z.string().optional(),
  voltage: z.string().optional(),
  driver: z.string().optional(),
  dimming: z.string().optional(),
  colorTemp: z.string().optional(),
  cri: z.string().optional(),
  finish: z.string().optional(),
  distribution: z.string().optional(),
  beamAngle: z.string().optional(),
  lens: z.string().optional(),
  emergency: z.string().optional(),
  environmentRating: z.string().optional(),
  certifications: z.string().optional(),
});

export type NormalizedFixtureAttributes = z.infer<typeof normalizedFixtureAttributesSchema>;
