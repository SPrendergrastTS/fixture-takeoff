/**
 * Sheet-index / Table of Contents vision scan for long CD sets.
 *
 * For a document of more than ~10 candidate pages, instead of scoring every
 * page individually we render the first 6 + last 3 pages and ask the vision
 * LLM which sheet numbers in the index correspond to:
 *   - the lighting fixture schedule
 *   - reflected ceiling plans
 *   - the Division 26 / Section 26 lighting spec section
 *   - bound cut sheets
 *
 * The output is a set of *page-number ranges* — narrowed candidates that the
 * Discover phase then verifies against the actual scored pages.
 */

import { z } from "zod";

import {
  chatCompletionJson,
  DEFAULT_VISION_MODEL,
  type ChatMessage,
} from "@/lib/services/openAiChat";
import {
  PdfPageRenderCache,
  pngBufferToDataUrl,
  renderPdfPage,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";

const tocPageHintSchema = z.object({
  schedulePageNumbers: z.array(z.number().int().min(1)).max(40).default([]),
  rcpPageNumbers: z.array(z.number().int().min(1)).max(40).default([]),
  specSectionPageNumbers: z.array(z.number().int().min(1)).max(40).default([]),
  cutSheetPageNumbers: z.array(z.number().int().min(1)).max(40).default([]),
  rationale: z.string().trim().max(800).optional(),
});

export type TocPageHint = z.infer<typeof tocPageHintSchema>;

const TOC_SYSTEM_PROMPT = `You are a senior electrical / lighting submittal coordinator inspecting an architectural drawing set's sheet index.

Identify which sheet numbers contain:
- a lighting fixture / luminaire schedule (called LIGHTING SCHEDULE, LUMINAIRE SCHEDULE, FIXTURE SCHEDULE, etc.)
- reflected ceiling plans (RCPs / E-RCP / LRCP)
- the Division 26 / Section 26 50 00 lighting specification (prose)
- bound cut sheets / spec sheets for lighting fixtures

Look only at the supplied page images (these are the cover / sheet index / table of contents at the start and end of the PDF, plus optional spec contents pages).

Use the absolute PDF page numbers I provide (not sheet ids like "E-501"). If the same drawing appears on multiple sheets, return every page that hosts it.

Return JSON of this exact shape:
{
  "schedulePageNumbers": number[],
  "rcpPageNumbers": number[],
  "specSectionPageNumbers": number[],
  "cutSheetPageNumbers": number[],
  "rationale": "1-3 sentences explaining your choices"
}

If a category isn't present, return an empty array. Never invent page numbers — pages must be drawn from the inputs you saw.`;

export type TocScanResult = {
  hint: TocPageHint;
  toggledPages: number[];
};

/** Render selected TOC pages to images and ask the vision LLM to classify. */
export async function findTableOfContentsPages(
  storedPath: string,
  cache: PdfPageRenderCache,
  options: {
    pageCount: number;
    /** Pages to inspect — default: first 6 + last 3 within bounds. */
    pageNumbers?: number[];
    /** Render DPI for TOC pages — low is fine, these are text-heavy. */
    dpi?: number;
  }
): Promise<TocScanResult | null> {
  if (options.pageCount === 0) return null;

  const pageNumbers =
    options.pageNumbers ?? defaultTocPageNumbers(options.pageCount);
  if (pageNumbers.length === 0) {
    return null;
  }

  const imageBlocks: Array<{
    type: "image_url";
    image_url: { url: string; detail: "low" | "high" | "auto" };
  }> = [];
  const seen: number[] = [];

  for (const pageNumber of pageNumbers) {
    try {
      const buffer = await renderPdfPage(storedPath, pageNumber, cache, {
        dpi: options.dpi ?? 110,
        maxPixelWidth: 1100,
      });
      imageBlocks.push({
        type: "image_url",
        image_url: {
          url: pngBufferToDataUrl(buffer),
          detail: "low",
        },
      });
      seen.push(pageNumber);
    } catch {
      // Skip unrenderable pages; vision call still works with the rest.
    }
  }

  if (imageBlocks.length === 0) return null;

  const userContent: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string; detail: "low" | "high" | "auto" } }
  > = [
    {
      type: "text",
      text: `Sheet index / cover pages from a drawing set. Page numbers below correspond to the PDF page index (1-based), in order: ${seen.join(", ")}.\n\nReturn JSON of which page numbers contain each category, per the system instructions.`,
    },
    ...imageBlocks,
  ];

  const messages: ChatMessage[] = [
    { role: "system", content: TOC_SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];

  try {
    const raw = await chatCompletionJson<unknown>(messages, {
      model: DEFAULT_VISION_MODEL,
      temperature: 0.1,
      maxOutputTokens: 600,
      timeoutMs: 60_000,
    });

    const parsed = tocPageHintSchema.safeParse(raw);
    if (!parsed.success) return null;

    return {
      hint: clampHintToPageBounds(parsed.data, options.pageCount),
      toggledPages: seen,
    };
  } catch (error) {
    rethrowIfKeyVaultSecretError(error);
    throw error;
  }
}

export function defaultTocPageNumbers(pageCount: number): number[] {
  if (pageCount <= 0) return [];
  if (pageCount <= 9) {
    return Array.from({ length: pageCount }, (_, i) => i + 1);
  }
  const start = [1, 2, 3, 4, 5, 6].filter((n) => n <= pageCount);
  const end = [pageCount - 2, pageCount - 1, pageCount].filter((n) => n > 6);
  return [...new Set([...start, ...end])].sort((a, b) => a - b);
}

function clampHintToPageBounds(
  hint: TocPageHint,
  pageCount: number
): TocPageHint {
  const clamp = (nums: number[]) =>
    [...new Set(nums.filter((n) => n >= 1 && n <= pageCount))].sort(
      (a, b) => a - b
    );
  return {
    schedulePageNumbers: clamp(hint.schedulePageNumbers),
    rcpPageNumbers: clamp(hint.rcpPageNumbers),
    specSectionPageNumbers: clamp(hint.specSectionPageNumbers),
    cutSheetPageNumbers: clamp(hint.cutSheetPageNumbers),
    rationale: hint.rationale,
  };
}
