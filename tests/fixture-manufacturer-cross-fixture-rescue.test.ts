import { afterAll, beforeAll, describe, it, expect } from "vitest";

import { runCrossFixtureRescueForSingleFixture } from "@/lib/services/fixtureManufacturerCrossFixtureOrchestrator.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

// These tests exercise the orchestrator wiring without making live OpenAI
// calls. Disable the API key for the duration so Phase C (reflection) and
// Phase E (LLM browse) become no-ops instead of hitting the network.
let savedOpenAiKey: string | undefined;
beforeAll(() => {
  savedOpenAiKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
});
afterAll(() => {
  if (savedOpenAiKey) process.env.OPENAI_API_KEY = savedOpenAiKey;
});

function mkLine(overrides: Partial<FixtureScheduleLineDraft> = {}): FixtureScheduleLineDraft {
  return {
    tag: "L5",
    quantity: 1,
    manufacturer: "Light Projects",
    productName: "Spot Big",
    model: "LP-SB-12",
    ...overrides,
  } as FixtureScheduleLineDraft;
}

describe("runCrossFixtureRescueForSingleFixture", () => {
  it("short-circuits with a clear diagnostic when manufacturer is missing", async () => {
    const r = await runCrossFixtureRescueForSingleFixture({
      line: mkLine({ manufacturer: undefined }),
      peerLines: [],
      site: undefined,
    });
    expect(r.diagnostic).toMatch(/no manufacturer/i);
    expect(r.summary.totalUpgraded).toBe(0);
  });

  it("reports 'no peer URL pattern detected' when same-brand peers have no usable URLs", async () => {
    const peerL4 = mkLine({
      tag: "L4",
      productName: "Mini Spot",
      model: "LP-MS-12",
      // No manufacturerEnrichment — peer has no URLs yet
    });
    const r = await runCrossFixtureRescueForSingleFixture({
      line: mkLine(),
      peerLines: [peerL4],
      site: undefined,
    });
    expect(r.summary.totalUpgraded).toBe(0);
    expect(r.diagnostic).toMatch(/no peer URL pattern detected/i);
    expect(r.diagnostic).toMatch(/1 sibling fixtures/);
  });

  it("ignores peers from a different brand", async () => {
    const peerOther = mkLine({
      tag: "X1",
      manufacturer: "Some Other Brand",
      productName: "Foo",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        productPageUrl: "https://otherbrand.com/products/foo",
        specSheetUrl: "https://otherbrand.com/downloads/foo.pdf",
        modelMatchOnPage: true,
      },
    });
    const r = await runCrossFixtureRescueForSingleFixture({
      line: mkLine(),
      peerLines: [peerOther],
      site: undefined,
    });
    // Other-brand peer must not contribute to L5's template inference
    expect(r.summary.totalUpgraded).toBe(0);
    expect(r.diagnostic).toMatch(/0 sibling fixtures/);
  });

  it("excludes the target fixture from its own peer set", async () => {
    // If the same tag appears in peerLines, it shouldn't be counted as a peer.
    const self = mkLine({
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        productPageUrl: "https://designlightprojects.co.uk/some-path/",
      },
    });
    const r = await runCrossFixtureRescueForSingleFixture({
      line: self,
      peerLines: [self],
      site: undefined,
    });
    expect(r.summary.totalUpgraded).toBe(0);
  });
});
