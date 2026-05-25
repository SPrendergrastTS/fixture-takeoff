/**
 * Read phase — for each fixture zone identified by Survey, call the vision-
 * first reader to extract:
 *   - locked required fields: tag, productName, model
 *   - freeform observations: every other label/value visible in the zone
 *
 * Per-zone, fail-open: a single zone failure does not abort the run. If more
 * than 50% of zones fail entirely the orchestrator hard-fails the phase.
 */

import {
  PdfPageRenderCache,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import {
  extractZoneText,
  inferRowZoneForTagOnPage,
  joinMultiPageZoneText,
  type PdfPageItems,
} from "@/lib/services/fixtureScheduleAgent/zones";
import {
  readFixtureZone,
} from "@/lib/services/fixtureScheduleAgent/visionRead.service";
import {
  assertExtractionNotCancelled,
  compareLuminaireScheduleTags,
} from "@/lib/services/fixtureScheduleAgent/tools";
import { isOpenAiConfigured } from "@/lib/env";
import {
  type ScheduleSurveyReport,
  type ZoneReading,
  type ZoneRect,
} from "@/schemas/fixtureScheduleAgent";
import {
  surveyOrderedTags,
  tableParseGroundingByTag,
} from "@/lib/services/fixtureScheduleAgent/phases/survey";
import type { PageItemsAndTsv } from "@/lib/services/fixtureScheduleAgent/pdfTextItems.service";

export class ReadPhaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadPhaseError";
  }
}

export type ReadPhaseInput = {
  runId: string;
  storedPath: string;
  renderCache: PdfPageRenderCache;
  survey: ScheduleSurveyReport;
  pageItems: PageItemsAndTsv[];
  zones: Map<string, ZoneRect[]>;
  fallbackPageRects: Map<number, ZoneRect>;
  standingRulesPrompt?: string | null;
  onStep?: (step: string) => Promise<void>;
};

/** Parallel zone reads — bounded to control vision API cost. */
export const READ_ZONE_CONCURRENCY = 6;

export type ReadPhaseOutput = {
  readings: ZoneReading[];
  warnings: string[];
  /** True when most zones fell back to deterministic-only reads. */
  degraded: boolean;
};

const PHASE_HARD_FAIL_THRESHOLD = 0.5;

