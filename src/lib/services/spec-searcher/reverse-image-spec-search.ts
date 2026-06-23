import { getOpenAiApiKey } from "@/lib/env";
import {
  allowedDomainsForBrand,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { extractCitationUrls } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import { pngBufferToDataUrl } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { mapCitationUrlsToSearchResults } from "@/lib/services/spec-searcher/openai-web-search";
import { guessResultSourceType } from "@/lib/services/spec-searcher/result-ranker";
import type { AiPromptTrace, SearchResult } from "@/lib/services/spec-searcher/types";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const SEARCH_MODEL = "gpt-4o";
const SEARCH_TIMEOUT_MS = 90_000;

export function buildReferenceImageSpecSearchPromptTrace(input: {
  manufacturer: string;
  model?: string | null;
  productName?: string | null;
  manufacturerDomain?: string | null;
  imagePng: Buffer;
  intakeScheduleLines?: readonly string[];
}): AiPromptTrace & { systemPrompt: string; userPrompt: string; allowedDomains: string[] } {
  const allowedDomains = input.manufacturerDomain
    ? allowedDomainsForBrand(input.manufacturer, input.manufacturerDomain)
    : [];

  const systemPrompt = [
    "You are a lighting procurement assistant identifying ONE fixture from a schedule photo.",
    "Use web_search to find the official manufacturer product page and spec sheet PDF.",
    `Manufacturer: ${input.manufacturer}`,
    input.model ? `Schedule model / luminaire code: ${input.model}` : "",
    input.productName ? `Product range: ${input.productName}` : "",
    allowedDomains.length > 0
      ? `Prefer official domains: ${allowedDomains.join(", ")}`
      : "Prefer the manufacturer's corporate site only.",
    "Ignore Amazon, eBay, and electrical wholesalers.",
    "Return only URLs from web_search citations - do not invent paths.",
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = [
    "The attached image is cropped from the project's fixture schedule PDF.",
    "Find the matching official OEM product page and spec sheet PDF for this exact luminaire.",
    input.intakeScheduleLines?.length
      ? [
          "Schedule and project evidence:",
          ...input.intakeScheduleLines.map((line) => `- ${line}`),
        ]
      : [],
    "",
    `Search for: ${input.manufacturer} ${input.productName ?? ""} ${
      input.model ?? ""
    } product page spec sheet pdf`.trim(),
  ]
    .flat()
    .filter(Boolean)
    .join("\n");

  return {
    model: SEARCH_MODEL,
    tools: ["web_search_preview"],
    systemPrompt,
    userPrompt,
    allowedDomains,
    inputSummary: {
      manufacturer: input.manufacturer,
      model: input.model ?? null,
      productName: input.productName ?? null,
      manufacturerDomain: input.manufacturerDomain ?? null,
      intakeScheduleLineCount: input.intakeScheduleLines?.length ?? 0,
      imageBytes: input.imagePng.byteLength,
      imageContent: "schedule crop sent as input_image data URL",
    },
  };
}

/**
 * Visual OEM discovery: schedule crop + manufacturer name → web_search citations.
 * Helps brands (e.g. Linea Light) without predictable PDF URL patterns.
 */
export async function searchManufacturerSourcesWithReferenceImage(input: {
  manufacturer: string;
  model?: string | null;
  productName?: string | null;
  manufacturerDomain?: string | null;
  imagePng: Buffer;
  intakeScheduleLines?: readonly string[];
}): Promise<SearchResult[]> {
  const apiKey = await getOpenAiApiKey();

  const promptTrace = buildReferenceImageSpecSearchPromptTrace(input);
  const { allowedDomains, systemPrompt, userPrompt: userText } = promptTrace;
  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: SEARCH_MODEL,
        tools: [{ type: "web_search_preview" }],
        input: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: [
              { type: "input_text", text: userText },
              {
                type: "input_image",
                image_url: pngBufferToDataUrl(input.imagePng),
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `OpenAI image spec search request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI image spec search failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }

  let payload: {
    output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  };
  try {
    payload = (await res.json()) as typeof payload;
  } catch (error) {
    throw new Error(
      `OpenAI image spec search returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const text = (payload.output ?? [])
    .flatMap((item) => item.content ?? [])
    .map((part) => part.text ?? "")
    .join("\n");

  const urls = extractCitationUrls(text);
  if (urls.length === 0) return [];

  return mapCitationUrlsToSearchResults({
    urls,
    snippet: text.slice(0, 400),
    manufacturer: input.manufacturer,
    manufacturerDomain: input.manufacturerDomain,
    allowedDomains,
  }).map((result, index) => ({
    ...result,
    rank: index + 1,
    sourceTypeGuess:
      result.sourceTypeGuess ?? guessResultSourceType(result.url, result.snippet),
  }));
}
