import { z } from "zod";
import { fixtureRowAgentTraceSchema } from "@/schemas/fixtureScheduleExtractionAgent";

const trimmed = z.string().trim();
const urlOrNull = z
  .string()
  .max(2048)
  .nullable()
  .transform((s) => (s?.trim() ? s.trim() : null));

/** Minimum confidence to apply enriched fields to a schedule row. */
export const MANUFACTURER_ENRICH_MIN_CONFIDENCE = 0.85;

export const fixtureManufacturerFilledFieldsSchema = z.object({
  /** OEM product family / series name when missing on the schedule row. */
  productName: trimmed.max(200).nullable().optional(),
  description: trimmed.max(500).nullable().optional(),
  catalogNumber: trimmed.max(120).nullable().optional(),
  model: trimmed.max(120).nullable().optional(),
  lampType: trimmed.max(120).nullable().optional(),
  wattage: trimmed.max(80).nullable().optional(),
  load: trimmed.max(80).nullable().optional(),
  wattsPerFoot: trimmed.max(80).nullable().optional(),
  voltage: trimmed.max(80).nullable().optional(),
  mounting: trimmed.max(120).nullable().optional(),
  dimming: trimmed.max(120).nullable().optional(),
  colorTemp: trimmed.max(80).nullable().optional(),
  lumens: trimmed.max(80).nullable().optional(),
  driver: trimmed.max(120).nullable().optional(),
});

export const fixtureManufacturerEnrichmentSchema = z.object({
  status: z.enum([
    "verified",
    "incomplete",
    "low_confidence",
    "not_found",
    "reseller_blocked",
    "error",
  ]),
  confidence: z.number().min(0).max(1),
  officialManufacturerDomain: trimmed.max(120).nullable().optional(),
  productPageUrl: urlOrNull.optional(),
  specSheetUrl: urlOrNull.optional(),
  /** Primary link: spec sheet when present, else product page. */
  primaryDocumentUrl: urlOrNull.optional(),
  productImageUrl: urlOrNull.optional(),
  /** Primary schedule crop (first of scheduleImageStoredFileIds). */
  scheduleImageStoredFileId: trimmed.max(80).nullable().optional(),
  /** Symbol + related diagrams from the uploaded schedule PDF. */
  scheduleImageStoredFileIds: z.array(trimmed.max(80)).max(6).optional(),
  /** Stored file id for downloaded product image proof (same-origin gallery path). */
  proofImageStoredFileId: trimmed.max(80).nullable().optional(),
  /** Stored HTML capture of the proof page (manufacturer domain). */
  proofPageStoredFileId: trimmed.max(80).nullable().optional(),
  /** PNG screenshots of spec sheet ordering-guide pages used to configure the order code. */
  proofGuideImageStoredFileIds: z.array(trimmed.max(80)).max(4).optional(),
  proofPageUrl: urlOrNull.optional(),
  modelMatchOnPage: z.boolean().optional(),
  /** Share of schedule order-code segments confirmed via spec ordering guide (0–1). */
  modelConfigurationCompleteness: z.number().min(0).max(1).optional(),
  /** Schedule segments matched on the OEM spec ordering guide. */
  confirmedConfigurationSegments: z.array(trimmed.max(40)).max(16).optional(),
  /** Schedule segments not found on the OEM spec ordering guide — need human check. */
  unconfirmedConfigurationSegments: z.array(trimmed.max(40)).max(16).optional(),
  /** OEM spec ordering-guide column headers, in document order. */
  orderingGuideColumns: z.array(trimmed.max(80)).max(20).optional(),
  /** Schedule model # at time of lookup (audit). */
  scheduleModel: trimmed.max(120).nullable().optional(),
  /** OEM-confirmed catalog / order code after decode or correction. */
  resolvedModel: trimmed.max(120).nullable().optional(),
  /** Configuration segments the agent could not confirm — needs human review. */
  unknownConfigurationItems: z.array(trimmed.max(120)).max(12).optional(),
  /** How the agent decoded or corrected the catalog number. */
  modelResolutionNotes: trimmed.max(500).nullable().optional(),
  filledFields: fixtureManufacturerFilledFieldsSchema.optional(),
  /** Drawing columns stored in extraFields (e.g. CRI, IP rating). */
  filledExtraFields: z.record(trimmed.max(120), trimmed.max(200)).optional(),
  /** OEM-only technical specs not present as schedule columns (CRI, IP, beam, certifications, …). */
  oemAdditionalFields: z.record(trimmed.max(80), trimmed.max(200)).optional(),
  notes: trimmed.max(500).nullable().optional(),
  searchedAt: trimmed.max(40).optional(),
  /** Why status is not verified (set during proof capture). */
  verificationIssues: z.array(trimmed.max(240)).max(8).optional(),
  /** Rule-based agent strategy trace (OEM lookup + cross-validation). */
  agentTrace: fixtureRowAgentTraceSchema.optional(),
  /** Canonical row fields filled or corrected from OEM (for review-table styling). */
  oemFilledFieldKeys: z.array(trimmed.max(40)).max(24).optional(),
  /** extraFields keys filled from OEM (for review-table styling). */
  oemFilledExtraFieldKeys: z.array(trimmed.max(80)).max(24).optional(),
});

/** Keep enrichment notes within schema limits after concatenation. */
export function clampManufacturerEnrichmentNotes(
  notes: string | null | undefined,
  max = 500
): string | null {
  if (!notes?.trim()) return null;
  const t = notes.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

export type FixtureManufacturerFilledFields = z.infer<
  typeof fixtureManufacturerFilledFieldsSchema
>;
export type FixtureManufacturerEnrichment = z.infer<typeof fixtureManufacturerEnrichmentSchema>;

export const openAiFixtureManufacturerSearchSchema = z.object({
  officialManufacturerDomain: trimmed.max(120).nullable(),
  productPageUrl: urlOrNull,
  specSheetUrl: urlOrNull,
  productImageUrl: urlOrNull,
  confidence: z.number().min(0).max(1),
  modelMatchOnPage: z.boolean(),
  filledFields: fixtureManufacturerFilledFieldsSchema,
  notes: trimmed.max(500).nullable(),
  rejectionReason: trimmed.max(300).nullable(),
  /** Additional OEM product pages to try when the primary URL is wrong or lacks a spec PDF. */
  alternateProductPageUrls: z.array(trimmed.max(2048)).max(4).optional(),
});

export type OpenAiFixtureManufacturerSearch = z.infer<typeof openAiFixtureManufacturerSearchSchema>;

export const officialManufacturerSiteSchema = z.object({
  manufacturer: trimmed.max(200),
  officialDomain: trimmed.max(120),
  /** Brand site + parent/corporate catalogs (e.g. acuitybrands.com for Peerless). */
  allowedDomains: z.array(trimmed.max(120)).min(1),
  homepageUrl: urlOrNull.optional(),
  confidence: z.number().min(0).max(1),
  notes: trimmed.max(500).nullable().optional(),
});

export type OfficialManufacturerSite = z.infer<typeof officialManufacturerSiteSchema>;

export const openAiManufacturerSiteResolveSchema = z.object({
  officialManufacturerDomain: trimmed.max(120).nullable(),
  homepageUrl: urlOrNull,
  confidence: z.number().min(0).max(1),
  notes: trimmed.max(500).nullable(),
  rejectionReason: trimmed.max(300).nullable(),
});
