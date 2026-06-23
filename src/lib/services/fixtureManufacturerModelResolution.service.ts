/**
 * OEM catalog resolution: use full schedule-row context to find, decode, or correct
 * the manufacturer order code from spec sheets, product pages, or configurators.
 */

import { z } from "zod";

import { chatCompletionJson } from "@/lib/services/openAiChat";
import { catalogDocumentGroundsFixture } from "@/lib/services/fixtureManufacturerCatalogGrounding.service";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import {
  catalogModelsFuzzyEquivalent,
  isManufacturerConfiguratorUrl,
  scheduleModelHasPlaceholder,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const trimmed = z.string().trim();

export const manufacturerModelResolutionResultSchema = z.object({
  resolvedModel: trimmed.max(120).nullable(),
  modelVerified: z.boolean(),
  confidence: z.number().min(0).max(1),
  unknownConfigurationItems: z.array(trimmed.max(120)).max(12),
  resolutionNotes: trimmed.max(500).nullable(),
  correctionsFromSchedule: trimmed.max(300).nullable(),
});

export type ManufacturerModelResolutionResult = z.infer<
  typeof manufacturerModelResolutionResultSchema
>;

/** Full schedule-row context for OEM lookup agents. */
export function buildScheduleRowKnowledgeBlock(
  line: Pick<
    FixtureScheduleLineDraft,
    | "tag"
    | "manufacturer"
    | "model"
    | "catalogNumber"
    | "productName"
    | "description"
    | "scheduleDescription"
    | "lampType"
    | "wattage"
    | "load"
    | "wattsPerFoot"
    | "voltage"
    | "mounting"
    | "dimming"
    | "colorTemp"
    | "lumens"
    | "driver"
    | "roomOrArea"
    | "remarks"
    | "extraFields"
  >
): string {
  const model = scheduleModelNumber(line);
  const productName = scheduleProductName(line);
  const rows = [
    `TYPE tag: ${line.tag}`,
    line.manufacturer ? `Manufacturer: ${line.manufacturer}` : "",
    productName ? `Model name: ${productName}` : "Model name: MISSING on schedule — resolve OEM product family from manufacturer site.",
    model ? `Schedule model / catalog #: ${model}` : "",
    line.scheduleDescription ? `Schedule description (source): ${line.scheduleDescription}` : "",
    line.roomOrArea ? `Location / area: ${line.roomOrArea}` : "",
    line.lampType ? `Lamp: ${line.lampType}` : "",
    line.wattage ? `Wattage: ${line.wattage}` : "",
    line.load ? `Load: ${line.load}` : "",
    line.wattsPerFoot ? `W/FT: ${line.wattsPerFoot}` : "",
    line.voltage ? `Voltage: ${line.voltage}` : "",
    line.mounting ? `Mounting: ${line.mounting}` : "",
    line.dimming ? `Dimming: ${line.dimming}` : "",
    line.colorTemp ? `CCT: ${line.colorTemp}` : "",
    line.lumens ? `Lumens: ${line.lumens}` : "",
    line.driver ? `Driver: ${line.driver}` : "",
    line.remarks ? `Remarks: ${line.remarks}` : "",
  ];

  const extras = line.extraFields ?? {};
  for (const [key, value] of Object.entries(extras)) {
    const k = key.trim();
    const v = value?.trim();
    if (k && v) rows.push(`${k}: ${v}`);
  }

  return rows.filter(Boolean).join("\n");
}

function clipDocument(text: string, maxLen = 48_000): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxLen) return normalized;
  const marker = "\n\n… [truncated] …\n\n";
  const budget = maxLen - marker.length;
  return `${normalized.slice(0, Math.floor(budget * 0.55))}${marker}${normalized.slice(-Math.floor(budget * 0.45))}`;
}

const RESOLVE_SYSTEM_PROMPT = `You are a lighting specifier resolving the correct OEM catalog / order code for one fixture row.

Use ALL schedule-row fields (product name, description, wattage, CCT, mounting, location, extra columns, etc.) together with the manufacturer document text.

Your job:
1. Find the exact fixture configuration on the manufacturer spec sheet, product page, or configurator.
2. If the schedule model # is slightly wrong (extra/missing characters, spacing, dashes, typos, XXX placeholders), determine the correct complete OEM catalog / order code.
3. For configurator pages (/configure URLs): map each schedule option segment to configurator choices and assemble the proper code when the site shows it.
4. List ONLY configuration items you could NOT confirm from the document — be specific (e.g. "Optic MPH — not found on configurator page", "Finish code — schedule unclear").

Return JSON:
{
  "resolvedModel": "correct OEM catalog/order code or null if not determinable",
  "modelVerified": true when you confirmed the configuration on the OEM document (exact or corrected code, or configurator segments validated),
  "confidence": 0-1,
  "unknownConfigurationItems": ["specific unconfirmed items needing human review"],
  "resolutionNotes": "brief explanation of decode/correction",
  "correctionsFromSchedule": "what changed vs schedule model, or null"
}

Rules:
- Prefer spec sheet ordering guides when present — page 1 of most spec PDFs has the catalog / model number configuration chart. Walk each schedule segment (length, CCT, CRI, mounting, finish, driver, etc.) through that chart using ALL schedule row fields, not just the model # column.
- Map schedule wattage, CCT, beam, finish, mounting, voltage, and extra columns to ordering-guide rows/columns — literal equality with the schedule model field is NOT required when segments validate on the guide.
- Treat XXX, TBD, ??? as unknown segments — list them in unknownConfigurationItems, do not invent values.
- resolvedModel must be supported by the document — never guess from product family alone.
- Many OEMs use segmented order codes (spaced or dashed). Map schedule wattage, CCT, beam, finish, mounting, and extras to document segments — literal equality with the schedule model field is NOT required when segments validate.
- Set modelVerified true ONLY when you can point to document evidence (resolved code, URL path, or validated option segments). The application re-checks the document; your JSON must not claim verification without evidence.
- unknownConfigurationItems empty when fully confirmed.`;

