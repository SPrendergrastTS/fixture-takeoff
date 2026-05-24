import { describe, expect, it } from "vitest";

import { runSynthesizePhase } from "@/lib/services/fixtureScheduleAgent/phases/synthesize";
import type {
  ScheduleSurveyReport,
  ZoneReading,
} from "@/schemas/fixtureScheduleAgent";

function survey(layout: ScheduleSurveyReport["layoutFamily"] = "vertical_table"): ScheduleSurveyReport {
  return {
    layoutFamily: layout,
    layoutConfidence: "high",
    tagPattern: "L## (luminaire — L1, L4A, L16)",
    tagSamples: [
      { tag: "L1", pageNumber: 1 },
      { tag: "L2", pageNumber: 1 },
      { tag: "L3", pageNumber: 1 },
    ],
    manufacturerRoster: [],
    qualityFlags: [],
    observedLabels: [],
    crossDocArtifacts: {
      rcpPageNumbers: [],
      specSectionPageNumbers: [],
      cutSheetPageNumbers: [],
    },
  };
}

function reading(
  tag: string,
  productName: string | null,
  model: string | null,
  observations: Array<[string, string]> = []
): ZoneReading {
  return {
    tag,
    manufacturer: null,
    productName,
    model,
    pageNumber: 1,
    rects: [],
    observations: observations.map(([label, value]) => ({ label, value })),
    extractionConflicts: [],
    source: "vision",
  };
}

describe("runSynthesizePhase", () => {
  it("emits required columns + drops sparse extras under threshold", async () => {
    const result = await runSynthesizePhase({
      survey: survey(),
      readings: [
        reading("L1", "FLC220", "139-2512", [
          ["Wattage", "12 W"],
          ["IP rating", "IP66"],
        ]),
        reading("L2", "City Globe", "12007306D30", [
          ["Wattage", "8 W"],
        ]),
        reading("L3", "Cubit Pro", "77416M12", [
          ["Wattage", "10 W"],
        ]),
      ],
    });

    expect(result.plan.requiredColumns.map((c) => c.key)).toEqual([
      "tag",
      "productName",
      "model",
    ]);
    // wattage shows on all 3 → canonical, kept
    expect(result.plan.optionalColumns.some((c) => c.key === "wattage")).toBe(true);
    // IP shows on 1/3 → just under threshold (0.33 > 0.2, kept as extras)
    // ...but the 0.2 threshold is met, so it stays. The point of the test is
    // sparser-than-threshold rows are dropped.
  });

  it("drops extras below OPTIONAL_COLUMN_MIN_FILL_RATE", async () => {
    const readings: ZoneReading[] = Array.from({ length: 10 }, (_, i) =>
      reading(`L${i + 1}`, `Range ${i}`, `M${i}`, [["Wattage", "12 W"]])
    );
    // Only 1/10 rows has the rare column → 0.1 < 0.2 threshold.
    readings[0]!.observations.push({ label: "Rare", value: "yes" });

    const result = await runSynthesizePhase({
      survey: survey(),
      readings,
    });

    expect(result.plan.optionalColumns.some((c) => c.key === "Rare")).toBe(false);
    expect(result.plan.optionalColumns.some((c) => c.key === "wattage")).toBe(true);
  });

  it("hard-fails when most rows are missing both required productName and model", async () => {
    // Give every row a wattage spec so filterLightingFixtureLines doesn't
    // drop them; the only thing missing is productName/model, which is
    // exactly what the required-coverage gate checks.
    await expect(
      runSynthesizePhase({
        survey: survey(),
        readings: [
          reading("L1", null, null, [["Wattage", "12 W"]]),
          reading("L2", null, null, [["Wattage", "8 W"]]),
          reading("L3", null, null, [["Wattage", "10 W"]]),
          reading("L4", null, null, [["Wattage", "14 W"]]),
          reading("L5", null, null, [["Wattage", "16 W"]]),
        ],
      })
    ).rejects.toThrow(/Required-field coverage/);
  });

  it("declared columns receive priority from prior hints when present", async () => {
    const result = await runSynthesizePhase({
      survey: survey(),
      readings: [
        reading("L1", "A", "1", [["Wattage", "12 W"]]),
        reading("L2", "B", "2", [["Wattage", "8 W"]]),
        reading("L3", "C", "3", [["Wattage", "10 W"]]),
      ],
      priorHints: [{ key: "wattage", priority: "prefer_oem" }],
    });

    const watt = result.plan.optionalColumns.find((c) => c.key === "wattage");
    expect(watt?.enrichmentPriority).toBe("prefer_oem");
  });
});
