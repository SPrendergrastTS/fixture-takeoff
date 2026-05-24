import { describe, it, expect } from "vitest";

import {
  nominationFromManufacturerModel,
  parseManufacturerModelPattern,
} from "@/schemas/fixtureManufacturerModelPattern";

describe("fixtureManufacturerModelPattern", () => {
  it("generalizes numeric order codes", () => {
    expect(parseManufacturerModelPattern("139-2512")).toBe("###-####");
  });

  it("generalizes mixed alphanumeric segments", () => {
    expect(parseManufacturerModelPattern("OPM4-LLP-16FT")).toBe("OPM#-{segment}-{segment}");
  });

  it("builds model-format nomination for verified OEM domain", () => {
    const nom = nominationFromManufacturerModel({
      model: "139-2512",
      manufacturer: "WE-EF",
      domain: "we-ef.com",
      tag: "L1",
    });
    expect(nom?.key).toBe("mfr_model_format_we_ef_com");
    expect(nom?.instruction).toContain("139-2512");
    expect(nom?.instruction).toContain("###-####");
  });
});
