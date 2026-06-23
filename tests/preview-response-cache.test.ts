import { describe, expect, it } from "vitest";

import { getCachedPreviewBytes } from "@/lib/fixture-intake/preview-response-cache";

describe("preview response cache", () => {
  it("reuses successful preview renders", async () => {
    const namespace = `preview-cache-test-${Date.now()}-${Math.random()}`;
    let calls = 0;

    const first = await getCachedPreviewBytes(
      namespace,
      "fixture-page",
      async () => {
        calls += 1;
        return new Uint8Array([1, 2, 3]);
      },
      { maxEntries: 4, ttlMs: 60_000 }
    );
    const second = await getCachedPreviewBytes(
      namespace,
      "fixture-page",
      async () => {
        calls += 1;
        return new Uint8Array([4, 5, 6]);
      },
      { maxEntries: 4, ttlMs: 60_000 }
    );

    expect(first.cacheStatus).toBe("miss");
    expect(second.cacheStatus).toBe("hit");
    expect([...second.bytes]).toEqual([1, 2, 3]);
    expect(calls).toBe(1);
  });

  it("does not cache failed preview renders", async () => {
    const namespace = `preview-cache-test-${Date.now()}-${Math.random()}`;
    let calls = 0;

    await expect(
      getCachedPreviewBytes(namespace, "fixture-page", async () => {
        calls += 1;
        throw new Error("render failed");
      })
    ).rejects.toThrow("render failed");

    const recovered = await getCachedPreviewBytes(namespace, "fixture-page", async () => {
      calls += 1;
      return new Uint8Array([7]);
    });

    expect(recovered.cacheStatus).toBe("miss");
    expect([...recovered.bytes]).toEqual([7]);
    expect(calls).toBe(2);
  });
});
