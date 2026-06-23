import { afterEach, describe, expect, it, vi } from "vitest";

import { runManufacturerLookupAgent } from "@/lib/services/fixtureScheduleExtractionAgent.service";
import { officialManufacturerSiteSchema } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

vi.mock("@/lib/services/fixtureManufacturerAcuityHeadlessSearch.service", () => ({
  acuityHeadlessSearchFromLine: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/services/fixtureManufacturerDeterministicSearch.service", () => ({
  deterministicManufacturerProductSearch: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/services/fixtureManufacturerLlmBrowse.service", () => ({
  resolveSpecSheetViaLlmBrowse: vi.fn().mockResolvedValue({ pdfFinalUrl: null }),
}));

vi.mock("@/lib/services/openAiFixtureManufacturerEnrich.service", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/lib/services/openAiFixtureManufacturerEnrich.service")
  >();
  return {
    ...actual,
    searchFixtureOnManufacturerSiteWithRetry: vi.fn().mockResolvedValue(null),
    searchFixtureOnManufacturerSite: vi.fn().mockResolvedValue(null),
  };
});

describe("runManufacturerLookupAgent", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("continues past deterministic null search without throwing", async () => {
    vi.stubEnv("LEAN_FIXTURE_PIPELINE", "0");

    const line = {
      tag: "L4A",
      manufacturer: "PRUDENTIAL LIGHTING",
      model: "P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW SC X3B UNV DM01",
      scheduleDescription: "4\" WIDE PERIMETER WALL-TO-WALL LINEAR RECESSED",
    } satisfies FixtureScheduleLineDraft;

    const site = officialManufacturerSiteSchema.parse({
      manufacturer: "PRUDENTIAL LIGHTING",
      officialDomain: "prulite.com",
      allowedDomains: ["prulite.com", "www.prulite.com", "prudentiallighting.com"],
      homepageUrl: "https://www.prulite.com/",
      confidence: 0.95,
    });

    const result = await runManufacturerLookupAgent({
      line,
      site,
      scheduleExtraFieldKeys: [],
    });

    expect(result.line.manufacturerEnrichment?.status).toBe("not_found");
    expect(result.line.manufacturerEnrichment?.notes).not.toContain("specSheetUrl");
    expect(result.trace.oemAttempts?.map((a) => a.strategy)).toEqual([
      "ai_web_search",
      "deterministic_oem_search",
      "product_name_only",
      "brand_anchor_retry",
    ]);
    expect(result.failed).toBe(true);
  });
});
