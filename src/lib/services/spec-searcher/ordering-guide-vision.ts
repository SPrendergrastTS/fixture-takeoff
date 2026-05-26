/**
 * Vision fallback for OEM ordering guides when PDF text/TSV parsing finds segment
 * names but misses option codes (common on multi-column spec sheets).
 */

import { z } from "zod";

import {
  detectOrderingGuideViewportRect,
  loadPdfPageViewportItems,
} from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import { fetchDocumentWithCap, safeHttpsUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  chatCompletionJson,
  DEFAULT_VISION_MODEL,
  isNonRetryableOpenAiError,
  type ChatMessage,
} from "@/lib/services/openAiChat";
import {
  pngBufferToDataUrl,
  renderPdfPageRegionFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { isOpenAiConfigured } from "@/lib/env";
import type { OrderingGuide, OrderingGuideSegment } from "@/lib/services/spec-searcher/types";

const ORDERING_GUIDE_VISION_SCHEMA = z.object({
  segments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        allowedValues: z.array(z.string().trim().min(1).max(24)).max(32),
      })
    )
    .max(12),
});

const ORDERING_GUIDE_VISION_PROMPT = `You read ONE cropped region from a lighting fixture OEM spec sheet ordering guide.

Return JSON:
{
  "segments": [
    { "name": "<segment label>", "allowedValues": ["<order code>", "..."] }
  ]
}

Rules:
1. Only include segments visible in the image (e.g. Cable Type, Colour, Beam, Finish, Voltage, Options).
2. allowedValues are the ORDER CODES from the table — short tokens like 0, 927, 30, 2, 2A, MVOLT — NOT prose descriptions.
3. Preserve code spelling exactly as printed (2A stays 2A, 20T stays 20T).
4. Do not invent segments or values. If a column is unreadable, omit it.
5. Ignore photometric data, drivers, accessories, and narrative paragraphs outside the option tables.`;

export function orderingGuideNeedsVisionEnrichment(guide: OrderingGuide): boolean {
  if (guide.segments.length === 0) return false;
  return guide.segments.some((segment) => segment.allowedValues.length < 2);
}

function mergeVisionSegments(
  guide: OrderingGuide,
  visionSegments: OrderingGuideSegment[]
): OrderingGuide {
  const byName = new Map(visionSegments.map((segment) => [segment.name.toLowerCase(), segment]));

  const segments = guide.segments.map((segment) => {
    const vision =
      byName.get(segment.name.toLowerCase()) ??
      [...byName.values()].find((entry) =>
        entry.name.toLowerCase().includes(segment.name.toLowerCase())
      );
    if (!vision || vision.allowedValues.length === 0) return segment;
    if (segment.allowedValues.length >= vision.allowedValues.length) return segment;

    const merged = dedupeValues([...segment.allowedValues, ...vision.allowedValues]);
    return {
      ...segment,
      allowedValues: merged,
      evidence: `${segment.evidence} · vision-enriched`,
    };
  });

  return { ...guide, segments };
}

export async function enrichOrderingGuideFromVision(input: {
  specSheetUrl: string;
  pdfBytes?: Uint8Array;
  pageNumber: number;
  guide: OrderingGuide;
  specText?: string;
}): Promise<OrderingGuide> {
  if (!isOpenAiConfigured() || !orderingGuideNeedsVisionEnrichment(input.guide)) {
    return input.guide;
  }

  let pdfBytes = input.pdfBytes;
  if (!pdfBytes?.length) {
    const safe = safeHttpsUrl(input.specSheetUrl);
    if (!safe) return input.guide;
    const fetched = await fetchDocumentWithCap(safe);
    if (fetched.kind !== "pdf") return input.guide;
    pdfBytes = new Uint8Array(fetched.bytes);
  }

  const pageNumber = Math.max(1, input.pageNumber);
  const { items, width, height } = await loadPdfPageViewportItems(pdfBytes, pageNumber);
  const cropRect = detectOrderingGuideViewportRect(items, width, height);
  if (!cropRect) return input.guide;

  const png = await renderPdfPageRegionFromBytes(pdfBytes, pageNumber, cropRect, {
    dpi: 150,
    maxPixelWidth: 1400,
  });

  const userContent: ChatMessage["content"] = [
    {
      type: "text",
      text: [
        "Extract ordering-guide segment option codes from this spec sheet crop.",
        input.specText
          ? `\nPartial text parse (may be misaligned):\n${input.specText.slice(0, 2500)}`
          : "",
        `\nSegments already detected (may lack values): ${input.guide.segments
          .map((segment) => segment.name)
          .join(", ")}`,
      ]
        .filter(Boolean)
        .join("\n"),
    },
    {
      type: "image_url",
      image_url: { url: pngBufferToDataUrl(Buffer.from(png)), detail: "high" },
    },
  ];

  try {
    const raw = await chatCompletionJson<unknown>(
      [
        { role: "system", content: ORDERING_GUIDE_VISION_PROMPT },
        { role: "user", content: userContent as never },
      ],
      {
        model: DEFAULT_VISION_MODEL,
        temperature: 0.1,
        maxOutputTokens: 900,
        timeoutMs: 90_000,
      }
    );

    const parsed = ORDERING_GUIDE_VISION_SCHEMA.parse(raw);
    const visionSegments: OrderingGuideSegment[] = parsed.segments.map((segment, index) => ({
      name: segment.name,
      position: index,
      allowedValues: dedupeValues(segment.allowedValues),
      required: true,
      evidence: "Vision read of ordering-guide crop",
    }));

    return mergeVisionSegments(input.guide, visionSegments);
  } catch (error) {
    if (isNonRetryableOpenAiError(error)) throw error;
    return input.guide;
  }
}

function dedupeValues(values: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
