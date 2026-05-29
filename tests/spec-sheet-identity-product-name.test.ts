import { describe, expect, it } from "vitest";

import { specSheetMatchesScheduleFixture } from "@/lib/services/spec-searcher/spec-sheet-identity";

describe("spec sheet identity with product name", () => {
  it("accepts Santa & Cole Wally Cestita spec when schedule model is N/A", () => {
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "N/A",
        productName: "Wally Cestita",
        specText: "Wally Cestita wall lamp technical specifications Santa & Cole",
        specUrl: "https://www.santacole.com/downloads/wally-cestita-spec.pdf",
      })
    ).toBe(true);
  });

  it("accepts catalog model numbers in spec text", () => {
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "3329-3-85",
        productName: "Camouflage",
        specText: "Zero Lighting Camouflage 3329-3-85 ordering information",
        specUrl: "https://www.zerolighting.com/downloads/camouflage-spec.pdf",
      })
    ).toBe(true);
  });
});
