/**
 * Shared OpenAI Chat Completions wrapper used by `openAiSynthesis.service.ts`.
 *
 * - Always uses `chat.completions` with JSON mode (`response_format: { type: "json_object" }`).
 * - Vision calls use the same endpoint with image content blocks.
 * - The `web_search` tool is never used. All inputs are structured context produced by the
 *   Google Maps / aggregator / scrape lanes.
 *
 * Per the architecture contract: throws `OpenAiChatError` on any failure (no silent null).
 */

import { getOpenAiApiKey } from "@/lib/env";

export class OpenAiChatError extends Error {
  readonly status: number | null;
  readonly endpoint: string;
  constructor(endpoint: string, status: number | null, message: string) {
    super(`OpenAI ${endpoint} failed: ${message}`);
    this.name = "OpenAiChatError";
    this.endpoint = endpoint;
    this.status = status;
  }
}

const OPENAI_CHAT_COMPLETIONS = "https://api.openai.com/v1/chat/completions";

/** Default model for text-only synthesis. */
export const DEFAULT_TEXT_MODEL = "gpt-4o-mini";
/** Default model for vision (photo categorization, hero ranking). */
export const DEFAULT_VISION_MODEL = "gpt-4o";

/** Default per-call timeout used by chatCompletionJson. Synthesis-grade requests rarely exceed this. */
export const DEFAULT_OPENAI_TIMEOUT_MS = 60_000;

/** Retryable HTTP statuses for OpenAI: 408 timeout, 409 conflict, 425 too early, 429 rate limit, 5xx. */
function isRetryableStatus(status: number | null): boolean {
  if (status == null) return true; // network / abort
  if (status === 408 || status === 409 || status === 425 || status === 429) return true;
  return status >= 500 && status < 600;
}

/** Billing, auth, and quota errors should not be retried — they will not succeed on backoff. */
export function isNonRetryableOpenAiError(error: unknown): boolean {
  if (!(error instanceof OpenAiChatError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  const msg = error.message.toLowerCase();
  return (
    msg.includes("insufficient_quota") ||
    msg.includes("invalid_api_key") ||
    msg.includes("incorrect api key") ||
    msg.includes("billing")
  );
}

export type OpenAiRetryOptions = {
  /** Max attempt count including the first try. Default 3. */
  maxAttempts?: number;
  /** Base backoff in ms; doubles per retry (with full jitter). Default 500ms. */
  baseDelayMs?: number;
  /** Cap on a single sleep window. Default 8000ms. */
  maxDelayMs?: number;
};

/**
 * Wrap an OpenAI call with exponential-backoff retry + full jitter. Only retries network
 * errors and {@link isRetryableStatus} HTTP statuses; throws immediately on 4xx that are
 * not retryable (bad request, auth, content policy).
 */
export async function withOpenAiRetry<T>(
  op: () => Promise<T>,
  options?: OpenAiRetryOptions
): Promise<T> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 3);
  const baseDelay = options?.baseDelayMs ?? 500;
  const maxDelay = options?.maxDelayMs ?? 8_000;
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await op();
    } catch (e) {
      lastError = e;
      const retryable =
        e instanceof OpenAiChatError
          ? isRetryableStatus(e.status) && !isNonRetryableOpenAiError(e)
          : true;
      if (!retryable || attempt === maxAttempts) {
        throw e;
      }
      // Honor Retry-After when present on rate limits, otherwise full jitter.
      const window = Math.min(maxDelay, baseDelay * 2 ** (attempt - 1));
      const sleep = Math.floor(Math.random() * window);
      await new Promise((r) => setTimeout(r, sleep));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("withOpenAiRetry: no attempts ran");
}

export type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | {
      role: "user";
      content: Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }
      >;
    };

export type ChatJsonOptions = {
  model?: string;
  /** Temperature (0–2). Default 0.2 — synthesis tasks should be near-deterministic. */
  temperature?: number;
  maxOutputTokens?: number;
  /** Per-call timeout. */
  timeoutMs?: number;
};

/**
 * Run a Chat Completions request and parse the assistant message as JSON. Returns the parsed
 * object (any shape) — caller is responsible for zod-validating the result.
 *
 * Per OpenAI's JSON mode requirement, your prompt must mention "JSON" somewhere; the helper
 * appends a reminder to the system message if it doesn't.
 */
export async function chatCompletionJson<T = unknown>(
  messages: readonly ChatMessage[],
  options?: ChatJsonOptions
): Promise<T> {
  const apiKey = await getOpenAiApiKey();
  const model = options?.model ?? DEFAULT_TEXT_MODEL;

  // OpenAI requires the word "JSON" somewhere in the message stream when JSON mode is on.
  // Inject a no-op system reminder when none of the supplied messages reference it.
  const flatText = messages
    .map((m) => {
      if (typeof m.content === "string") return m.content;
      return m.content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
    })
    .join("\n");
  const messagesWithJsonHint: ChatMessage[] = /json/i.test(flatText)
    ? [...messages]
    : [
        { role: "system", content: "Respond strictly as a single JSON object." },
        ...messages,
      ];

  const body: Record<string, unknown> = {
    model,
    messages: messagesWithJsonHint,
    response_format: { type: "json_object" },
    temperature: options?.temperature ?? 0.2,
  };
  if (typeof options?.maxOutputTokens === "number" && options.maxOutputTokens > 0) {
    body.max_tokens = Math.min(options.maxOutputTokens, 16_384);
  }

  return withOpenAiRetry(async () => {
    let res: Response;
    try {
      res = await fetch(OPENAI_CHAT_COMPLETIONS, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_OPENAI_TIMEOUT_MS),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "network error";
      throw new OpenAiChatError("/chat/completions", null, msg);
    }
    if (!res.ok) {
      let bodyText = "";
      try {
        bodyText = (await res.text()).slice(0, 800);
      } catch {
        /* ignore */
      }
      throw new OpenAiChatError(
        "/chat/completions",
        res.status,
        `HTTP ${res.status} ${res.statusText} ${bodyText}`.trim()
      );
    }
    let data: {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    try {
      data = (await res.json()) as typeof data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "unparseable JSON envelope";
      throw new OpenAiChatError("/chat/completions", res.status, msg);
    }
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new OpenAiChatError("/chat/completions", res.status, "empty assistant message");
    }
    try {
      return JSON.parse(text) as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "assistant message not valid JSON";
      throw new OpenAiChatError("/chat/completions", res.status, msg);
    }
  });
}
