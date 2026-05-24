import { describe, expect, it } from "vitest";

import {
  applyManufacturerModelResolution,
  buildScheduleRowKnowledgeBlock,
  unknownConfigurationIssueLines,
} from "@/lib/services/fixtureManufacturerModelResolution.service";
import { catalogModelsFuzzyEquivalent } from "@/lib/services/fixtureManufacturerWeb.service";

describe("fixtureManufacturerModelResolution", () => {
  it("includes product name and extra fields in schedule knowledge block", () => {
    const block = buildScheduleRowKnowledgeBlock({
      tag: "L18",
      manufacturer: "LED Linear",
      productName: "Venus SV",
      model: "VENUS SV HP25 W825 22.5 DC MPH IP67",
      wattage: "42W",
      colorTemp: "2700K",
      extraFields: { "IP Rating": "IP67" },
    });
    expect(block).toContain("Model name: Venus SV");
    expect(block).toContain("IP Rating: IP67");
    expect(block).toContain("42W");
  });

  it("treats minor catalog formatting differences as equivalent", () => {
    expect(catalogModelsFuzzyEquivalent("139-2512", "1392512")).toBe(true);
    expect(catalogModelsFuzzyEquivalent("OPM4-LLP-16FT", "OPM4 LLP 16FT")).toBe(true);
    expect(catalogModelsFuzzyEquivalent("139-2512", "139-2660")).toBe(false);
  });

  it("applies resolved model and unknown configuration callouts", () => {
    const base = {
      confidence: 0.4,
      notes: null as string | null,
    };
    const matched = applyManufacturerModelResolution(
      base,
      {
        resolvedModel: "VENUS-SV-HP25-W825-22.5-DC-MPH-IP67",
        modelVerified: true,
        confidence: 0.9,
        unknownConfigurationItems: ["Optic MPH — not listed on configurator page"],
        resolutionNotes: "Mapped schedule segments to Venus side-view IP67 configurator.",
        correctionsFromSchedule: "Normalized spacing in schedule model string.",
      },
      {
        scheduleModel: "VENUS SV HP25 W825 22.5 DC MPH IP67",
        urls: [
          "https://www.led-linear.com/products/venus-family-ip67/venus-white-side-view-ip67/7/configure",
        ],
        documentText: "Venus side view IP67 configure HP25 W825 IP67",
      }
    );
    expect(matched).toBe(true);
    expect(base.resolvedModel).toContain("VENUS");
    expect(base.unknownConfigurationItems).toHaveLength(1);
    expect(unknownConfigurationIssueLines(base.unknownConfigurationItems)[0]).toContain(
      "Optic MPH"
    );
  });

  it("does not set modelMatchOnPage when LLM claims verified without document evidence", () => {
    const base = {
      confidence: 0.4,
      notes: null as string | null,
    };
    const matched = applyManufacturerModelResolution(
      base,
      {
        resolvedModel: "45008030-927-70-1",
        modelVerified: true,
        confidence: 0.95,
        unknownConfigurationItems: [],
        resolutionNotes: "LLM guessed this matches.",
        correctionsFromSchedule: null,
      },
      {
        scheduleModel: "4531 0 00 1 0 - 927",
        urls: ["https://example.com/specs/45008030-927-70-1.pdf"],
        documentText: "45008030-927-70-1 Mini bollard specification",
      }
    );
    expect(matched).toBe(false);
    expect(base.modelMatchOnPage).toBeFalsy();
  });
});
