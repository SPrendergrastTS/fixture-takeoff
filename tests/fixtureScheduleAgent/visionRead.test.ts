import { describe, expect, it } from "vitest";

import { parseVisionReadResponse } from "@/lib/services/fixtureScheduleAgent/visionRead.service";

describe("vision read response parsing", () => {
  it("drops blank observation rows instead of failing the intake", () => {
    const parsed = parseVisionReadResponse({
      tag: " L1 ",
      manufacturer: " ",
      productName: "FLC220 LED (GP)",
      model: 1392512,
      observations: [
        { label: "Location", value: "" },
        { label: "", value: "Colonnade" },
        { label: "IP rating", value: " IP67 " },
        { label: "Quantity", value: 2 },
        null,
      ],
    });

    expect(parsed.tag).toBe("L1");
    expect(parsed.manufacturer).toBeNull();
    expect(parsed.model).toBe("1392512");
    expect(parsed.observations).toEqual([
      { label: "IP rating", value: "IP67" },
      { label: "Quantity", value: "2" },
    ]);
  });

  it("clips verbose model output before schema validation", () => {
    const parsed = parseVisionReadResponse({
      tag: "L4A",
      manufacturer: "Selux",
      productName: "A".repeat(240),
      model: "SX 960 90-9",
      observations: [
        { label: "Description".repeat(20), value: "Fixture narrative ".repeat(40) },
      ],
    });

    expect(parsed.productName).toHaveLength(200);
    expect(parsed.observations).toEqual([
      {
        label: "Description".repeat(20).slice(0, 120),
        value: "Fixture narrative ".repeat(40).slice(0, 400).trim(),
      },
    ]);
  });
});
