import { describe, expect, it } from "vitest";

import {
  catalogDocumentGroundsFixture,
  catalogGroundingForLine,
  snapshotLineForProofCapture,
} from "@/lib/services/fixtureManufacturerCatalogGrounding.service";

describe("fixtureManufacturerCatalogGrounding", () => {
  it("grounds segmented schedule order codes on OEM document text", () => {
    const grounded = catalogDocumentGroundsFixture({
      scheduleModel: "45008030-927-70-1",
      urls: ["https://example.com/specs/45008030-927-70-1.pdf"],
      textSources: ["Light Projects Mini 45008030 927 70 1 cut sheet"],
    });
    expect(grounded).toBe(true);
  });

  it("rejects a peer PDF that only matches a different SKU from the same brand", () => {
    const grounded = catalogDocumentGroundsFixture({
      scheduleModel: "4531 0 00 1 0 - 927",
      urls: ["https://example.com/specs/45008030-927-70-1.pdf"],
      textSources: ["45008030-927-70-1 Mini bollard specification"],
    });
    expect(grounded).toBe(false);
  });

  it("accepts resolved catalog when schedule string uses spaces", () => {
    const line = {
      tag: "L4A",
      model: "4531 0 00 1 0 - 927",
      catalogNumber: null,
    };
    const grounded = catalogGroundingForLine({
      line,
      resolvedModel: "453100010927",
      urls: ["https://example.com/product/453100010927"],
      textSources: ["Order code 453100010927"],
    });
    expect(grounded).toBe(true);
  });

  it("snapshots row tag and model for proof capture", () => {
    const line = {
      tag: " L12 ",
      manufacturer: "Stoane Lighting",
      model: "MUSHROOM",
      catalogNumber: "16931",
      extraFields: { Finish: "Bronze" },
    };
    const snap = snapshotLineForProofCapture(line);
    expect(snap.tag).toBe("L12");
    expect(snap.model).toBe("MUSHROOM");
    expect(snap.extraFields).toEqual({ Finish: "Bronze" });
    expect(snap.extraFields).not.toBe(line.extraFields);
  });
});
