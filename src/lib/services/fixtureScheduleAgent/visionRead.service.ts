/**
 * Vision-first zone reading.
 *
 * Calls a vision-capable LLM with the cropped zone image as the primary input
 * plus the deterministic text/TSV/table-parser grounding as a structured
 * evidence block. Falls back to a text-only LLM call; OpenAI failures are fatal
 * so the extraction never silently skips an AI read.
 */

import { z } from "zod";

import {
  chatCompletionJson,
  DEFAULT_TEXT_MODEL,
  DEFAULT_VISION_MODEL,
  type ChatMessage,
} from "@/lib/services/openAiChat";
import {
  PdfPageRenderCache,
  pngBufferToDataUrl,
  renderPdfPageRegion,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import type {
  ZoneObservation,
  ZoneReading,
  ZoneRect,
} from "@/schemas/fixtureScheduleAgent";
import { zoneObservationSchema } from "@/schemas/fixtureScheduleAgent";

const READ_SYSTEM_PROMPT = `You are a senior lighting procurement specialist reading ONE fixture's data on an architectural lighting schedule.

You see the cropped image of the fixture's zone (primary evidence) PLUS a deterministic transcript of the same region (grounding evidence).

Return JSON of EXACTLY this shape:
{
  "tag": "<TYPE tag exactly as shown — e.g. L1, L4A, F-1>",
  "manufacturer": "<Brand / company name — e.g. 'WE-EF', 'GOTHAM LIGHTING', 'Light Projects'; null if missing>",
  "productName": "<Model name / product range — e.g. 'FLC220 LED (GP)', 'Venus SV', 'LEDSTAR Mini spotlight'; null if missing>",
  "model": "<Model # / catalog code — e.g. '139-2512', 'LD56-C1-500 /LW27 /MB'; null if missing>",
  "observations": [
    { "label": "<verbatim PDF column label>", "value": "<verbatim cell value>" },
    ...every other piece of data visible in the zone
  ]
}

ABSOLUTE RULES — read EVERY rule before responding:

1. NEVER INVENT TEXT. Every value you return must be visible in the image or transcript. Never write marketing prose, never write "specifications are currently unavailable", never paraphrase. If something isn't there, return null.

2. The schedule's own labels are your column headers. Most schedules are one of these patterns — recognize the pattern first, then capture EVERY label/value pair:
   - **Vertical table (US)**: a header row near the top defines columns (TYPE, MANUFACTURER, MODEL #, DESCRIPTION, MOUNTING, LOAD, VOLTAGE, …). The zone you see is ONE ROW; each cell corresponds to that header. Capture every non-empty cell as one observation { label: <header>, value: <cell> }.
   - **BPR card (UK)**: labels stack vertically as ROW LABELS on the left of each card block: "Range:", "Luminaire code:", "Company:", "Contact:", "Description:", "Location:", "Control:", "Finish:", "IP rating:", "Weight:", "Mounting:", "Beam angle:", "Colour temperature:", "Luminaire lumens output:", "Power consumptions:", "Colour rendering (CRI):", "Accessories:". Each label has a per-column value under the tag. Capture EVERY label you see → ONE observation per label, value = exactly what appears under this fixture's column.
   - **Hybrid / unknown**: extract whatever label:value pairs you can recognise; never skip a visible field.

3. The tag is locked: it is the input "expected_tag" unless the image clearly shows a different tag for THIS fixture.

4. MANUFACTURER IS CRITICAL.
   - On vertical tables: read the MANUFACTURER / COMPANY column cell.
   - On BPR cards: read the value under this fixture's tag in the "Company:" row (each column has its own manufacturer; the row spans all fixtures but the value is column-specific).
   - Preserve exact spelling (WE-EF, Light Projects, Zero Lighting via Inform). Distributors like "via Inform", "via Atrium", "via David Village Lighting" stay attached.
   - If "grounding_manufacturer" is supplied in evidence, prefer it unless the image clearly contradicts.
   - Only return null when there's truly no Company: / MANUFACTURER cell for this fixture.

5. productName = product family / range as it appears (Venus SV, Cubit Pro, FLC220 LED (GP), LEDSTAR Mini spotlight). NEVER put manufacturer, catalog code, or a verbose description here.

6. model = catalog / order / part code (139-2512, LD56-C1-500 /LW27 /MB). NEVER put the family name or a description here. For slash-configurator codes, preserve every segment including slashes. For N/A / TBD / XXX placeholders, write them literally.

7. If the zone is a BPR-style "Range: <name> Luminaire code: <code>" cell, split: productName = name, model = code.

8. OBSERVATIONS — capture every label/value PAIR that's visible. Examples per pattern:
   - "Description" cell with "Central Atrium walkway" → { label: "Description", value: "Central Atrium walkway" }.
   - "Location: ceiling cove, Atrium" → { label: "Location", value: "ceiling cove, Atrium" }.
   - "Control: DALI dimmable remote driver." → { label: "Control", value: "DALI dimmable remote driver." }.
   - "Finish: To be confirmed" → { label: "Finish", value: "To be confirmed" }.
   - "IP rating: IP67" → { label: "IP rating", value: "IP67" }.
   - "Weight: 0.825kg" → { label: "Weight", value: "0.825kg" }.
   - "Mounting: 67mm" → { label: "Mounting", value: "67mm" }.
   - "Beam angle: 34°" → { label: "Beam angle", value: "34°" }.
   - "Colour temperature: 2700K" → { label: "Colour temperature", value: "2700K" }.
   Keep label spelling verbatim (British "Colour" stays British).

9. If "schedule_labels" hint is supplied in evidence, expect EVERY one of those labels to appear in your zone. If a labelled row is present in the image but blank for this fixture (e.g. "Weight: tbc by manufacturer"), still capture it with the literal value ("tbc by manufacturer").

10. NEVER use these labels in observations: tag, Type, Mark, manufacturer, Manufacturer, Company, Contact, Tel. no, Email, productName, "Product range", Range, "Model name", model, "Model #", "Luminaire code", "Catalog #". Those are either top-level fields (tag/manufacturer/productName/model) or manufacturer contact info that belongs INSIDE the manufacturer field.

11. NEVER add a label that isn't on the schedule. If you don't see a "Driver" label, do not invent one.

If a required field (manufacturer/productName/model) is genuinely absent from the zone, return null for it and add { "label": "_missing_required", "value": "<field> not on schedule" }.`;

const visionObservationResponseSchema = z.object({
  label: z.string().trim().min(1).max(120),
  value: z.string().trim().min(1).max(400),
});

const visionReadResponseSchema = z.object({
  tag: nullableTrimmedString(80, { requireValue: true }),
  manufacturer: nullableTrimmedString(200),
  productName: nullableTrimmedString(200),
  model: nullableTrimmedString(200),
  observations: z
    .preprocess(normalizeVisionObservationList, z.array(visionObservationResponseSchema).max(40))
    .default([]),
});

type VisionReadResponse = z.infer<typeof visionReadResponseSchema>;

export function parseVisionReadResponse(raw: unknown): VisionReadResponse {
  return visionReadResponseSchema.parse(raw);
}

export type VisionReadInput = {
  storedPath: string;
  expectedTag: string;
  rects: ZoneRect[];
  /** Text + TSV grounding harvested from the same rects (zones.ts). */
  evidenceTsv: string;
  evidenceRawText: string;
  /** Required fields from deterministic table parser, for cross-check + fallback. */
  groundingManufacturer?: string | null;
  groundingProductName?: string | null;
  groundingModel?: string | null;
  /** Optional survey hints (layout family, quality flags). */
  layoutHint?: string | null;
  qualityHints?: string[];
  /** Labels the schedule uses (Description, Location, Control, IP rating, …) — agent must capture every match. */
  expectedLabels?: string[];
  /** Standing rules from org/global fixture memory. */
  standingRulesPrompt?: string | null;
  renderCache: PdfPageRenderCache;
  visionModel?: string;
  textModel?: string;
};

export type VisionReadResult = {
  reading: ZoneReading;
  source: ZoneReading["source"];
  retries: number;
};

const TEXT_SYSTEM_PROMPT = `${READ_SYSTEM_PROMPT}

(IMAGE UNAVAILABLE — work from the transcript alone. The transcript was reconstructed from PDF text positions and may contain mis-aligned cells; use your best judgment.)`;

/** Run vision read on a single zone with fall-back chain. */
export async function readFixtureZone(
  input: VisionReadInput
): Promise<VisionReadResult> {
  if (canUseTableParseOnly(input)) {
    return {
      reading: buildTableParseReading(input),
      source: "table_parse",
      retries: 0,
    };
  }

  let retries = 0;

  // Try vision first.
  try {
    const vision = await readWithVision(input);
    return { reading: toZoneReading(vision, input, "vision"), source: "vision", retries };
  } catch (err) {
    rethrowIfKeyVaultSecretError(err);
    retries++;
  }

  // Text-only fallback.
  try {
    const text = await readWithText(input);
    return { reading: toZoneReading(text, input, "text"), source: "text", retries };
  } catch (err) {
    rethrowIfKeyVaultSecretError(err);
    throw err;
  }
}

/* ---------------------------------------------------------------------------
 * LLM calls
 * ------------------------------------------------------------------------- */

async function readWithVision(input: VisionReadInput): Promise<VisionReadResponse> {
  const imageBlocks: Array<{
    type: "image_url";
    image_url: { url: string; detail: "low" | "high" | "auto" };
  }> = [];

  for (const rect of input.rects) {
    try {
      const buffer = await renderPdfPageRegion(
        input.storedPath,
        rect.pageNumber,
        { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        input.renderCache,
        { dpi: 160, maxPixelWidth: 1400 }
      );
      imageBlocks.push({
        type: "image_url",
        image_url: { url: pngBufferToDataUrl(buffer), detail: "high" },
      });
    } catch {
      // Skip unrenderable rects; vision call may still succeed with the rest.
    }
  }

  if (imageBlocks.length === 0) {
    throw new Error("Vision read: no renderable zone rects");
  }

  const userContent: ChatMessage["content"] = [
    {
      type: "text",
      text: buildUserTextEvidence(input),
    },
    ...imageBlocks,
  ];

  const systemPrompt = input.standingRulesPrompt?.trim()
    ? `${READ_SYSTEM_PROMPT}\n\n${input.standingRulesPrompt.trim()}`
    : READ_SYSTEM_PROMPT;

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent as never },
  ];

  const raw = await chatCompletionJson<unknown>(messages, {
    model: input.visionModel ?? DEFAULT_VISION_MODEL,
    temperature: 0.1,
    maxOutputTokens: 800,
    timeoutMs: 90_000,
  });

  return parseVisionReadResponse(raw);
}

