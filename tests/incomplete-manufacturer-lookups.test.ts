import { describe, expect, it } from "vitest";

import { buildIncompleteLookupRows } from "@/components/drawings/incomplete-manufacturer-lookups-panel";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

describe("buildIncompleteLookupRows", () => {
  it("skips verified rows and explains not_found with model", () => {
    const lines: FixtureScheduleLineDraft[] = [
      {
        tag: "L1",
        quantity: 1,
        manufacturer: "WE-EF",
        model: "139-2512",
        manufacturerEnrichment: {
          status: "verified",
          confidence: 0.92,
          modelMatchOnPage: true,
          primaryDocumentUrl: "https://we-ef.com/x",
          searchedAt: new Date().toISOString(),
        },
      },
      {
        tag: "L5",
        quantity: 1,
        manufacturer: "Linea Light",
        model: "77416M12",
        manufacturerEnrichment: {
          status: "not_found",
          confidence: 0.2,
          officialManufacturerDomain: "linealight.com",
          notes: "Could not find model 77416M12 on linealight.com.",
          searchedAt: new Date().toISOString(),
        },
      },
    ];

    const rows = buildIncompleteLookupRows(lines);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tag).toBe("L5");
    expect(rows[0]?.issues.some((i) => i.includes("77416M12"))).toBe(true);
  });
});
