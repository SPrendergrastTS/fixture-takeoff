import { describe, expect, it } from "vitest";

import { applyBprLampMetricsToCardFields } from "@/lib/services/fixture-intake/bpr-lamp-metrics";
import type { FixtureScheduleCanonicalField } from "@/schemas/fixtureScheduleColumns";

describe("BPR lamp metrics", () => {
  it("pairs power and CRI cells onto the same fixture column", () => {
    const dataByTag = new Map<string, Partial<Record<FixtureScheduleCanonicalField, string>>>([
      ["L1", {}],
      ["L2", {}],
    ]);
    const lines = [
      "Lamp(s)\t: LED\t: LED",
      "42W\t80\t26W\t80+",
      ": 2700K\t: 3000K",
      "Lamp type Luminaire lumens output: 1343lm Power consumptions: Colour temperature Colour rendering (CRI) Efficacy:\tLamp type Luminaire lumens output: 1900lm Power consumptions: Colour temperature Colour rendering (CRI) Efficacy:",
    ];

    applyBprLampMetricsToCardFields({
      dataByTag,
      tagColumns: [
        { tag: "L1", colIdx: 0 },
        { tag: "L2", colIdx: 1 },
      ],
      lines,
      valueColIndexForRow: (_cells, tagColIdx) => tagColIdx,
    });

    expect(dataByTag.get("L1")).toMatchObject({
      lampType: "LED",
      wattage: "42W",
      remarks: "80",
      colorTemp: "2700K",
      lumens: "1343lm",
    });
    expect(dataByTag.get("L2")).toMatchObject({
      lampType: "LED",
      wattage: "26W",
      remarks: "80",
      colorTemp: "3000K",
      lumens: "1900lm",
    });
  });
});
