import { describe, expect, it } from "vitest";

import { enrichSourceWithDiscoveredSpecSheet } from "@/lib/services/spec-searcher/spec-sheet-discovery";
import type { FetchedSource } from "@/lib/services/spec-searcher/types";

describe("spec sheet discovery", () => {
  it("follows WE-EF family spec PDF links embedded in product page HTML", async () => {
    const productPage: FetchedSource = {
      url: "https://we-ef.com/us/products/projectors/flc220-led-[gp]",
      domain: "we-ef.com",
      title: "FLC220 LED",
      mimeType: "text/html",
      html: `{"pdf":"https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US"}`,
      text: "FLC220 LED family projector",
      fetchedAt: new Date().toISOString(),
      fetchStatus: "ok",
      sourceType: "manufacturer_product_page",
    };

    const pdfSource: FetchedSource = {
      url: "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
      domain: "api.we-ef.com",
      title: "",
      mimeType: "application/pdf",
      text: "FLC220 LED family spec sheet ordering guide",
      pdfText: "FLC220 LED family spec sheet ordering guide",
      fetchedAt: new Date().toISOString(),
      fetchStatus: "ok",
      sourceType: "manufacturer_pdf",
    };

    const enriched = await enrichSourceWithDiscoveredSpecSheet({
      fetched: productPage,
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
      fetchSource: async (url) => (url.includes("api.we-ef.com") ? pdfSource : productPage),
    });

    expect(enriched.productPageUrl).toBe(productPage.url);
    expect(enriched.specSheetUrl).toContain("api.we-ef.com");
    expect(enriched.source.sourceType).toBe("manufacturer_pdf");
  });

  it("follows search result pages to product detail and spec PDF", async () => {
    const searchPage: FetchedSource = {
      url: "https://designlightprojects.co.uk/?s=LEDSTAR",
      domain: "designlightprojects.co.uk",
      title: "Search results",
      mimeType: "text/html",
      html: `<a href="/product-ranges/light-projects/light-projects-mini-spot/">Mini Spot</a>
        <a href="/downloads/specs/45008030-927-70-1.pdf">Spec sheet</a>`,
      text: "Search results for LEDSTAR",
      fetchedAt: new Date().toISOString(),
      fetchStatus: "ok",
      sourceType: "manufacturer_product_page",
    };

    const productPage: FetchedSource = {
      url: "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
      domain: "designlightprojects.co.uk",
      title: "Mini Spot",
      mimeType: "text/html",
      html: `<a href="/downloads/specs/45008030-927-70-1.pdf">Download spec</a>`,
      text: "LEDSTAR Minispotlight",
      fetchedAt: new Date().toISOString(),
      fetchStatus: "ok",
      sourceType: "manufacturer_product_page",
    };

    const pdfSource: FetchedSource = {
      url: "https://designlightprojects.co.uk/downloads/specs/45008030-927-70-1.pdf",
      domain: "designlightprojects.co.uk",
      title: "",
      mimeType: "application/pdf",
      text: "45008030-927-70 ordering guide",
      pdfText: "45008030-927-70 ordering guide",
      fetchedAt: new Date().toISOString(),
      fetchStatus: "ok",
      sourceType: "manufacturer_pdf",
    };

    const enriched = await enrichSourceWithDiscoveredSpecSheet({
      fetched: searchPage,
      manufacturer: "Light Projects",
      manufacturerDomain: "designlightprojects.co.uk",
      rankTokens: ["LEDSTAR", "Minispotlight"],
      productName: "LEDSTAR Minispotlight",
      fetchSource: async (url) => {
        if (url.endsWith(".pdf")) return pdfSource;
        if (url.includes("mini-spot")) return productPage;
        return searchPage;
      },
    });

    expect(enriched.productPageUrl).toContain("light-projects-mini-spot");
    expect(enriched.specSheetUrl).toContain("45008030-927-70-1.pdf");
    expect(enriched.source.sourceType).toBe("manufacturer_pdf");
  });
});