async function readWithText(input: VisionReadInput): Promise<VisionReadResponse> {
  const basePrompt = TEXT_SYSTEM_PROMPT;
  const systemPrompt = input.standingRulesPrompt?.trim()
    ? `${basePrompt}\n\n${input.standingRulesPrompt.trim()}`
    : basePrompt;
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: buildUserTextEvidence(input) },
  ];

  const raw = await chatCompletionJson<unknown>(messages, {
    model: input.textModel ?? DEFAULT_TEXT_MODEL,
    temperature: 0.1,
    maxOutputTokens: 800,
    timeoutMs: 60_000,
  });
  return parseVisionReadResponse(raw);
}

function nullableTrimmedString(maxLength: number, options?: { requireValue?: boolean }) {
  const schema = options?.requireValue
    ? z.string().trim().min(1).max(maxLength)
    : z.string().trim().max(maxLength);
  return z.preprocess((value) => normalizeNullableVisionString(value, maxLength), schema.nullable().optional());
}

function normalizeNullableVisionString(value: unknown, maxLength: number): string | null {
  return normalizeVisionString(value, maxLength);
}

function normalizeVisionObservationList(value: unknown): unknown {
  if (value == null) return [];
  if (!Array.isArray(value)) return [];

  const observations: Array<{ label: string; value: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const label = normalizeVisionString(raw.label, 120);
    const observationValue = normalizeVisionString(raw.value, 400);
    if (!label || !observationValue) continue;
    observations.push({ label, value: observationValue });
    if (observations.length >= 40) break;
  }
  return observations;
}

