import { describe, expect, it } from "vitest";

import {
  buildMappingPrompt,
  filterConfiguratorGroups,
  validateOemProductPageCandidate,
  type ConfiguratorGroup,
} from "@/lib/services/fixtureManufacturerConfigurator.service";
import { urlsFailedVerification } from "@/lib/services/fixtureManufacturerCrossFixture.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function mkLine(overrides: Partial<FixtureScheduleLineDraft> = {}): FixtureScheduleLineDraft {
  return {
    tag: "L12",
    quantity: 1,
    manufacturer: "Stoane Lighting",
    productName: "Mushroom",
    model: "STO-OOOnnn-001N",
    wattage: "12W",
    voltage: "230V",
    colorTemp: "3000K",
    mounting: "Spike",
    extraFields: { Finish: "Anthracite" },
    ...overrides,
  } as FixtureScheduleLineDraft;
}

const groups: ConfiguratorGroup[] = [
  {
    label: "Length",
    kind: "buttons",
    options: [
      { label: "305mm", selected: true },
      { label: "505mm", selected: false },
      { label: "755mm", selected: false },
    ],
  },
  {
    label: "Wattage",
    kind: "select",
    options: [
      { label: "8W", selected: false },
      { label: "12W", selected: false },
      { label: "24W", selected: false },
    ],
  },
  {
    label: "Colour Temperature",
    kind: "buttons",
    options: [
      { label: "2700K", selected: false },
      { label: "3000K", selected: true },
      { label: "4000K", selected: false },
    ],
  },
  {
    label: "Finish",
    kind: "buttons",
    options: [
      { label: "Anthracite", selected: false },
      { label: "Black", selected: false },
      { label: "White", selected: false },
    ],
  },
];

describe("buildMappingPrompt", () => {
  it("includes every populated schedule field in the user prompt", () => {
    const { systemPrompt, userPrompt } = buildMappingPrompt({ line: mkLine(), groups });
    expect(systemPrompt).toMatch(/procurement assistant/i);
    expect(userPrompt).toContain('wattage = "12W"');
    expect(userPrompt).toContain('voltage = "230V"');
    expect(userPrompt).toContain('colorTemp = "3000K"');
    expect(userPrompt).toContain('Finish = "Anthracite"');
  });

  it("canonicalizes duplicate extra fields in the user prompt", () => {
    const { userPrompt } = buildMappingPrompt({
      line: mkLine({
        extraFields: {
          "IP rating": "IP66",
          "Ingress protection": "IP66",
          "Colour rendering (CRI)": "80+ CRI",
          Productname: "duplicate identity",
        },
      }),
      groups,
    });

    expect(userPrompt).toContain('IP = "IP66"');
    expect(userPrompt).toContain('CRI = "80+"');
    expect(userPrompt).not.toContain("IP rating");
    expect(userPrompt).not.toContain("Ingress protection");
    expect(userPrompt).not.toContain("Productname");
  });

  it("includes every configurator group with its options + selection marker", () => {
    const { userPrompt } = buildMappingPrompt({ line: mkLine(), groups });
    expect(userPrompt).toContain('"Length" (buttons)');
    expect(userPrompt).toContain('* "305mm"'); // currently selected
    expect(userPrompt).toContain('- "505mm"'); // not selected
    expect(userPrompt).toContain('"Wattage" (select)');
    expect(userPrompt).toContain('"Colour Temperature" (buttons)');
  });

  it("instructs the model not to invent option labels", () => {
    const { systemPrompt } = buildMappingPrompt({ line: mkLine(), groups });
    expect(systemPrompt).toMatch(/NEVER invent/i);
  });

  it("handles a line with no spec fields populated", () => {
    const empty: FixtureScheduleLineDraft = {
      tag: "L12",
      quantity: 1,
    } as FixtureScheduleLineDraft;
    const { userPrompt } = buildMappingPrompt({ line: empty, groups });
    expect(userPrompt).toContain("no spec fields populated");
  });

  it("instructs the model to map vocab equivalences", () => {
    const { systemPrompt } = buildMappingPrompt({ line: mkLine(), groups });
    expect(systemPrompt).toMatch(/12W.*12 W.*12 Watt/i);
    expect(systemPrompt).toMatch(/3000K.*3000 K/i);
  });

  it("instructs the model to skip groups without a confident schedule value", () => {
    const { systemPrompt } = buildMappingPrompt({ line: mkLine(), groups });
    expect(systemPrompt).toMatch(/skip that group|add it to.*unmapped/i);
  });
});