export async function runReadPhase(input: ReadPhaseInput): Promise<ReadPhaseOutput> {
  await input.onStep?.("read:render_pages");

  const itemsByPage = new Map<number, PdfPageItems["items"]>();
  for (const page of input.pageItems) {
    itemsByPage.set(page.pageNumber, page.items);
  }
  const tsvByPage = new Map<number, string>();
  for (const page of input.pageItems) {
    tsvByPage.set(page.pageNumber, page.tableTsv);
  }

  await input.onStep?.("read:crop_zones");

  const orderedTags = surveyOrderedTags(input.survey);
  const total = orderedTags.length;
  const grounding = tableParseGroundingByTag(input.pageItems);
  const warnings: string[] = [];
  let fullFailures = 0;

  type TagWork = {
    tag: string;
    index: number;
    rects: ZoneRect[];
    ground?: {
      manufacturer?: string | null;
      productName?: string | null;
      model?: string | null;
    };
    evidenceTsv: string;
    evidenceRawText: string;
  };

  const workItems: TagWork[] = [];
  for (let i = 0; i < orderedTags.length; i++) {
    const tag = orderedTags[i]!;
    const rects = resolveZoneRectsForTag(
      tag,
      input.zones,
      grounding,
      input.fallbackPageRects,
      input.pageItems
    );
    if (rects.length === 0) {
      warnings.push(`Read: no zone or page rect available for ${tag} — skipped.`);
      fullFailures++;
      continue;
    }
    const { evidenceTsv, evidenceRawText } = collectZoneEvidence(rects, itemsByPage);
    workItems.push({
      tag,
      index: i,
      rects,
      ground: grounding.get(tag),
      evidenceTsv,
      evidenceRawText,
    });
  }

  const readingByTag = new Map<string, ZoneReading>();

  async function readOne(item: TagWork): Promise<void> {
    await assertExtractionNotCancelled(input.runId);
    await input.onStep?.(
      `read:interpret_zone:${item.tag}:${item.index + 1}:${total}`
    );
    const ground = item.ground;
    try {
      const result = await readFixtureZone({
        storedPath: input.storedPath,
        expectedTag: item.tag,
        rects: item.rects,
        evidenceTsv: item.evidenceTsv,
        evidenceRawText: item.evidenceRawText,
        groundingManufacturer: ground?.manufacturer ?? null,
        groundingProductName: ground?.productName ?? null,
        groundingModel: ground?.model ?? null,
        layoutHint: input.survey.layoutFamily,
        qualityHints: input.survey.qualityFlags,
        expectedLabels: input.survey.observedLabels,
        standingRulesPrompt: input.standingRulesPrompt,
        renderCache: input.renderCache,
      });
      readingByTag.set(item.tag, result.reading);
      if (result.reading.readError) {
        warnings.push(`Read: ${item.tag} fell back to deterministic table parse (LLM failed).`);
        fullFailures++;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      warnings.push(`Read: ${item.tag} failed — ${msg.slice(0, 160)}.`);
      readingByTag.set(item.tag, {
        tag: item.tag,
        manufacturer: ground?.manufacturer ?? null,
        productName: ground?.productName ?? null,
        model: ground?.model ?? null,
        pageNumber: item.rects[0]!.pageNumber,
        rects: item.rects,
        observations: [],
        extractionConflicts: [],
        source: "table_parse",
        readError: true,
      });
      fullFailures++;
    }
  }

  let nextWork = 0;
  const workers = Math.min(READ_ZONE_CONCURRENCY, Math.max(1, workItems.length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const i = nextWork++;
        if (i >= workItems.length) return;
        await readOne(workItems[i]!);
      }
    })
  );

  const readings: ZoneReading[] = [];
  for (const tag of orderedTags) {
    const r = readingByTag.get(tag);
    if (r) readings.push(r);
  }

  await input.onStep?.("read:cross_check");

  // Sort readings to match schedule tag order (orderedTags is already sorted).
  readings.sort((a, b) => compareLuminaireScheduleTags(a.tag, b.tag));

  const failureRate = total === 0 ? 0 : fullFailures / total;
  if (total > 0 && failureRate > PHASE_HARD_FAIL_THRESHOLD) {
    const hint = !isOpenAiConfigured()
      ? " OPENAI_API_KEY is not configured — add it to .env.local and restart the dev server."
      : " PDF text quality may be too poor or the schedule layout is unsupported.";
    throw new ReadPhaseError(
      `Could not read ${fullFailures}/${total} fixture zones.${hint}`
    );
  }

  return {
    readings,
    warnings,
    degraded: failureRate > 0.25,
  };
}

/* ---------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

function resolveZoneRectsForTag(
  tag: string,
  zones: Map<string, ZoneRect[]>,
  grounding: Map<string, { pageNumber: number }>,
  fallbackPageRects: Map<number, ZoneRect>,
  pageItems: PageItemsAndTsv[]
): ZoneRect[] {
  const direct = zones.get(tag) ?? zones.get(tag.toUpperCase());
  if (direct && direct.length > 0) return direct;

  const tableGround = grounding.get(tag);
  if (tableGround) {
    const page = pageItems.find((p) => p.pageNumber === tableGround.pageNumber);
    if (page) {
      const inferred = inferRowZoneForTagOnPage(page, tag);
      if (inferred) return [inferred];
    }
    const fallback = fallbackPageRects.get(tableGround.pageNumber);
    if (fallback) return [fallback];
  }

  // No zone, no grounding — try the first available page rect as last resort.
  const firstPage = [...fallbackPageRects.values()][0];
  return firstPage ? [firstPage] : [];
}

function collectZoneEvidence(
  rects: ZoneRect[],
  itemsByPage: Map<number, PdfPageItems["items"]>
): { evidenceTsv: string; evidenceRawText: string } {
  if (rects.length === 1) {
    const items = itemsByPage.get(rects[0]!.pageNumber) ?? [];
    const { rawText, tsv } = extractZoneText(rects[0]!, items);
    return { evidenceTsv: tsv, evidenceRawText: rawText };
  }
  const { rawText, tsv } = joinMultiPageZoneText(rects, itemsByPage);
  return { evidenceTsv: tsv, evidenceRawText: rawText };
}
