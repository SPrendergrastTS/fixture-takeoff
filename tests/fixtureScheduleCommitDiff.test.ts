import { describe, expect, it } from "vitest";

import { deriveFixtureScheduleCommitNominations } from "@/lib/services/agentLearning/fixtureScheduleHypotheses";
import {
  deriveCorrectionNominations,
  diffFixtureScheduleLines,
} from "@/lib/services/fixtureScheduleCommitDiff.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function line(
  overrides: Partial<FixtureScheduleLineDraft> & { tag: string }
): FixtureScheduleLineDraft {
  return {
    quantity: 1,
    ...overrides,
  };
}

describe("diffFixtureScheduleLines", () => {
  it("detects tag added and removed", () => {
    const generated = [line({ tag: "L1A" }), line({ tag: "L2B" })];
    const committed = [line({ tag: "L1A" }), line({ tag: "L3C" })];
    const diff = diffFixtureScheduleLines(generated, committed);
    expect(diff.tagChanges.added).toEqual(["L3C"]);
    expect(diff.tagChanges.removed).toEqual(["L2B"]);
  });

  it("detects manufacturer and quantity changes", () => {
    const generated = [
      line({ tag: "L1A", manufacturer: "Acme", quantity: 2 }),
    ];
    const committed = [
      line({ tag: "L1A", manufacturer: "LiteCorp", quantity: 4 }),
    ];
    const diff = diffFixtureScheduleLines(generated, committed);
    expect(diff.fieldChanges.some((c) => c.field === "manufacturer")).toBe(true);
    expect(diff.fieldChanges.some((c) => c.field === "quantity")).toBe(true);
  });
});

describe("deriveCorrectionNominations", () => {
  it("nominates location_not_description when user moves location to roomOrArea", () => {
    const generated = [
      line({ tag: "L1A", description: "Main corridor", roomOrArea: null }),
    ];
    const committed = [
      line({ tag: "L1A", description: null, roomOrArea: "Main corridor" }),
    ];
    const nominations = deriveFixtureScheduleCommitNominations({
      previewLines: generated,
      committedLines: committed,
    });
    expect(nominations.map((n) => n.key)).toContain("location_not_description");
  });

  it("nominates tag_added when user adds rows", () => {
    const generated = [line({ tag: "L1A" })];
    const committed = [line({ tag: "L1A" }), line({ tag: "L9Z" })];
    const diff = diffFixtureScheduleLines(generated, committed);
    const nominations = deriveCorrectionNominations(diff, generated, committed);
    expect(nominations.map((n) => n.key)).toContain("tag_added");
  });

  it("returns empty when preview matches commit", () => {
    const rows = [line({ tag: "L1A", manufacturer: "X", model: "M1", quantity: 1 })];
    const diff = diffFixtureScheduleLines(rows, rows);
    const nominations = deriveCorrectionNominations(diff, rows, rows);
    expect(nominations).toEqual([]);
  });
});