describe("filterConfiguratorGroups", () => {
  it("removes navigation chrome and action rows", () => {
    const noisy: ConfiguratorGroup[] = [
      {
        label: "CONTACT US",
        kind: "buttons",
        options: [{ label: "Public Pricelist", selected: false }, { label: "All Products", selected: false }],
      },
      {
        label: "Length",
        kind: "buttons",
        options: [{ label: "755mm", selected: false }, { label: "1005mm", selected: false }],
      },
      {
        label: "STD-000411-0165",
        kind: "buttons",
        options: [
          { label: "Get Part Number", selected: false },
          { label: "Print Product PDF Report", selected: false },
        ],
      },
    ];
    const filtered = filterConfiguratorGroups(noisy);
    expect(filtered.map((g) => g.label)).toEqual(["Length"]);
  });
});

describe("validateOemProductPageCandidate", () => {
  const line = mkLine();

  it("accepts Stoane shop product URLs with product name slug", () => {
    expect(
      validateOemProductPageCandidate(
        "https://www.stoanelighting.com/shop/mushroom-16931",
        line,
        ["stoanelighting.com"]
      )
    ).toBe(true);
  });

  it("rejects category listing pages from LLM search", () => {
    expect(
      validateOemProductPageCandidate(
        "https://www.stoanelighting.com/products/exterior/soft-landscaping",
        line,
        ["stoanelighting.com"]
      )
    ).toBe(false);
  });

  it("rejects variant report URLs (Phase G generates these)", () => {
    expect(
      validateOemProductPageCandidate(
        "https://www.stoanelighting.com/variant/report/29925",
        line,
        ["stoanelighting.com"]
      )
    ).toBe(false);
  });
});

describe("urlsFailedVerification", () => {
  it("is true when Phase D cross-check demoted the row with model-not-found", () => {
    expect(
      urlsFailedVerification({
        status: "low_confidence",
        verificationIssues: [
          'Cross-check failed: Schedule model "STD-000411-0078" not found on saved manufacturer URL or proof text.',
        ],
      })
    ).toBe(true);
  });

  it("is true when host check failed (saved URL on wrong domain)", () => {
    expect(
      urlsFailedVerification({
        status: "low_confidence",
        verificationIssues: ['Cross-check failed: Saved URL host "amazon.com" is not on the brand\'s official domain.'],
      })
    ).toBe(true);
  });

  it("is false when status is verified (no demotion)", () => {
    expect(
      urlsFailedVerification({
        status: "verified",
        verificationIssues: ["Cross-check failed: something"],
      })
    ).toBe(false);
  });

  it("is false when there are no verification issues", () => {
    expect(urlsFailedVerification({ status: "low_confidence", verificationIssues: [] })).toBe(false);
    expect(urlsFailedVerification({ status: "low_confidence" })).toBe(false);
  });

  it("is false for null / undefined enrichment", () => {
    expect(urlsFailedVerification(null)).toBe(false);
    expect(urlsFailedVerification(undefined)).toBe(false);
  });

  it("is false when issues exist but don't mention model-not-found / host", () => {
    expect(
      urlsFailedVerification({
        status: "low_confidence",
        verificationIssues: ["Confidence below threshold; specs not applied."],
      })
    ).toBe(false);
  });
});
