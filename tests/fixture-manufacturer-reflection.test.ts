import { describe, it, expect } from "vitest";

import { buildReflectionInput } from "@/lib/services/fixtureManufacturerReflection.service";

describe("fixtureManufacturerReflection", () => {
  it("builds a prompt that includes peers and failures by tag", () => {
    const { systemPrompt, userPrompt } = buildReflectionInput({
      brand: "Light Projects",
      officialDomain: "designlightprojects.co.uk",
      peers: [
        {
          tag: "L4",
          productName: "Mini Spot",
          model: "LP-MS-12",
          productPageUrl: "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
          specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
        },
        {
          tag: "L6",
          productName: "Floodlight",
          model: "LP-FL-24",
          productPageUrl: "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-floodlight/",
          specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-fl-24.pdf",
        },
      ],
      failures: [
        {
          tag: "L5",
          productName: "Spot Big",
          model: "4548 OEO",
          notes: "spec not discovered",
          productPageUrl: null,
        },
      ],
    });

    expect(systemPrompt).toContain("procurement reasoning assistant");
    expect(systemPrompt).toContain("OEM");
    expect(userPrompt).toContain("Light Projects");
    expect(userPrompt).toContain("designlightprojects.co.uk");
    expect(userPrompt).toContain("[L4]");
    expect(userPrompt).toContain("[L6]");
    expect(userPrompt).toContain("[L5]");
    expect(userPrompt).toContain("Mini Spot");
    expect(userPrompt).toContain("Spot Big");
  });

  it("caps peer list at 8 entries and failure list at 5", () => {
    const manyPeers = Array.from({ length: 12 }, (_, i) => ({
      tag: `L${i + 1}`,
      productName: `Product ${i + 1}`,
      model: `M${i + 1}`,
      productPageUrl: `https://acme.com/products/p${i + 1}`,
      specSheetUrl: null,
    }));
    const manyFailures = Array.from({ length: 10 }, (_, i) => ({
      tag: `F${i + 1}`,
      productName: `Fail ${i + 1}`,
      model: `MF${i + 1}`,
      notes: null,
      productPageUrl: null,
    }));
    const { userPrompt } = buildReflectionInput({
      brand: "Acme",
      officialDomain: "acme.com",
      peers: manyPeers,
      failures: manyFailures,
    });
    // First 8 peers included, 9th onward excluded
    expect(userPrompt).toContain("[L8]");
    expect(userPrompt).not.toContain("[L9]");
    // First 5 failures included, 6th onward excluded
    expect(userPrompt).toContain("[F5]");
    expect(userPrompt).not.toContain("[F6]");
  });

  it("renders missing values as em-dashes (never as 'null')", () => {
    const { userPrompt } = buildReflectionInput({
      brand: "Acme",
      officialDomain: null,
      peers: [
        {
          tag: "L1",
          productName: null,
          model: null,
          productPageUrl: null,
          specSheetUrl: null,
        },
      ],
      failures: [],
    });
    expect(userPrompt).toContain("Official domain: (unknown)");
    expect(userPrompt).toContain("productPage=—");
    expect(userPrompt).toContain("specSheet=—");
    expect(userPrompt).not.toContain("null");
  });
});
