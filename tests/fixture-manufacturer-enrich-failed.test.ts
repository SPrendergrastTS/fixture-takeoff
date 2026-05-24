import { describe, expect, it } from "vitest";

import { manufacturerEnrichmentLookupFailed } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";

describe("manufacturerEnrichmentLookupFailed", () => {
  it("treats low_confidence rows with OEM URLs as non-failed", () => {
    const enrichment = {
      status: "low_confidence",
      confidence: 0.74,
      productPageUrl: "https://www.acuitybrands.com/products/detail/123/gotham/evo",
      modelMatchOnPage: true,
    } satisfies FixtureManufacturerEnrichment;

    expect(manufacturerEnrichmentLookupFailed(enrichment)).toBe(false);
  });

  it("treats not_found without URLs as failed", () => {
    const enrichment = {
      status: "not_found",
      confidence: 0,
    } satisfies FixtureManufacturerEnrichment;

    expect(manufacturerEnrichmentLookupFailed(enrichment)).toBe(true);
  });
});
