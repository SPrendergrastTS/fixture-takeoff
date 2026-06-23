import { describe, expect, it } from "vitest";

import { lineEligibleForManufacturerEnrich } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import {
  computeOemFieldProvenance,
  enrichmentWithOemFieldProvenance,
  extraFieldDisplay,
  fixtureDialogDataEntries,
  isOemFilledField,
  scheduleFieldDisplay,
} from "@/lib/services/fixtureScheduleFieldProvenance.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

describe("lineEligibleForManufacturerEnrich", () => {
  it("allows manufacturer + schedule description when model is missing", () => {
    const line = {
      tag: "L1",
      manufacturer: "WE-EF",
      scheduleDescription: "Recessed downlight 4 inch aperture 3000K",
    } as FixtureScheduleLineDraft;

    expect(lineEligibleForManufacturerEnrich(line)).toBe(true);
  });

  it("skips rows without manufacturer", () => {
    const line = {
      tag: "L1",
      model: "ABC-1",
    } as FixtureScheduleLineDraft;

    expect(lineEligibleForManufacturerEnrich(line)).toBe(false);
  });
});

describe("fixtureScheduleFieldProvenance", () => {
  it("marks OEM-filled spec fields and infers for legacy enrichment payloads", () => {
    const line = {
      tag: "L4A",
      manufacturer: "PRUDENTIAL",
      productName: "P43",
      voltage: "UNV (120-277V)",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 1,
        scheduleModel: "P43-PSTD",
        filledFields: {
          productName: "P43",
          voltage: "UNV (120-277V)",
        },
      },
    } as FixtureScheduleLineDraft;

    const enriched = enrichmentWithOemFieldProvenance(line, line.manufacturerEnrichment!);
    expect(enriched.oemFilledFieldKeys).toContain("voltage");
    expect(isOemFilledField({ ...line, manufacturerEnrichment: enriched }, "voltage")).toBe(true);
    expect(scheduleFieldDisplay({ ...line, manufacturerEnrichment: enriched }, "voltage")).toEqual({
      value: "UNV (120-277V)",
      fromOem: true,
    });
  });

  it("keeps schedule PDF description unstyled", () => {
    const line = {
      tag: "L1",
      scheduleDescription: "LED downlight 4 inch",
    } as FixtureScheduleLineDraft;

    expect(scheduleFieldDisplay(line, "scheduleDescription")).toEqual({
      value: "LED downlight 4 inch",
      fromOem: false,
    });
  });

  it("marks corrected model numbers from resolvedModel", () => {
    const line = {
      tag: "L14A",
      model: "RGBW-1-24V",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 1,
        scheduleModel: "RGBW 1 24V / CH-502-A 2 CL CP EC",
        resolvedModel: "RGBW-1-24V",
      },
    } as FixtureScheduleLineDraft;

    const keys = computeOemFieldProvenance(line, line.manufacturerEnrichment!);
    expect(keys.oemFilledFieldKeys).toContain("model");
  });

  it("lists schedule and OEM fields for the manufacturer dialog", () => {
    const line = {
      tag: "L4A",
      quantity: 2,
      manufacturer: "PEERLESS",
      model: "OPM4",
      scheduleDescription: "Open LED Suspended",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 1,
        scheduleModel: "OPM4",
        filledFields: {
          productName: "Open LED Suspended - OPM4",
          voltage: "120-277V",
        },
      },
    } as FixtureScheduleLineDraft;

    const entries = fixtureDialogDataEntries(line, line.manufacturerEnrichment);
    expect(entries.map((e) => e.key)).toEqual([
      "tag",
      "quantity",
      "manufacturer",
      "productName",
      "model",
      "scheduleDescription",
      "voltage",
    ]);
    expect(entries.find((e) => e.key === "productName")).toMatchObject({
      value: "Open LED Suspended - OPM4",
      fromOem: true,
    });
    expect(entries.find((e) => e.key === "scheduleDescription")).toMatchObject({
      value: "Open LED Suspended",
      fromOem: false,
    });
  });

  it("parses Acuity catalog card segments into fixture data rows", () => {
    const notes =
      'Discovered via headless OEM site navigation. Acuity search "OPM4" → Compare Quick View Open LED Suspended OPM4 , LED , Indirect & Direct , Suspended — Agent could not verify OEM URL(s).';
    const line = {
      tag: "L4A",
      manufacturer: "PEERLESS",
      model: "OPM4",
      manufacturerEnrichment: {
        status: "low_confidence",
        confidence: 0.9,
        notes,
        filledFields: {
          productName: "Open LED Suspended - OPM4",
        },
      },
    } as FixtureScheduleLineDraft;

    const entries = fixtureDialogDataEntries(line, line.manufacturerEnrichment);
    expect(entries.find((e) => e.key === "lampType")).toMatchObject({
      value: "LED",
      fromOem: true,
    });
    expect(entries.find((e) => e.key === "distribution")).toMatchObject({
      value: "Indirect & Direct",
      fromOem: true,
    });
    expect(entries.find((e) => e.key === "mounting")).toMatchObject({
      value: "Suspended",
      fromOem: true,
    });
  });

  it("dedupes synonymous extra fields and overlapping canonical rows in the dialog", () => {
    const line = {
      tag: "L3B",
      manufacturer: "GOTHAM LIGHTING",
      model: "EVO 40/25 6AR LS MVOLT GZ1",
      productName: "EVO",
      extraFields: {
        Certifications: "ENERGY STAR",
        certifications: "ENERGY STAR",
        Dimensions: "6 x 6 inches",
        dimensions: "6 x 6 inches",
        Efficacy: "96.15",
        efficacy: "96.15",
        Productname: "EVO",
      },
      manufacturerEnrichment: {
        status: "incomplete",
        confidence: 0.67,
        filledFields: { productName: "EVO" },
        filledExtraFields: {
          Certifications: "ENERGY STAR",
          Dimensions: "6 x 6 inches",
          Efficacy: "96.15",
          Productname: "EVO",
        },
      },
    } as FixtureScheduleLineDraft;

    const entries = fixtureDialogDataEntries(line, line.manufacturerEnrichment);
    const labels = entries.map((e) => e.label);
    expect(labels.filter((l) => l === "Certifications")).toHaveLength(1);
    expect(labels.filter((l) => l === "Dimensions")).toHaveLength(1);
    expect(labels.filter((l) => l === "Efficacy")).toHaveLength(1);
    expect(labels.filter((l) => l.toLowerCase() === "productname")).toHaveLength(0);
    expect(entries.find((e) => e.key === "productName")).toMatchObject({ value: "EVO" });
  });

  it("matches OEM-filled extra fields by canonical concept, not raw spelling", () => {
    const line = {
      tag: "L9",
      manufacturer: "WE-EF",
      model: "139-2512",
      extraFields: {
        "IP rating": "IP 65",
      },
      manufacturerEnrichment: {
        status: "verified",
        confidence: 1,
        filledExtraFields: {
          IP: "IP65",
        },
      },
    } as FixtureScheduleLineDraft;

    const enriched = enrichmentWithOemFieldProvenance(line, line.manufacturerEnrichment!);
    const row = { ...line, manufacturerEnrichment: enriched };

    expect(enriched.oemFilledExtraFieldKeys).toContain("IP");
    expect(isOemFilledField(row, "IP")).toBe(true);
    expect(extraFieldDisplay(row, "IP")).toEqual({
      value: "IP65",
      fromOem: true,
    });
  });

  it("shows OEM-only additional technical fields in the fixture dialog", () => {
    const line = {
      tag: "L10",
      manufacturer: "Light Graphix",
      model: "LD56-C1-500",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 1,
        oemAdditionalFields: {
          "IP rating": "IP 66",
          "Beam angle": "25 deg",
        },
      },
    } as FixtureScheduleLineDraft;

    const enriched = enrichmentWithOemFieldProvenance(line, line.manufacturerEnrichment!);
    const row = { ...line, manufacturerEnrichment: enriched };
    const entries = fixtureDialogDataEntries(line, line.manufacturerEnrichment);

    expect(enriched.oemFilledExtraFieldKeys).toEqual(
      expect.arrayContaining(["Beam", "IP"])
    );
    expect(extraFieldDisplay(row, "IP")).toEqual({
      value: "IP66",
      fromOem: true,
    });
    expect(entries.find((e) => e.key === "extra:IP")).toMatchObject({
      label: "IP",
      value: "IP66",
      fromOem: true,
    });
    expect(entries.find((e) => e.key === "extra:Beam")).toMatchObject({
      label: "Beam",
      value: "25 deg",
      fromOem: true,
    });
  });
});
