import { describe, expect, it } from "vitest";

import { rowEnrichmentContext } from "@/lib/services/fixtureScheduleExecutiveDescription.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

describe("rowEnrichmentContext", () => {
  it("canonicalizes schedule and OEM extra fields before executive description prompts", () => {
    const context = rowEnrichmentContext({
      tag: "L1",
      quantity: 1,
      manufacturer: "WE-EF",
      productName: "FLC220 LED",
      model: "139-2512",
      extraFields: {
        "IP rating": "IP65",
        Productname: "duplicate identity",
      },
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        filledExtraFields: {
          "Ingress protection": "IP66",
        },
        oemAdditionalFields: {
          "Colour rendering (CRI)": "80+ CRI",
          Productname: "duplicate identity",
        },
      },
    } as FixtureScheduleLineDraft);

    expect(context.specs).toMatchObject({
      IP: "IP66",
      CRI: "80+",
    });
    expect(context.extraFields).toEqual({
      IP: "IP66",
      CRI: "80+",
    });
    expect(context.specs).not.toHaveProperty("IP rating");
    expect(context.specs).not.toHaveProperty("Ingress protection");
    expect(context.specs).not.toHaveProperty("OEM:Colour rendering (CRI)");
    expect(context.specs).not.toHaveProperty("Productname");
  });
});
