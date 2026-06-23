import { describe, expect, it } from "vitest";

import { splitSchemaColumns } from "@/components/drawings/fixture-schedule-review-table";
import type { DocumentExtractionPlan } from "@/schemas/fixtureScheduleAgent";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function plan(optionalColumns: DocumentExtractionPlan["optionalColumns"]): DocumentExtractionPlan {
  return {
    layoutFamily: "vertical_table",
    requiredColumns: [
      { key: "tag", label: "Type" },
      { key: "productName", label: "Model name" },
      { key: "model", label: "Model #" },
    ],
    optionalColumns,
    revision: 0,
  };
}

describe("splitSchemaColumns", () => {
  it("shows OEM-filled extra columns even when the schedule value is empty", () => {
    const columns = splitSchemaColumns(
      plan([
        {
          key: "IP rating",
          label: "IP rating",
          kind: "extra",
          fillRate: 0.5,
          enrichmentPriority: "prefer_schedule",
          sourceLabels: ["IP rating"],
        },
      ]),
      [
        {
          tag: "L1",
          quantity: 1,
          manufacturerEnrichment: {
            status: "verified",
            confidence: 1,
            filledExtraFields: {
              IP: "IP65",
            },
          },
        } as FixtureScheduleLineDraft,
      ]
    );

    expect(columns.sortedExtraFieldColumns).toEqual(["IP"]);
  });

  it("appends data-backed OEM-only extras once by canonical concept", () => {
    const columns = splitSchemaColumns(
      plan([
        {
          key: "IP rating",
          label: "IP rating",
          kind: "extra",
          fillRate: 0.5,
          enrichmentPriority: "prefer_schedule",
          sourceLabels: ["IP rating"],
        },
        {
          key: "Productname",
          label: "Productname",
          kind: "extra",
          fillRate: 1,
          enrichmentPriority: "schedule_only",
          sourceLabels: ["Productname"],
        },
      ]),
      [
        {
          tag: "L2",
          quantity: 1,
          productName: "FLC220 LED",
          extraFields: {
            Dia: "52mm",
            Diameter: "52mm",
          },
          manufacturerEnrichment: {
            status: "verified",
            confidence: 1,
            oemAdditionalFields: {
              "Beam angle": "25 deg",
              "IP rating": "IP 65",
            },
          },
        } as FixtureScheduleLineDraft,
      ]
    );

    expect(columns.sortedExtraFieldColumns).toEqual(["IP", "Beam", "Diameter"]);
  });
});
