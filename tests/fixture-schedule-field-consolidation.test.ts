import { describe, expect, it } from "vitest";

import { consolidateFixtureScheduleLine } from "@/lib/services/fixtureScheduleFieldConsolidation.service";
import {
  canonicalExtraFieldKey,
  consolidateExtraFieldsRecord,
  formatColumnHeaderLabel,
  normalizeExtraFieldValue,
} from "@/schemas/fixtureScheduleColumns";

describe("formatColumnHeaderLabel", () => {
  it("title-cases unknown headers", () => {
    expect(formatColumnHeaderLabel("beam angle")).toBe("Beam Angle");
    expect(formatColumnHeaderLabel("finish colour")).toBe("Finish Colour");
  });

  it("preserves industry acronyms", () => {
    expect(formatColumnHeaderLabel("IP")).toBe("IP");
    expect(formatColumnHeaderLabel("cri")).toBe("CRI");
    expect(formatColumnHeaderLabel("LED lifetime")).toBe("LED lifetime");
    expect(formatColumnHeaderLabel("w/ft")).toBe("W/FT");
  });
});

describe("canonicalExtraFieldKey", () => {
  it("merges IP synonyms to IP", () => {
    expect(canonicalExtraFieldKey("IP rating")).toBe("IP");
    expect(canonicalExtraFieldKey("ip")).toBe("IP");
    expect(canonicalExtraFieldKey("Ingress protection")).toBe("IP");
  });

  it("merges CRI synonyms", () => {
    expect(canonicalExtraFieldKey("Colour rendering (CRI)")).toBe("CRI");
  });
});

describe("consolidateExtraFieldsRecord", () => {
  it("merges IP rating and IP into one IP column", () => {
    const out = consolidateExtraFieldsRecord({
      "IP rating": "IP66",
      IP: "IP 66",
    });
    expect(out).toEqual({ IP: "IP66" });
  });

  it("normalizes IP values", () => {
    expect(normalizeExtraFieldValue("IP", "IP 66")).toBe("IP66");
  });
});

describe("consolidateFixtureScheduleLine", () => {
  it("normalizes color temp and merges extra fields on a row", () => {
    const line = consolidateFixtureScheduleLine({
      tag: "L4A",
      quantity: 1,
      colorTemp: "2700",
      extraFields: {
        "IP rating": "IP65",
        IP: "IP65",
        Weight: "2.1 kg",
      },
    });
    expect(line.colorTemp).toBe("2700K");
    expect(line.extraFields).toEqual({
      IP: "IP65",
      Weight: "2.1 kg",
    });
  });
});
