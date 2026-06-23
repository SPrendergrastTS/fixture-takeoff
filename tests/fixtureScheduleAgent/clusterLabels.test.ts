import { describe, expect, it } from "vitest";

import {
  classifyObservation,
  clusterReadings,
} from "@/lib/services/fixtureScheduleAgent/clusterLabels";
import type { ZoneReading } from "@/schemas/fixtureScheduleAgent";

function reading(tag: string, observations: Array<[string, string]>): ZoneReading {
  return {
    tag,
    manufacturer: null,
    productName: null,
    model: null,
    pageNumber: 1,
    rects: [],
    observations: observations.map(([label, value]) => ({ label, value })),
    extractionConflicts: [],
    source: "vision",
  };
}

describe("classifyObservation", () => {
  it("maps canonical column headers to their FixtureScheduleLineDraft field key", () => {
    const classified = classifyObservation(
      { label: "Wattage", value: "12 W" },
      "L1"
    );
    expect(classified?.key).toBe("wattage");
    expect(classified?.kind).toBe("canonical");
  });

  it("collapses synonyms (IP rating / Ingress protection) to a single extras key 'IP'", () => {
    const a = classifyObservation({ label: "IP rating", value: "IP66" }, "L1");
    const b = classifyObservation(
      { label: "Ingress protection", value: "IP 66" },
      "L2"
    );
    expect(a?.key).toBe("IP");
    expect(b?.key).toBe("IP");
  });

  it("keeps CRI/rendering labels as a CRI extra column, not remarks", () => {
    const classified = classifyObservation(
      { label: "Colour rendering (CRI)", value: "90" },
      "L1"
    );
    expect(classified?.key).toBe("CRI");
    expect(classified?.kind).toBe("extra");
  });

  it("never classifies into locked required-field columns (tag/productName/model)", () => {
    expect(classifyObservation({ label: "TYPE", value: "L1" }, "L1")).toBeNull();
    expect(
      classifyObservation({ label: "Model #", value: "139-2512" }, "L1")
    ).toBeNull();
  });

  it("ignores internal _missing_required markers from the vision reader", () => {
    expect(
      classifyObservation(
        { label: "_missing_required", value: "model not on schedule" },
        "L1"
      )
    ).toBeNull();
  });
});

describe("clusterReadings", () => {
  it("clusters observations across rows; same canonical key → one column", () => {
    const clusters = clusterReadings([
      reading("L1", [
        ["Wattage", "12 W"],
        ["IP rating", "IP66"],
      ]),
      reading("L2", [
        ["Wattage", "8 W"],
        ["Ingress protection", "IP65"],
      ]),
    ]);

    const keys = clusters.map((c) => c.key).sort();
    expect(keys).toContain("wattage");
    expect(keys).toContain("IP");

    const ip = clusters.find((c) => c.key === "IP")!;
    expect(ip.valueByTag.size).toBe(2);
  });

  it("preserves the richer of two competing values per tag (longer wins)", () => {
    const clusters = clusterReadings([
      reading("L1", [
        ["Beam angle", "60deg"],
        ["Beam angle", "60deg wide flood"],
      ]),
    ]);
    const beam = clusters.find((c) => c.key === "Beam");
    expect(beam?.valueByTag.get("L1")).toBe("60deg wide flood");
  });
});
