import { describe, expect, it } from "vitest";

import {
  nominationFromManufacturerUrl,
  parseManufacturerUrlPattern,
} from "@/schemas/fixtureManufacturerUrlPattern";

describe("parseManufacturerUrlPattern", () => {
  it("generalizes product slug to placeholder", () => {
    const p = parseManufacturerUrlPattern(
      "https://www.santacole.com/en/lighting/wall-lamps/cirio-591/"
    );
    expect(p?.kind).toBe("product");
    expect(p?.domain).toBe("santacole.com");
    expect(p?.pattern).toBe(
      "https://www.santacole.com/en/lighting/wall-lamps/{product-slug}/"
    );
  });

  it("generalizes PDF filename to placeholder", () => {
    const p = parseManufacturerUrlPattern(
      "https://www.example.com/downloads/FLC220-spec-sheet.pdf"
    );
    expect(p?.kind).toBe("spec");
    expect(p?.pattern).toContain("{spec-document}.pdf");
    expect(p?.pattern).not.toContain("FLC220");
  });
});

describe("nominationFromManufacturerUrl", () => {
  it("does not embed the exact URL in the instruction", () => {
    const url =
      "https://www.santacole.com/en/lighting/wall-lamps/cirio-591/";
    const nom = nominationFromManufacturerUrl({
      url,
      manufacturer: "Santa & Cole",
      model: "Cirio",
      tag: "L16",
    });
    expect(nom?.instruction).toContain("{product-slug}");
    expect(nom?.instruction).not.toContain("cirio-591");
    expect(nom?.instruction).toMatch(/do not reuse/i);
  });
});
