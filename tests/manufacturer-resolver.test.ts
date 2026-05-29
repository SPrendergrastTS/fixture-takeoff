import { describe, expect, it } from "vitest";

import {
  primaryOemManufacturerName,
  resolveManufacturer,
} from "@/lib/services/spec-searcher/manufacturer-resolver";

describe("manufacturer resolver", () => {
  it("uses primary OEM before via distributor for search and domain lookup", () => {
    expect(primaryOemManufacturerName("Santa & Cole via David Village Lighting")).toBe(
      "Santa & Cole"
    );

    const resolved = resolveManufacturer({
      fixtureId: "l16",
      manufacturerRaw: "Santa & Cole via David Village Lighting",
      modelNumberRaw: "N/A",
    });

    expect(resolved.manufacturer).toBe("Santa & Cole");
    expect(resolved.domain).toBe("santacole.com");
  });
});
