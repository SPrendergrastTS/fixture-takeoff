import { describe, expect, it } from "vitest";

import { sanitizeExtractedCitationUrl } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import {
  buildOpenAiManufacturerSearchQueries,
  mapCitationUrlsToSearchResults,
} from "@/lib/services/spec-searcher/openai-web-search";

describe("openai web search provider", () => {
  it("maps citation URLs to ranked search results on allowed OEM domains", () => {
    const results = mapCitationUrlsToSearchResults({
      urls: [
        "https://lightprojects.co.uk/wp-content/uploads/2025/06/453100000-LEDStar-Mini-Standard-Spotlight-Specsheet-12.2.26.pdf",
        "https://lightprojects.co.uk/product-ranges/light-projects/light-projects-interior_exterior/ledstar_ultimate/ledstar_ultimate_mini/ledstar-ultimate-mini-spotlight/",
        "https://www.graybar.com/product/example",
      ],
      snippet: "Light Projects LEDSTAR mini spotlight",
      manufacturer: "Light Projects",
      manufacturerDomain: "lightprojects.co.uk",
    });

    expect(results).toHaveLength(2);
    expect(results[0]?.sourceTypeGuess).toBe("manufacturer_pdf");
    expect(results.some((result) => result.url.includes("ledstar-ultimate-mini"))).toBe(true);
    expect(results.every((result) => result.domain.includes("lightprojects"))).toBe(true);
  });

  it("filters reseller hosts even when no domain hint is provided", () => {
    const results = mapCitationUrlsToSearchResults({
      urls: ["https://www.amazon.com/dp/example", "https://we-ef.com/us/products/flc220-led"],
      snippet: "WE-EF FLC220",
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.domain).toBe("we-ef.com");
  });

  it("sanitizes markdown-corrupted citation URLs", () => {
    expect(
      sanitizeExtractedCitationUrl(
        "https://www.designlightprojects.co.uk/contact](https://www.designlightprojects.co.uk/contact"
      )
    ).toBe("https://www.designlightprojects.co.uk/contact");
    expect(
      sanitizeExtractedCitationUrl(
        "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf)."
      )
    ).toBe("https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf");
  });

  it("adds Light Projects mini spot queries for 4531 schedules", () => {
    const queries = buildOpenAiManufacturerSearchQueries({
      manufacturer: "Light Projects",
      model: "4531 0 00 1 0 - 927 70",
      description: "LEDSTAR Mini spotlight",
      manufacturerDomain: "lightprojects.co.uk",
      baseQueries: ['site:lightprojects.co.uk "4531"'],
    });
    expect(queries.some((q) => /site:lightprojects\.co\.uk/i.test(q))).toBe(true);
    expect(queries.some((q) => /4531/i.test(q))).toBe(true);
  });
});
