import { z } from "zod";

import {
  pngBufferToDataUrl,
  renderPdfPagesFromBytes,
} from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import {
  chatCompletionJson,
  DEFAULT_VISION_MODEL,
  type ChatMessage,
} from "@/lib/services/openAiChat";

export const LITE_OCR_MAX_PAGES_PER_FILE = 8;
const LITE_OCR_PAGE_DPI = 150;
const LITE_OCR_MAX_PIXEL_WIDTH = 1800;
const LITE_OCR_MAX_OUTPUT_TOKENS = 2400;
const LITE_OCR_MAX_LINES = 36;
const LITE_OCR_MAX_LINE_CHARS = 220;
const LITE_OCR_TIMEOUT_MS = 90_000;

const liteOcrPageResponseSchema = z.object({
  text: z.string().optional().default(""),
  lines: z.array(z.string()).optional().default([]),
  warnings: z.array(z.string()).optional().default([]),
});

export type LiteOcrPageResult = {
  pageNumber: number;
  lines: string[];
  warnings: string[];
};

export async function runLitePdfOcr(
  bytes: Buffer | Uint8Array,
  pageNumbers: number[]
): Promise<LiteOcrPageResult[]> {
  const uniquePageNumbers = [...new Set(pageNumbers)]
    .filter((pageNumber) => Number.isInteger(pageNumber) && pageNumber > 0)
    .slice(0, LITE_OCR_MAX_PAGES_PER_FILE);
  if (uniquePageNumbers.length === 0) return [];

  const renderedPages = await renderPdfPagesFromBytes(toPdfRenderBytes(bytes), uniquePageNumbers, {
    dpi: LITE_OCR_PAGE_DPI,
    maxPixelWidth: LITE_OCR_MAX_PIXEL_WIDTH,
  });

  const results: LiteOcrPageResult[] = [];
  for (const page of renderedPages) {
    results.push(await runLitePageOcr(page.pageNumber, page.buffer));
  }
  return results;
}

function toPdfRenderBytes(bytes: Buffer | Uint8Array): Uint8Array {
  return Uint8Array.from(bytes);
}

async function runLitePageOcr(pageNumber: number, png: Buffer): Promise<LiteOcrPageResult> {
  let lastError: unknown = null;
  for (const mode of ["focused", "strict"] as const) {
    try {
      const raw = await chatCompletionJson<unknown>(liteOcrMessages(pageNumber, png, mode), {
        model: DEFAULT_VISION_MODEL,
        temperature: 0,
        maxOutputTokens: mode === "focused" ? LITE_OCR_MAX_OUTPUT_TOKENS : 1200,
        timeoutMs: LITE_OCR_TIMEOUT_MS,
      });
      const parsed = liteOcrPageResponseSchema.parse(raw);
      return {
        pageNumber,
        lines: normalizeLiteOcrLines(parsed.lines.length > 0 ? parsed.lines : parsed.text),
        warnings: parsed.warnings.map(cleanLiteOcrLine).filter(Boolean).slice(0, 2),
      };
    } catch (error) {
      lastError = error;
    }
  }

  return {
    pageNumber,
    lines: [],
    warnings: [liteOcrFailureWarning(pageNumber, lastError)],
  };
}

function liteOcrFailureWarning(pageNumber: number, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/json|unterminated|unexpected end|parse|valid json/i.test(message)) {
    return `Page ${pageNumber}: OCR response was too long or malformed.`;
  }
  return `Page ${pageNumber}: OCR did not complete.`;
}

function liteOcrMessages(
  pageNumber: number,
  png: Buffer,
  mode: "focused" | "strict"
): ChatMessage[] {
  const maxLines = mode === "focused" ? LITE_OCR_MAX_LINES : 20;
  const maxChars = mode === "focused" ? LITE_OCR_MAX_LINE_CHARS : 160;
  const retryInstruction =
    mode === "strict"
      ? "This is a retry after malformed JSON. Be much shorter and make the JSON parse."
      : "";

  return [
    {
      role: "system",
      content: [
        "You perform compact OCR for lighting fixture takeoff.",
        "Return JSON only.",
        `Return at most ${maxLines} lines and keep each line under ${maxChars} characters.`,
        "Do not transcribe the whole sheet.",
        "Do not infer, summarize, classify symbols, read legends, or guess missing values.",
        "Preserve visible row text for fixture schedules, quote tables, tags, quantities, model numbers, manufacturers, prices, lead times, and notes.",
        "Prefer tabular row order. Use one string per row or clearly related wrapped row.",
        retryInstruction,
      ]
        .filter(Boolean)
        .join("\n"),
    },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: [
            `OCR page ${pageNumber}.`,
            'Return {"lines":["..."],"warnings":["..."]}.',
            "If no fixture-relevant readable text is visible, return empty lines and one short warning.",
          ].join("\n"),
        },
        {
          type: "image_url",
          image_url: { url: pngBufferToDataUrl(png), detail: "high" },
        },
      ],
    },
  ];
}

function normalizeLiteOcrLines(value: string[] | string): string[] {
  const rawLines = Array.isArray(value) ? value : value.replace(/\r/g, "\n").split(/\n+/);
  return dedupeLiteOcrLines(
    rawLines
      .flatMap((line) => line.replace(/\r/g, "\n").split(/\n+/))
      .map((line) => cleanLiteOcrLine(line).slice(0, LITE_OCR_MAX_LINE_CHARS))
      .filter(isUsefulLiteOcrLine)
  ).slice(0, LITE_OCR_MAX_LINES);
}

function cleanLiteOcrLine(line: string): string {
  return line.replace(/\s+/g, " ").trim();
}

function isUsefulLiteOcrLine(line: string): boolean {
  if (!/[A-Za-z0-9]/.test(line)) return false;
  if (line.length >= 8) return true;
  return /\b[A-Z]{0,3}\d{1,4}[A-Z]?\b/i.test(line);
}

function dedupeLiteOcrLines(lines: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const trimmed = line.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
