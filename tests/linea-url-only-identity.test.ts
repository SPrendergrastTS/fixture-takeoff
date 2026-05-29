import { describe, expect, it } from "vitest";

import { specSheetMatchesScheduleFixture } from "@/lib/services/spec-searcher/spec-sheet-identity";

describe("Linea URL-only identity", () => {
  it("accepts static.linealight.com datasheet URL for 77416M12", () => {
    const url = "https://static.linealight.com/attachment/datasheet/en-GB/77416M12";
    expect(
      specSheetMatchesScheduleFixture({
        scheduleModel: "77416M12",
        productName: "Cubit Pro",
        specText: "",
        specUrl: url,
      })
    ).toBe(true);
  });
});