export async function resolveManufacturerModelFromDocument(
  line: Pick<
    FixtureScheduleLineDraft,
    | "tag"
    | "manufacturer"
    | "model"
    | "catalogNumber"
    | "productName"
    | "description"
    | "scheduleDescription"
    | "lampType"
    | "wattage"
    | "load"
    | "wattsPerFoot"
    | "voltage"
    | "mounting"
    | "dimming"
    | "colorTemp"
    | "lumens"
    | "driver"
    | "roomOrArea"
    | "remarks"
    | "extraFields"
  >,
  documentText: string,
  options?: { sourceUrl?: string | null; scheduleModel?: string | null }
): Promise<ManufacturerModelResolutionResult | null> {
  const scheduleModel = options?.scheduleModel?.trim() || scheduleModelNumber(line);
  if (!documentText.trim() || documentText.trim().length < 40) return null;

  const configurator = isManufacturerConfiguratorUrl(options?.sourceUrl);
  const userPrompt = [
    buildScheduleRowKnowledgeBlock(line),
    options?.sourceUrl ? `Source URL: ${options.sourceUrl}` : "",
    configurator ? "Document type: OEM product configurator page." : "",
    scheduleModelHasPlaceholder(scheduleModel ?? "")
      ? "Schedule model contains placeholder segment(s) — decode from other row fields + document."
      : "",
    "",
    clipDocument(documentText),
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const raw = await chatCompletionJson<unknown>(
      [
        { role: "system", content: RESOLVE_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.1, maxOutputTokens: 1200, timeoutMs: 60_000 }
    );
    const parsed = manufacturerModelResolutionResultSchema.safeParse(raw);
    if (!parsed.success) return null;
    return parsed.data;
  } catch (error) {
    rethrowIfKeyVaultSecretError(error);
    return null;
  }
}

export function modelVerifiedOnManufacturerDocument(
  scheduleModel: string,
  resolvedModel: string | null | undefined,
  urls: Array<string | null | undefined>,
  ...textSources: Array<string | null | undefined>
): boolean {
  const schedule = scheduleModel.trim();
  const resolved = resolvedModel?.trim() || null;
  const textSourcesArr = textSources;

  if (!schedule) {
    return resolved
      ? catalogDocumentGroundsFixture({
          scheduleModel: "",
          resolvedModel: resolved,
          urls,
          textSources: textSourcesArr,
        })
      : false;
  }

  if (
    catalogDocumentGroundsFixture({
      scheduleModel: schedule,
      resolvedModel: null,
      urls,
      textSources: textSourcesArr,
    })
  ) {
    if (resolved && !catalogModelsFuzzyEquivalent(schedule, resolved)) {
      return catalogDocumentGroundsFixture({
        scheduleModel: resolved,
        resolvedModel: null,
        urls,
        textSources: textSourcesArr,
      });
    }
    return true;
  }

  if (
    resolved &&
    catalogModelsFuzzyEquivalent(schedule, resolved) &&
    catalogDocumentGroundsFixture({
      scheduleModel: schedule,
      resolvedModel: resolved,
      urls,
      textSources: textSourcesArr,
    })
  ) {
    return true;
  }

  return false;
}

export type ModelResolutionApplyInput = {
  scheduleModel: string;
  urls: Array<string | null | undefined>;
  documentText: string;
};

/** Merge AI model resolution onto enrichment; returns whether catalog is verified. */
export function applyManufacturerModelResolution(
  base: {
    scheduleModel?: string | null;
    resolvedModel?: string | null;
    modelMatchOnPage?: boolean;
    confidence: number;
    unknownConfigurationItems?: string[];
    modelResolutionNotes?: string | null;
    notes?: string | null;
  },
  resolution: ManufacturerModelResolutionResult,
  ctx: ModelResolutionApplyInput
): boolean {
  base.scheduleModel = ctx.scheduleModel.trim() || base.scheduleModel;

  if (resolution.resolvedModel?.trim()) {
    base.resolvedModel = resolution.resolvedModel.trim();
  }

  if (resolution.unknownConfigurationItems.length > 0) {
    base.unknownConfigurationItems = resolution.unknownConfigurationItems;
  }

  const noteParts = [
    resolution.resolutionNotes,
    resolution.correctionsFromSchedule
      ? `Schedule correction: ${resolution.correctionsFromSchedule}`
      : null,
  ].filter(Boolean);

  if (noteParts.length > 0) {
    base.modelResolutionNotes = noteParts.join(" — ").slice(0, 500);
    base.notes = [base.notes, base.modelResolutionNotes].filter(Boolean).join(" — ");
  }

  const verified =
    resolution.modelVerified &&
    modelVerifiedOnManufacturerDocument(
      ctx.scheduleModel,
      base.resolvedModel ?? resolution.resolvedModel,
      ctx.urls,
      ctx.documentText
    );

  if (verified) {
    base.modelMatchOnPage = true;
    base.confidence = Math.max(base.confidence, resolution.confidence, 0.85);
  } else if (base.resolvedModel) {
    base.modelMatchOnPage = modelVerifiedOnManufacturerDocument(
      ctx.scheduleModel,
      base.resolvedModel,
      ctx.urls,
      ctx.documentText
    );
    if (base.modelMatchOnPage) {
      base.confidence = Math.max(base.confidence, resolution.confidence);
    }
  }

  return Boolean(base.modelMatchOnPage);
}

export { unknownConfigurationIssueLines } from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
