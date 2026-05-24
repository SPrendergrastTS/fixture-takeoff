import { describe, expect, it } from "vitest";

import { deriveLuminaireTypeOrderNomination } from "@/lib/services/agentLearning/fixtureScheduleOrderHypothesis";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function line(tag: string, extra?: Partial<FixtureScheduleLineDraft>): FixtureScheduleLineDraft {
  return { tag, quantity: 1, ...extra };
}

describe("deriveLuminaireTypeOrderNomination", () => {
  it("nominates when user restores luminaire TYPE order from column-major preview", () => {
    const preview = [
      line("L1"),
      line("L5"),
      line("L8"),
      line("L2"),
      line("L4B"),
      line("L4A"),
      line("L3"),
    ];
    const committed = [
      line("L1"),
      line("L2"),
      line("L3"),
      line("L4A"),
      line("L4B"),
      line("L5"),
      line("L8"),
    ];
    const nom = deriveLuminaireTypeOrderNomination(preview, committed);
    expect(nom?.key).toBe("luminaire_type_order");
  });

  it("ignores when committed matches manufacturer sort (preference resorting)", () => {
    const lines = [
      line("L3", { manufacturer: "Zebra" }),
      line("L1", { manufacturer: "Acme" }),
      line("L2", { manufacturer: "Beta" }),
    ];
    const preview = [...lines];
    const committed = [
      line("L1", { manufacturer: "Acme" }),
      line("L2", { manufacturer: "Beta" }),
      line("L3", { manufacturer: "Zebra" }),
    ];
    expect(deriveLuminaireTypeOrderNomination(preview, committed)).toBeNull();
  });

  it("ignores when UI sort mode is not schedule", () => {
    const preview = [line("L5"), line("L1"), line("L2")];
    const committed = [line("L1"), line("L2"), line("L5")];
    expect(
      deriveLuminaireTypeOrderNomination(preview, committed, { sortMode: "mfr-asc" })
    ).toBeNull();
  });

  it("ignores when order does not improve luminaire monotonicity", () => {
    const tags = [line("L1"), line("L2"), line("L3")];
    expect(deriveLuminaireTypeOrderNomination(tags, tags)).toBeNull();
  });
});
