/**
 * Generate executive fixture descriptions after PDF takeoff + OEM web enrichment.
 * Output goes in `description` only — schedule PDF text stays in `scheduleDescription`.
 */

import {
  chatCompletionJson,
  DEFAULT_TEXT_MODEL,
  type ChatMessage,
} from "@/lib/services/openAiChat";
import { isOpenAiConfigured } from "@/lib/env";
import { SCHEDULE_GAP_FIELD_KEYS } from "@/lib/services/fixtureScheduleManufacturerGaps";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const BATCH_SIZE = 8;

type BatchResponse = {
  rows?: Array<{ tag?: string; description?: string | null }>;
};

function rowEnrichmentContext(line: FixtureScheduleLineDraft): Record<string, unknown> {
  const en = line.manufacturerEnrichment;
  const specs: Record<string, string> = {};
  for (const key of SCHEDULE_GAP_FIELD_KEYS) {
    const v = line[key]?.trim();
    if (v) specs[key] = v;
  }
  for (const [k, v] of Object.entries(line.extraFields ?? {})) {
    if (v?.trim()) specs[k] = v.trim();
  }
  const filled = en?.filledFields ?? {};
  for (const key of SCHEDULE_GAP_FIELD_KEYS) {
    const v = filled[key]?.trim();
    if (v && !specs[key]) specs[key] = v;
  }
  for (const [k, v] of Object.entries(en?.filledExtraFields ?? {})) {
    if (v?.trim()) specs[k] = v.trim();
  }
  for (const [k, v] of Object.entries(en?.oemAdditionalFields ?? {})) {
    if (v?.trim()) specs[`OEM:${k}`] = v.trim();
  }

  return {
    tag: line.tag,
    quantity: line.quantity ?? 1,
    manufacturer: line.manufacturer?.trim() || null,
    productName: scheduleProductName(line) || null,
    model: scheduleModelNumber(line) || null,
    scheduleDescription: line.scheduleDescription?.trim() || null,
    location: line.roomOrArea?.trim() || null,
    resolvedModel: en?.resolvedModel?.trim() || null,
    oemStatus: en?.status ?? null,
    oemProductUrl: en?.productPageUrl ?? en?.primaryDocumentUrl ?? null,
    oemSpecUrl: en?.specSheetUrl ?? null,
    specs,
    extraFields: line.extraFields ?? {},
    oemNotes: en?.notes?.trim() || null,
    configurationItems: en?.unknownConfigurationItems ?? [],
  };
}

const EXEC_DESCRIPTION_SYSTEM_PROMPT = `You are a senior lighting procurement specialist.

You receive everything gathered for one fixture row: schedule PDF takeoff (optional columns, scheduleDescription, images metadata), plus manufacturer website/spec enrichment.

Write ONE executive description per fixture (2–4 sentences, max 480 characters) for a buy-out / submittal package.

Synthesize: manufacturer, model name, model #, key electrical and optical specs, mounting, location, and confirmed OEM facts.
Use scheduleDescription and extraFields as evidence — do not copy them verbatim.
Use ONLY facts present in the input. If OEM verification is incomplete, say so briefly.

Return JSON: { "rows": [ { "tag": "<TYPE>", "description": "<executive description>" } ] } — one entry per input tag.`;

export async function generateExecutiveDescriptionsForLines(
  lines: FixtureScheduleLineDraft[],
  options?: { onStep?: (step: string) => Promise<void> }
): Promise<{ lines: FixtureScheduleLineDraft[]; warnings: string[] }> {
  const warnings: string[] = [];
  if (!isOpenAiConfigured() || lines.length === 0) {
    return { lines, warnings };
  }

  const out = [...lines];
  const tagToIndex = new Map(out.map((l, i) => [l.tag.trim().toUpperCase(), i]));

  for (let i = 0; i < lines.length; i += BATCH_SIZE) {
    const batch = lines.slice(i, i + BATCH_SIZE);
    const batchNum = String(Math.floor(i / BATCH_SIZE) + 1);
    const totalBatches = String(Math.ceil(lines.length / BATCH_SIZE));
    await options?.onStep?.(`ai:executive_description:${batchNum}:${totalBatches}`);

    const messages: ChatMessage[] = [
      { role: "system", content: EXEC_DESCRIPTION_SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          fixtures: batch.map((line) => rowEnrichmentContext(line)),
        }),
      },
    ];

    try {
      const result = await chatCompletionJson<BatchResponse>(messages, {
        model: DEFAULT_TEXT_MODEL,
        maxOutputTokens: 4000,
        timeoutMs: 120_000,
        temperature: 0.2,
      });
      if (!Array.isArray(result.rows)) continue;
      for (const row of result.rows) {
        const tag = row.tag?.trim().toUpperCase();
        const text = row.description?.trim();
        if (!tag || !text) continue;
        const idx = tagToIndex.get(tag);
        if (idx === undefined) continue;
        out[idx] = { ...out[idx]!, description: text.slice(0, 500) };
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Executive description generation failed";
      warnings.push(msg.slice(0, 200));
    }
  }

  return { lines: out, warnings };
}
