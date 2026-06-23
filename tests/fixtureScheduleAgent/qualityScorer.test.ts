import { describe, expect, it } from "vitest";

import {
  computeQualityScorecard,
  generatePlanRevision,
} from "@/lib/services/fixtureScheduleAgent/qualityScorer";
import type {
  DocumentExtractionPlan,
  ZoneReading,
} from "@/schemas/fixtureScheduleAgent";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

const PLAN: DocumentExtractionPlan = {
  layoutFamily: "vertical_table",
  requiredColumns: [
    { key: "tag", label: "Type" },
    { key: "productName", label: "Model name" },
    { key: "model", label: "Model #" },
  ],
  optionalColumns: [
    {
      key: "wattage",
      label: "Wattage",
      kind: "canonical",
      fillRate: 1.0,
      enrichmentPriority: "prefer_schedule",
      sourceLabels: ["Wattage"],
    },
    {
      key: "Sparse",
      label: "Sparse",
      kind: "extra",
      fillRate: 0.1,
      enrichmentPriority: "fill_only_if_missing",
      sourceLabels: ["Sparse"],
    },
  ],
  revision: 0,
};

function lineWith(values: Partial<FixtureScheduleLineDraft>): FixtureScheduleLineDraft {
  return {
    tag: "L1",
    quantity: 1,
    productName: "FLC220",
    model: "139-2512",
    ...values,
  };
}

function reading(tag: string, conflict = false): ZoneReading {
  return {
    tag,
    manufacturer: null,
    productName: "x",
    model: "y",
    pageNumber: 1,
    rects: [],
    observations: [],
    extractionConflicts: conflict
      ? [{ field: "model", fromZoneRead: "A", fromTableParse: "B" }]
      : [],
    source: "vision",
  };
}

describe("computeQualityScorecard", () => {
  it("passes when required coverage + low conflicts + schema fitness all clear thresholds", () => {
    const lines = [
      lineWith({ tag: "L1", wattage: "12 W" }),
      lineWith({ tag: "L2", wattage: "8 W" }),
      lineWith({ tag: "L3", wattage: "10 W" }),
    ];
    const card = computeQualityScorecard({
      plan: PLAN,
      lines,
      readings: lines.map((l) => reading(l.tag)),
    });
    expect(card.passed).toBe(true);
    expect(card.requiredCoverage).toBe(1);
  });

  it("fails when conflict rate is high", () => {
    const lines = [lineWith({ tag: "L1" }), lineWith({ tag: "L2" })];
    const card = computeQualityScorecard({
      plan: PLAN,
      lines,
      readings: [reading("L1", true), reading("L2", true)],
    });
    expect(card.passed).toBe(false);
    expect(card.notes.some((n) => n.includes("Conflict"))).toBe(true);
  });

  it("fails when required coverage is below threshold", () => {
    const lines = [
      lineWith({ tag: "L1", productName: null, model: null }),
      lineWith({ tag: "L2", productName: null, model: null }),
    ];
    const card = computeQualityScorecard({
      plan: PLAN,
      lines,
      readings: lines.map((l) => reading(l.tag)),
    });
    expect(card.passed).toBe(false);
  });

  it("counts incomplete rows toward oemConfirmedRate using completeness weight", () => {
    const lines = [
      lineWith({
        tag: "L1",
        manufacturer: "Peerless",
        model: "OPM4",
        manufacturerEnrichment: {
          status: "incomplete",
          confidence: 0.9,
          modelConfigurationCompleteness: 0.8,
        },
      }),
      lineWith({
        tag: "L2",
        manufacturer: "Peerless",
        model: "OPM4",
        manufacturerEnrichment: {
          status: "verified",
          confidence: 0.95,
        },
      }),
    ];
    const card = computeQualityScorecard({
      plan: PLAN,
      lines,
      readings: lines.map((l) => reading(l.tag)),
    });
    expect(card.oemConfirmedRate).toBe(0.9);
    expect(card.oemConfirmedRate).toBeGreaterThanOrEqual(0.85);
  });

  it("counts extra columns by canonical key and OEM-filled values", () => {
    const plan: DocumentExtractionPlan = {
      ...PLAN,
      optionalColumns: [
        {
          key: "IP",
          label: "IP",
          kind: "extra",
          fillRate: 1,
          enrichmentPriority: "fill_only_if_missing",
          sourceLabels: ["IP rating"],
        },
      ],
    };
    const lines = [
      lineWith({ tag: "L1", extraFields: { "IP rating": "IP65" } }),
      lineWith({
        tag: "L2",
        manufacturerEnrichment: {
          status: "verified",
          confidence: 1,
          filledExtraFields: { IP: "IP66" },
        },
      }),
      lineWith({
        tag: "L3",
        manufacturerEnrichment: {
          status: "verified",
          confidence: 1,
          oemAdditionalFields: { "Ingress protection": "IP67" },
        },
      }),
    ];

    const card = computeQualityScorecard({
      plan,
      lines,
      readings: lines.map((l) => reading(l.tag)),
    });

    expect(card.schemaFitness).toBe(1);
    expect(card.passed).toBe(true);
  });
});

describe("generatePlanRevision", () => {
  it("drops sparse extra columns when schema fitness is low", () => {
    const lines = Array.from({ length: 10 }, (_, i) => lineWith({ tag: `L${i + 1}` }));
    const card = {
      requiredCoverage: 1,
      conflictRate: 0,
      schemaFitness: 0.05,
      oemConfirmedRate: 0,
      passed: false,
      notes: ["Schema fitness 5% < 40%."],
    };
    const revision = generatePlanRevision({ plan: PLAN, scorecard: card, lines });
    expect(revision.droppedColumnKeys).toContain("Sparse");
    expect(revision.rationale).toContain("Dropped");
  });

  it("does not drop extra columns filled through canonical aliases or OEM enrichment", () => {
    const plan: DocumentExtractionPlan = {
      ...PLAN,
      optionalColumns: [
        {
          key: "IP",
          label: "IP",
          kind: "extra",
          fillRate: 0.5,
          enrichmentPriority: "fill_only_if_missing",
          sourceLabels: ["IP rating"],
        },
      ],
    };
    const lines = [
      lineWith({ tag: "L1", extraFields: { "IP rating": "IP65" } }),
      lineWith({
        tag: "L2",
        manufacturerEnrichment: {
          status: "verified",
          confidence: 1,
          oemAdditionalFields: { "Ingress protection": "IP66" },
        },
      }),
    ];
    const revision = generatePlanRevision({
      plan,
      scorecard: {
        requiredCoverage: 1,
        conflictRate: 0,
        schemaFitness: 0.05,
        oemConfirmedRate: 1,
        passed: false,
        notes: ["Schema fitness 5% < 40%."],
      },
      lines,
    });

    expect(revision.droppedColumnKeys).not.toContain("IP");
  });
});
