import { describe, expect, it } from "vitest";

import {
  isOemEvidenceComplete,
  isQualifyingProductPageUrl,
} from "@/lib/services/spec-searcher/evidence-drilldown";

describe("evidence drilldown", () => {
  it("requires a fetched spec PDF before stopping without an ordering guide", () => {
    expect(
      isOemEvidenceComplete({
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
      })
    ).toBe(false);

    expect(
      isOemEvidenceComplete({
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
        bestSource: {
          url: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
          domain: "designlightprojects.co.uk",
          title: "",
          mimeType: "application/pdf",
          text: "ordering guide",
          fetchedAt: new Date().toISOString(),
          fetchStatus: "ok",
          sourceType: "manufacturer_pdf",
        },
      })
    ).toBe(true);

    expect(
      isOemEvidenceComplete({
        productPageUrl:
          "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
      })
    ).toBe(false);

    expect(
      isOemEvidenceComplete({
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
        bestSource: {
          url: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
          domain: "designlightprojects.co.uk",
          title: "",
          mimeType: "application/pdf",
          text: "ordering guide with enough readable OEM content for validation",
          pdfText: "ordering guide with enough readable OEM content for validation",
          fetchedAt: new Date().toISOString(),
          fetchStatus: "ok",
          sourceType: "manufacturer_pdf",
        },
      })
    ).toBe(true);

    expect(
      isOemEvidenceComplete({
        specSheetUrl: "https://designlightprojects.co.uk/downloads/specs/lp-ms-12.pdf",
      })
    ).toBe(false);
  });

  it("rejects OEM search result pages and bare homepages as product pages", () => {
    expect(
      isQualifyingProductPageUrl("https://designlightprojects.co.uk/?s=LEDSTAR")
    ).toBe(false);
    expect(isQualifyingProductPageUrl("https://www.linealight.com/")).toBe(false);
    expect(isQualifyingProductPageUrl("https://www.linealight.com/en")).toBe(false);
    expect(
      isQualifyingProductPageUrl(
        "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/"
      )
    ).toBe(true);
    expect(
      isQualifyingProductPageUrl(
        "https://api.we-ef.com/v3/public/luminaires/flc230/pdf/flc230.pdf"
      )
    ).toBe(false);
  });
});
