import { describe, expect, it } from "vitest";

import { resolveManufacturerSiteProfile } from "@/lib/services/procurementAgent/router";
import {
  recommendStrategyFromProcurementMetrics,
  resetProcurementMetricsForTests,
  summarizeProcurementMetricsByDomain,
} from "@/lib/services/procurementAgent/metrics";
import { STRATEGY_ACTION_PRIORITIES } from "@/schemas/procurementAgent";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";

/** Golden rows for routing + metrics harness (no live OEM calls in unit tests). */
const GOLDEN_ROUTING: Array<{
  name: string;
  manufacturer: string;
  domain: string;
  expectedStrategy: keyof typeof STRATEGY_ACTION_PRIORITIES;
}> = [
  { name: "Peerless", manufacturer: "Peerless Lighting", domain: "peerlesslighting.com", expectedStrategy: "acuity_headless" },
  { name: "Acuity", manufacturer: "Lithonia", domain: "lithonia.com", expectedStrategy: "acuity_headless" },
  { name: "WE-EF", manufacturer: "WE-EF", domain: "we-ef.com", expectedStrategy: "headless_browse" },
  { name: "Generic", manufacturer: "Unknown Brand", domain: "example-lighting.com", expectedStrategy: "search_first" },
];

function site(domain: string, allowedDomains?: string[]): OfficialManufacturerSite {
  return {
    manufacturer: "Test",
    officialDomain: domain,
    allowedDomains: allowedDomains ?? [domain],
    confidence: 0.9,
    notes: null,
  };
}

describe("procurement agent eval harness", () => {
  it("routes golden brands to expected navigation strategies", async () => {
    for (const row of GOLDEN_ROUTING) {
      const profile = await resolveManufacturerSiteProfile({
        site: site(row.domain),
        manufacturerDisplayName: row.manufacturer,
      });
      expect(profile.strategy, row.name).toBe(row.expectedStrategy);
      expect(STRATEGY_ACTION_PRIORITIES[profile.strategy].length).toBeGreaterThan(0);
    }
  });

  it("routes Peerless via acuitybrands allowed domain even when official domain is peerlesslighting.com", async () => {
    const profile = await resolveManufacturerSiteProfile({
      site: site("peerlesslighting.com", ["peerlesslighting.com", "acuitybrands.com"]),
      manufacturerDisplayName: "Peerless Lighting",
    });
    expect(profile.strategy).toBe("acuity_headless");
    expect(STRATEGY_ACTION_PRIORITIES[profile.strategy][0]).toBe("acuity_headless_search");
  });

  it("summarizes metrics by domain after recorded attempts", async () => {
    resetProcurementMetricsForTests();
    const { recordProcurementMetric } = await import(
      "@/lib/services/procurementAgent/metrics"
    );
    recordProcurementMetric({
      domain: "we-ef.com",
      strategy: "headless_browse",
      verified: true,
      actions: ["ai_web_search", "headless_spec_browse", "capture_proof"],
      durationMs: 4200,
    });
    recordProcurementMetric({
      domain: "we-ef.com",
      strategy: "headless_browse",
      verified: false,
      actions: ["ai_web_search"],
      durationMs: 1800,
    });
    const summary = summarizeProcurementMetricsByDomain();
    expect(summary["we-ef.com"]?.attempts).toBe(2);
    expect(summary["we-ef.com"]?.verified).toBe(1);
    expect(summary["we-ef.com"]?.avgDurationMs).toBe(3000);
    expect(summary["we-ef.com"]?.bestStrategy).toBe("headless_browse");
  });

  it("recommends strategy from persisted metrics for unknown domains", () => {
    const strategy = recommendStrategyFromProcurementMetrics("prulite.com", {
      "prulite.com": {
        attempts: 4,
        verified: 3,
        avgDurationMs: 5000,
        bestStrategy: "headless_browse",
        bestStrategyVerifiedRate: 0.75,
      },
    });
    expect(strategy).toBe("headless_browse");
  });
});

describe("golden OEM order-code decode scenarios", () => {
  it("scores OPM4 partial configuration from ordering guide", async () => {
    const { assessModelConfiguration, MODEL_CONFIG_INCOMPLETE_THRESHOLD } = await import(
      "@/lib/services/fixtureManufacturerModelConfiguration.service"
    );
    const specText = `--- Page 1 ---
Catalog Number Configuration Guide
OPM4  LLP  16FT  MSL8  80CRI  40K  277V
`;
    const assessment = assessModelConfiguration({
      scheduleModel: "OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 277",
      specText,
      catalogEval: {
        tier: "configurable",
        acceptForEnrichment: true,
        gapTokens: ["I910LMF"],
        oemCandidate: null,
      },
    });
    expect(assessment.completeness).toBeGreaterThanOrEqual(MODEL_CONFIG_INCOMPLETE_THRESHOLD);
  });

  it("scores P43 configurable order code segments", async () => {
    const { assessModelConfiguration } = await import(
      "@/lib/services/fixtureManufacturerModelConfiguration.service"
    );
    const specText = `--- Page 1 ---
Model Number / Ordering Guide
P43 D1W SO R FLSH 40K 277
Distribution  SO=Square  R=Round
Finish  FLSH=Flush
`;
    const assessment = assessModelConfiguration({
      scheduleModel: "P43 D1W SO R FLSH 40K 277",
      specText,
      catalogEval: {
        tier: "configurable",
        acceptForEnrichment: true,
        gapTokens: [],
        oemCandidate: null,
      },
    });
    expect(assessment.completeness).toBeGreaterThanOrEqual(0.5);
  });
});
