import { describe, expect, it } from "vitest";

import { mergeFixtureCorrectionNominations } from "@/lib/services/fixtureAgentMemory.service";
import { deriveFixtureScheduleCommitNominations } from "@/lib/services/agentLearning/fixtureScheduleHypotheses";
import { nominationFromDescriptionClassification } from "@/lib/services/agentLearning/fixtureScheduleDescriptionClassifier.service";
import { applyLuminaireTypeOrderIfApplicable } from "@/lib/services/fixtureScheduleTableParse.service";
import { emptyFixtureAgentMemoryPayload } from "@/schemas/fixtureAgentMemory";
import {
  normalizeFixtureScheduleLines,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

function line(
  overrides: Partial<FixtureScheduleLineDraft> & { tag: string }
): FixtureScheduleLineDraft {
  return { quantity: 1, ...overrides };
}

/** Golden scenarios: preview → commit should nominate expected standing-rule keys. */
const LEARNING_SCENARIOS: Array<{
  name: string;
  preview: FixtureScheduleLineDraft[];
  committed: FixtureScheduleLineDraft[];
  expectedKeys: string[];
}> = [
  {
    name: "location to roomOrArea",
    preview: [line({ tag: "L1A", description: "Lobby", roomOrArea: null })],
    committed: [line({ tag: "L1A", description: null, roomOrArea: "Lobby" })],
    expectedKeys: ["location_not_description"],
  },
  {
    name: "luminaire order restored",
    preview: [
      line({ tag: "L1", scheduleRowIndex: 0 }),
      line({ tag: "L5", scheduleRowIndex: 1 }),
      line({ tag: "L2", scheduleRowIndex: 2 }),
    ],
    committed: [
      line({ tag: "L1", scheduleRowIndex: 0 }),
      line({ tag: "L2", scheduleRowIndex: 1 }),
      line({ tag: "L5", scheduleRowIndex: 2 }),
    ],
    expectedKeys: ["luminaire_type_order"],
  },
  {
    name: "manufacturer column separation",
    preview: [
      line({ tag: "L3A", description: "Acme LED strip", manufacturer: null }),
    ],
    committed: [
      line({ tag: "L3A", description: "LED strip", manufacturer: "Acme" }),
    ],
    expectedKeys: ["manufacturer_not_in_description"],
  },
];

describe("fixture agent learning eval scenarios", () => {
  for (const scenario of LEARNING_SCENARIOS) {
    it(`nominates ${scenario.expectedKeys.join(", ")} for ${scenario.name}`, () => {
      const nominations = deriveFixtureScheduleCommitNominations({
        previewLines: scenario.preview,
        committedLines: scenario.committed,
        context: { sortMode: "schedule" },
      });
      const keys = nominations.map((n) => n.key);
      for (const expected of scenario.expectedKeys) {
        expect(keys).toContain(expected);
      }
    });
  }

  it("promotes after three uploads then injects into memory payload", () => {
    const preview = [
      line({ tag: "L1A", description: "Corridor", roomOrArea: null }),
    ];
    const committed = [
      line({ tag: "L1A", description: null, roomOrArea: "Corridor" }),
    ];
    let payload = emptyFixtureAgentMemoryPayload();
    for (const uploadId of ["eval-a", "eval-b", "eval-c"]) {
      const nominations = deriveFixtureScheduleCommitNominations({
        previewLines: preview,
        committedLines: committed,
      });
      payload = mergeFixtureCorrectionNominations(payload, nominations, uploadId);
    }
    expect(payload.standingRules.some((r) => r.key === "location_not_description")).toBe(true);
    expect(payload.standingRules[0]?.instruction).toMatch(/roomOrArea/i);
  });
});

describe("deterministic extraction order fixes", () => {
  it("sorts luminaire tags numerically then by suffix", () => {
    const shuffled = [
      line({ tag: "L5" }),
      line({ tag: "L4B" }),
      line({ tag: "L1" }),
      line({ tag: "L4A" }),
    ];
    const ordered = applyLuminaireTypeOrderIfApplicable(shuffled);
    expect(ordered.map((l) => l.tag)).toEqual(["L1", "L4A", "L4B", "L5"]);
    expect(ordered.map((l) => l.scheduleRowIndex)).toEqual([0, 1, 2, 3]);
  });
});

describe("commit normalize preserves user schedule row order", () => {
  it("orders by scheduleRowIndex when user reordered rows", () => {
    const userOrder = [
      line({ tag: "L2", scheduleRowIndex: 0 }),
      line({ tag: "L1", scheduleRowIndex: 1 }),
    ];
    const { lines } = normalizeFixtureScheduleLines(userOrder);
    expect(lines.map((l) => l.tag)).toEqual(["L2", "L1"]);
  });
});

describe("description classifier nomination mapping", () => {
  it("maps high-confidence classification to catalog rule", () => {
    const nomination = nominationFromDescriptionClassification({
      reasonKey: "description_product_not_location",
      confidence: 0.9,
      rationale: "User replaced location with product spec",
    });
    expect(nomination?.key).toBe("description_product_not_location");
    expect(nomination?.instruction).toMatch(/product text/i);
  });

  it("rejects cosmetic classification", () => {
    expect(
      nominationFromDescriptionClassification({
        reasonKey: "cosmetic",
        confidence: 0.95,
      })
    ).toBeNull();
  });
});
