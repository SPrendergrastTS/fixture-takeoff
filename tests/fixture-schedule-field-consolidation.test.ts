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
    expect(canonicalExtraFieldKey("Colour rendering")).toBe("CRI");
  });

  it("merges diameter abbreviations", () => {
    expect(canonicalExtraFieldKey("Dia")).toBe("Diameter");
    expect(canonicalExtraFieldKey("Diam")).toBe("Diameter");
    expect(canonicalExtraFieldKey("Diameter")).toBe("Diameter");
  });

  it("canonicalizes physical dimension and weight aliases", () => {
    expect(canonicalExtraFieldKey("Width:")).toBe("Width");
    expect(canonicalExtraFieldKey("Height")).toBe("Height");
    expect(canonicalExtraFieldKey("Mounting height")).toBe("Mounting Height");
    expect(canonicalExtraFieldKey("Depth")).toBe("Depth");
    expect(canonicalExtraFieldKey("Cut out required")).toBe("Cut out required");
    expect(canonicalExtraFieldKey("Recess depth")).toBe("Recess depth");
    expect(canonicalExtraFieldKey("Spike length")).toBe("Spike length");
    expect(canonicalExtraFieldKey("WT")).toBe("Weight");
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
    expect(normalizeExtraFieldValue("IP", "66")).toBe("IP66");
  });

  it("preserves plus-qualified CRI values", () => {
    expect(normalizeExtraFieldValue("CRI", "CRI 80+")).toBe("80+");
    expect(normalizeExtraFieldValue("CRI", "80+ CRI")).toBe("80+");
  });

  it("merges Dia and Diameter into one Diameter column", () => {
    const out = consolidateExtraFieldsRecord({
      Dia: "450mm",
      Diameter: "450mm",
    });
    expect(out).toEqual({ Diameter: "450mm" });
  });

  it("merges physical dimension aliases into one column per concept", () => {
    const out = consolidateExtraFieldsRecord({
      "Cut out": "44mm",
      "Cut out required": "44mm",
      "Recessed depth": "52mm",
      "Recess depth": "52mm",
      WT: "0.825kg",
      Weight: "0.825kg",
    });

    expect(out).toEqual({
      "Cut out required": "44mm",
      "Recess depth": "52mm",
      Weight: "0.825kg",
    });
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

  it("promotes identity-like extras into canonical fields and removes duplicate columns", () => {
    const line = consolidateFixtureScheduleLine({
      tag: "L7",
      quantity: 1,
      extraFields: {
        Productname: "EVO",
        "Catalog #": "EVO-40",
        "IP rating": "IP66",
      },
    });

    expect(line.productName).toBe("EVO");
    expect(line.model).toBe("EVO-40");
    expect(line.extraFields).toEqual({ IP: "IP66" });
  });
});