function normalizeVisionString(value: unknown, maxLength?: number): string | null {
  function clamp(text: string): string | null {
    const trimmed = text.trim();
    if (!trimmed) return null;
    return maxLength && trimmed.length > maxLength ? trimmed.slice(0, maxLength).trim() : trimmed;
  }

  if (typeof value === "string") {
    return clamp(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return clamp(String(value));
  }
  if (typeof value === "boolean") {
    return clamp(String(value));
  }
  return null;
}

function buildUserTextEvidence(input: VisionReadInput): string {
  const parts = [
    `expected_tag: ${input.expectedTag}`,
    input.layoutHint ? `layout_hint: ${input.layoutHint}` : null,
    input.qualityHints?.length
      ? `quality_hints: ${input.qualityHints.slice(0, 6).join(" | ")}`
      : null,
    input.expectedLabels?.length
      ? `schedule_labels (this schedule uses these field labels — capture each one you see in the zone as a verbatim observation): ${input.expectedLabels.join(", ")}`
      : null,
    input.groundingManufacturer
      ? `grounding_manufacturer (from table parse): ${input.groundingManufacturer}`
      : null,
    input.groundingProductName
      ? `grounding_productName (from table parse): ${input.groundingProductName}`
      : null,
    input.groundingModel
      ? `grounding_model (from table parse): ${input.groundingModel}`
      : null,
    "",
    "zone TSV (grounding):",
    input.evidenceTsv ? input.evidenceTsv.slice(0, 4000) : "(empty)",
  ].filter(Boolean) as string[];
  return parts.join("\n");
}

/* ---------------------------------------------------------------------------
 * Response → ZoneReading
 * ------------------------------------------------------------------------- */

/** Schedule values that look like "no real data here" — placeholders. */
const PLACEHOLDER_VALUE = /^(?:N\/A|NA|TBD|TB[DS]|XXX|—|-|\?{2,}|NONE|UNKNOWN)$/i;

function isPlaceholderValue(v: string | null | undefined): boolean {
  if (!v) return false;
  return PLACEHOLDER_VALUE.test(v.trim());
}

/**
 * Prefer the deterministic table-parser grounding over a vision value when
 * vision returned a placeholder (N/A, TBD, XXX) but grounding has a real value.
 * Common on BPR card layouts where the orphan-tag zone spans a multi-segment
 * block and vision picks the wrong "Luminaire code: N/A" segment.
 */
function preferRealValue(
  visionValue: string | null,
  groundingValue: string | null | undefined
): string | null {
  if (visionValue && !isPlaceholderValue(visionValue)) return visionValue;
  if (groundingValue?.trim() && !isPlaceholderValue(groundingValue)) {
    return groundingValue.trim();
  }
  return visionValue ?? groundingValue ?? null;
}

function toZoneReading(
  response: VisionReadResponse,
  input: VisionReadInput,
  source: ZoneReading["source"]
): ZoneReading {
  const pageNumber = input.rects[0]?.pageNumber ?? 1;
  const expectedTagUpper = input.expectedTag.trim().toUpperCase();
  const responseTag = response.tag?.trim().toUpperCase() ?? null;
  const finalTag = responseTag || expectedTagUpper;

  // Vision-first for all three required fields, with deterministic table-parse
  // grounding as fallback. When vision returns a placeholder (N/A, TBD, XXX)
  // but grounding has a real value, prefer grounding — this catches the common
  // BPR-card orphan-tag-on-merged-block case where vision picks the wrong segment.
  const manufacturer = preferRealValue(
    trimOrNull(response.manufacturer),
    input.groundingManufacturer
  );
  const productName = preferRealValue(
    trimOrNull(response.productName),
    input.groundingProductName
  );
  const model = preferRealValue(
    trimOrNull(response.model),
    input.groundingModel
  );

  const observations: ZoneObservation[] = (response.observations ?? [])
    .map((obs) => zoneObservationSchema.safeParse({
      label: obs.label.trim(),
      value: obs.value.trim(),
    }))
    .filter((parsed) => parsed.success)
    .map((parsed) => (parsed as { success: true; data: ZoneObservation }).data);

  const conflicts: ZoneReading["extractionConflicts"] = [];
  if (
    responseTag &&
    responseTag !== expectedTagUpper &&
    !mergedTagsMatch(responseTag, expectedTagUpper)
  ) {
    conflicts.push({
      field: "tag",
      fromZoneRead: responseTag,
      fromTableParse: expectedTagUpper,
    });
  }
  if (
    input.groundingProductName &&
    productName &&
    !valuesRoughlyEqual(productName, input.groundingProductName)
  ) {
    conflicts.push({
      field: "productName",
      fromZoneRead: productName,
      fromTableParse: input.groundingProductName,
    });
  }
  if (
    input.groundingModel &&
    model &&
    !valuesRoughlyEqual(model, input.groundingModel)
  ) {
    conflicts.push({
      field: "model",
      fromZoneRead: model,
      fromTableParse: input.groundingModel,
    });
  }

  return {
    tag: finalTag,
    manufacturer,
    productName,
    model,
    pageNumber,
    rects: input.rects,
    observations,
    extractionConflicts: conflicts,
    source,
  };
}

function buildTableParseReading(input: VisionReadInput): ZoneReading {
  const pageNumber = input.rects[0]?.pageNumber ?? 1;
  return {
    tag: input.expectedTag.trim().toUpperCase(),
    manufacturer: trimOrNull(input.groundingManufacturer),
    productName: trimOrNull(input.groundingProductName),
    model: trimOrNull(input.groundingModel),
    pageNumber,
    rects: input.rects,
    observations: [],
    extractionConflicts: [],
    source: "table_parse",
    readError: false,
  };
}

function canUseTableParseOnly(input: VisionReadInput): boolean {
  if (input.layoutHint !== "vertical_table") return false;
  if (
    input.qualityHints?.some((flag) =>
      /scanned page|placeholder|configurator|merged cell|could not isolate zones/i.test(flag)
    )
  ) {
    return false;
  }
  if (!input.expectedTag?.trim()) return false;
  if (!input.groundingManufacturer?.trim()) return false;
  const hasProductOrModel = Boolean(
    input.groundingProductName?.trim() || input.groundingModel?.trim()
  );
  if (!hasProductOrModel) return false;
  if (isPlaceholderValue(input.groundingModel)) return false;
  if (isPlaceholderValue(input.groundingProductName)) return false;
  return true;
}

function trimOrNull(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

function mergedTagsMatch(a: string, b: string): boolean {
  const norm = (t: string) => t.replace(/[\s_-]/g, "").toUpperCase();
  return norm(a) === norm(b);
}

function valuesRoughlyEqual(a: string, b: string): boolean {
  const norm = (v: string) =>
    v.trim().toLowerCase().replace(/\s+/g, " ").replace(/[\s\-/]/g, "");
  return norm(a) === norm(b);
}
