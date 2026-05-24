import { describe, expect, it } from "vitest";

import {
  deriveDescriptionCorrectionNominations,
  inferDescriptionCorrectionNomination,
} from "@/lib/services/agentLearning/fixtureScheduleDescriptionHypothesis";
import { diffFixtureScheduleLines } from "@/lib/services/fixtureScheduleCommitDiff.service";
import { deriveFixtureScheduleCommitNominations } from "@/lib/services/agentLearning/fixtureScheduleHypotheses";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function line(
  overrides: Partial<FixtureScheduleLineDraft> & { tag: string }
): FixtureScheduleLineDraft {
  return { quantity: 1, ...overrides };
}

describe("inferDescriptionCorrectionNomination", () => {
  it("infers location moved to roomOrArea", () => {
    const gen = line({ tag: "L1A", description: "Main corridor", roomOrArea: null });
    const com = line({ tag: "L1A", description: null, roomOrArea: "Main corridor" });
    const r = inferDescriptionCorrectionNomination(gen, com);
    expect(r?.key).toBe("location_not_description");
    expect(r?.reason).toMatch(/roomOrArea/i);
  });

  it("infers product description replaced location text", () => {
    const gen = line({ tag: "L2B", description: "North corridor pathway" });
    const com = line({
      tag: "L2B",
      description: "LED recessed downlight 15W 3000K dimming",
    });
    const r = inferDescriptionCorrectionNomination(gen, com);
    expect(r?.key).toBe("description_product_not_location");
  });

  it("infers model removed from description", () => {
    const gen = line({
      tag: "L3A",
      description: "Troffer CLT456-X2 2x4",
      model: null,
    });
    const com = line({
      tag: "L3A",
      description: "Troffer 2x4 recessed",
      model: "CLT456-X2",
    });
    const r = inferDescriptionCorrectionNomination(gen, com);
    expect(r?.key).toBe("model_not_in_description");
  });

  it("infers manufacturer removed from description", () => {
    const gen = line({
      tag: "L4A",
      description: "Acme Lighting LED strip",
      manufacturer: null,
    });
    const com = line({
      tag: "L4A",
      description: "LED strip linear",
      manufacturer: "Acme Lighting",
    });
    const r = inferDescriptionCorrectionNomination(gen, com);
    expect(r?.key).toBe("manufacturer_not_in_description");
  });

  it("infers TYPE tag removed from description", () => {
    const gen = line({ tag: "L5A", description: "L5A pendant LED" });
    const com = line({ tag: "L5A", description: "Pendant LED" });
    const r = inferDescriptionCorrectionNomination(gen, com);
    expect(r?.key).toBe("tag_not_in_description");
  });

  it("returns null for minor cosmetic edits", () => {
    const gen = line({ tag: "L1A", description: "LED downlight 15W" });
    const com = line({ tag: "L1A", description: "LED downlight 15w" });
    expect(inferDescriptionCorrectionNomination(gen, com)).toBeNull();
  });
});

describe("deriveFixtureScheduleCommitNominations", () => {
  it("includes description inference on commit path", () => {
    const generated = [
      line({ tag: "L1A", description: "Lobby zone", roomOrArea: null }),
    ];
    const committed = [
      line({ tag: "L1A", description: null, roomOrArea: "Lobby zone" }),
    ];
    const nominations = deriveFixtureScheduleCommitNominations({
      previewLines: generated,
      committedLines: committed,
    });
    expect(nominations.map((n) => n.key)).toContain("location_not_description");
  });

  it("aggregates distinct description rules across multiple edited rows", () => {
    const generated = [
      line({ tag: "L1A", description: "L1A LED downlight" }),
      line({ tag: "L2B", description: "Beta Corp troffer", manufacturer: null }),
      line({ tag: "L3C", description: "Fixture CLT456-X2 wide", model: null }),
    ];
    const committed = [
      line({ tag: "L1A", description: "LED downlight" }),
      line({ tag: "L2B", description: "Troffer", manufacturer: "Beta Corp" }),
      line({ tag: "L3C", description: "Fixture wide", model: "CLT456-X2" }),
    ];
    const diff = diffFixtureScheduleLines(generated, committed);
    const nominations = deriveDescriptionCorrectionNominations(
      diff,
      generated,
      committed
    );
    expect(nominations.map((n) => n.key).sort()).toEqual(
      ["manufacturer_not_in_description", "model_not_in_description", "tag_not_in_description"].sort()
    );
  });
});
