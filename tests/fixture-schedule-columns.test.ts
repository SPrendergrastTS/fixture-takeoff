import { describe, it, expect } from "vitest";

import {
  canonicalFieldFromHeader,
  inferTagFromRawRow,
  mapRawRowToFixtureLine,
  sanitizeColumnMapping,
} from "@/schemas/fixtureScheduleColumns";
import { mergeExtractedFixtureLines } from "@/schemas/fixtureSchedule";
import {
  coerceFixtureScheduleLine,
  relocateLocationFromDescription,
  repairCatalogConfusedLuminaireTag,
  sanitizeLuminaireTagFromScheduleFields,
} from "@/schemas/fixtureSchedule";

describe("canonicalFieldFromHeader", () => {
  it("maps location headers to roomOrArea", () => {
    expect(canonicalFieldFromHeader("Location")).toBe("roomOrArea");
    expect(canonicalFieldFromHeader("Pathway")).toBe("roomOrArea");
    expect(canonicalFieldFromHeader("Room/Area")).toBe("roomOrArea");
  });

  it("maps card-layout product range and luminaire code headers", () => {
    expect(canonicalFieldFromHeader("Product range")).toBe("productName");
    expect(canonicalFieldFromHeader("Range")).toBe("productName");
    expect(canonicalFieldFromHeader("Luminaire code")).toBe("model");
    expect(canonicalFieldFromHeader("Order code")).toBe("model");
  });

  it("maps common drawing headers", () => {
    expect(canonicalFieldFromHeader("Catalog #")).toBe("model");
    expect(canonicalFieldFromHeader("Mount")).toBe("mounting");
    expect(canonicalFieldFromHeader("W/FT")).toBe("wattsPerFoot");
    expect(canonicalFieldFromHeader("Load")).toBe("load");
  });
});

describe("sanitizeColumnMapping", () => {
  it("removes cell values mistaken for headers", () => {
    const out = sanitizeColumnMapping({
      tag: "TYPE",
      colorTemp: "4000K",
      lampType: "LED",
    });
    expect(out?.tag).toBe("TYPE");
    expect(out?.colorTemp).toBeUndefined();
  });
});

describe("inferTagFromRawRow", () => {
  it("reads type column when tag key missing", () => {
    expect(inferTagFromRawRow({ TYPE: "L2A", DESCRIPTION: "LED downlight" })).toBe("L2A");
  });
});

describe("mergeExtractedFixtureLines", () => {
  it("keeps heuristic rows and enriches with AI fields", () => {
    const merged = mergeExtractedFixtureLines(
      [
        {
          tag: "L1A",
          quantity: 1,
          model: "OPM4",
          description: "From AI",
        },
      ],
      [
        {
          tag: "L1A",
          quantity: 1,
          manufacturer: "Peerless",
        },
        { tag: "L2B", quantity: 1, manufacturer: "Gotham" },
      ]
    );
    expect(merged).toHaveLength(2);
    expect(merged.find((l) => l.tag === "L1A")?.manufacturer).toBe("Peerless");
    expect(merged.find((l) => l.tag === "L1A")?.model).toBe("OPM4");
  });
});

describe("coerceFixtureScheduleLine", () => {
  it("maps TYPE column to tag", () => {
    const row = coerceFixtureScheduleLine({
      TYPE: "L3A",
      MODEL: "EVO4",
      MANUFACTURER: "Peerless",
    });
    expect(row?.tag).toBe("L3A");
    expect(row?.model).toBe("EVO4");
  });

  it("maps drawing headers via columnMapping", () => {
    const row = coerceFixtureScheduleLine(
      {
        Type: "L1A",
        "Catalog #": "LC6-123",
        Mount: "Recessed",
        "W/FT": "12",
        Load: "45W",
      },
      {
        tag: "Type",
        model: "Catalog #",
        mounting: "Mount",
        wattsPerFoot: "W/FT",
        load: "Load",
      }
    );
    expect(row?.tag).toBe("L1A");
    expect(row?.model).toBe("LC6-123");
    expect(row?.mounting).toBe("Recessed");
    expect(row?.wattsPerFoot).toBe("12");
    expect(row?.load).toBe("45W");
  });

  it("moves pathway text from schedule description to roomOrArea", () => {
    const row = coerceFixtureScheduleLine({
      tag: "L2A",
      description: "Colonnade pathway",
      manufacturer: "WE-EF",
    });
    expect(row?.roomOrArea).toBe("Colonnade pathway");
    expect(row?.scheduleDescription).toBeNull();
    expect(row?.description).toBeFalsy();
  });

  it("keeps product schedule text when it looks like a fixture", () => {
    const row = coerceFixtureScheduleLine({
      tag: "L2A",
      description: "4' LED downlight, 4000K",
    });
    expect(row?.scheduleDescription).toContain("LED downlight");
    expect(row?.description).toBeFalsy();
    expect(row?.roomOrArea).toBeFalsy();
  });

  it("puts unknown columns in extraFields", () => {
    const mapped = mapRawRowToFixtureLine(
      { Type: "L2B", "IP Rating": "65" },
      { tag: "Type" }
    );
    expect(mapped.tag).toBe("L2B");
    expect(mapped.extraFields).toEqual({ "IP Rating": "65" });
  });
});

describe("repairCatalogConfusedLuminaireTag", () => {
  it("corrects L39 when model is 139-239", () => {
    expect(repairCatalogConfusedLuminaireTag("L39", "139-239")).toBe("L1");
    expect(
      sanitizeLuminaireTagFromScheduleFields({
        tag: "L39",
        model: "139-239",
        quantity: 1,
      })
    ).toBe("L1");
  });

  it("does not change valid L1A tags", () => {
    expect(repairCatalogConfusedLuminaireTag("L1A", "139-2512")).toBeNull();
  });
});

describe("inferTagFromRawRow", () => {
  it("does not infer TYPE from catalog/model fields", () => {
    expect(
      inferTagFromRawRow({
        model: "139-239",
        manufacturer: "WE-EF",
        productName: "FLC210 LED",
      })
    ).toBeNull();
  });
});
