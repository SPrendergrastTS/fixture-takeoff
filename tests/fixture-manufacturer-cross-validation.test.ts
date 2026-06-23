import { describe, expect, it } from "vitest";

import {
  crossValidateScheduleWithOemEvidence,
  synthesizeFixtureRowWithOemEvidence,
} from "@/lib/services/fixtureManufacturerCrossValidation.service";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { CrossValidationReport } from "@/schemas/fixtureScheduleExtractionAgent";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

describe("fixture manufacturer cross validation", () => {
  it("reports trusted OEM extra-field conflicts by canonical concept", () => {
    const line: FixtureScheduleLineDraft = {
      tag: "L1",
      quantity: 1,
      manufacturer: "WE-EF",
      model: "139-2512",
      extraFields: {
        "IP rating": "65",
      },
    };
    const enrichment: FixtureManufacturerEnrichment = {
      status: "verified",
      confidence: 0.95,
      modelMatchOnPage: true,
      specSheetUrl: "https://www.we-ef.com/spec.pdf",
      filledFields: {},
      oemAdditionalFields: {
        IP: "IP66",
      },
    };

    const validation = crossValidateScheduleWithOemEvidence(line, enrichment);

    expect(validation.trustOemSpecs).toBe(true);
    expect(validation.conflicts).toEqual([
      expect.objectContaining({
        field: "IP",
        scheduleValue: "IP65",
        oemValue: "IP66",
        severity: "info",
      }),
    ]);
  });

  it("canonicalizes and corrects trusted OEM additional extras without duplicating schedule extra columns", () => {
    const line: FixtureScheduleLineDraft = {
      tag: "L1",
      quantity: 1,
      manufacturer: "WE-EF",
      model: "139-2512",
      extraFields: {
        "IP rating": "65",
      },
    };
    const enrichment: FixtureManufacturerEnrichment = {
      status: "verified",
      confidence: 0.95,
      modelMatchOnPage: true,
      specSheetUrl: "https://www.we-ef.com/spec.pdf",
      filledFields: {},
      oemAdditionalFields: {
        IP: "IP66",
        "Colour rendering (CRI)": "80+ CRI",
        Productname: "FLC220 LED",
      },
    };
    const validation: CrossValidationReport = {
      trustOemSpecs: true,
      trustResolvedModel: false,
      scheduleModel: "139-2512",
      resolvedModel: null,
      conflicts: [],
      humanReviewItems: [],
    };

    const synthesized = synthesizeFixtureRowWithOemEvidence(
      line,
      enrichment,
      validation
    );

    expect(synthesized.extraFields).toEqual({ IP: "IP66", CRI: "80+" });
  });
});
