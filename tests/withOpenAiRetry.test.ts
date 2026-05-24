import { describe, expect, it, vi } from "vitest";

import { OpenAiChatError, withOpenAiRetry } from "@/lib/services/openAiChat";

describe("withOpenAiRetry", () => {
  it("returns the first attempt result when it succeeds", async () => {
    const op = vi.fn(async () => "ok" as const);
    const result = await withOpenAiRetry(op, { maxAttempts: 3, baseDelayMs: 1 });
    expect(result).toBe("ok");
    expect(op).toHaveBeenCalledTimes(1);
  });

  it("retries 429 and eventually resolves", async () => {
    let calls = 0;
    const op = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        throw new OpenAiChatError("/chat/completions", 429, "rate limited");
      }
      return "recovered" as const;
    });
    const result = await withOpenAiRetry(op, { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 });
    expect(result).toBe("recovered");
    expect(op).toHaveBeenCalledTimes(3);
  });

  it("does not retry a non-retryable 400", async () => {
    const op = vi.fn(async () => {
      throw new OpenAiChatError("/chat/completions", 400, "bad request");
    });
    await expect(
      withOpenAiRetry(op, { maxAttempts: 3, baseDelayMs: 1 })
    ).rejects.toBeInstanceOf(OpenAiChatError);
    expect(op).toHaveBeenCalledTimes(1);
  });

  it("retries network errors (status=null) until exhausted", async () => {
    const op = vi.fn(async () => {
      throw new OpenAiChatError("/chat/completions", null, "fetch failed");
    });
    await expect(
      withOpenAiRetry(op, { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 2 })
    ).rejects.toBeInstanceOf(OpenAiChatError);
    expect(op).toHaveBeenCalledTimes(2);
  });
});
