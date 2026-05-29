import { describe, expect, it } from "vitest";

import { isManufacturerHtmlErrorPage } from "@/lib/services/fixtureManufacturerWeb.service";
import { findOneFixture } from "@/lib/services/spec-searcher/spec-finder-agent";
import {
  ledLinearConfiguratorPageUrlGuesses,
  ledLinearProductFamilySlug,
  ledLinearProductPageUrlGuesses,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import { collectPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/evidence-drilldown";
import { StubWebSearchProvider } from "@/lib/services/spec-searcher/web-search-provider";
import { InMemorySpecSearcherCache } from "@/lib/services/spec-searcher/cache";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const L13_FIXTURE: SpecSearchInput = {
  fixtureId: "l13",
  tag: "L13",
  manufacturerRaw: "LED Linear",
  manufacturerNormalized: "LED Linear",
  modelNumberRaw: "XOOLINE HYD HD10 W820 318 B OL LSDCMP IP67",
  description: "XOOLINE HD10",
  intakeEvidence: [
    {
      field: "productName",
      value: "XOOLINE HD10",
      sourceFileId: "d",
      sourceFileName: "bpr.pdf",
      evidenceText: "XOOLINE HD10",
      confidence: 0.9,
    },
  ],
};

const L13_DATASHEET_URL =
  "https://www.led-linear.com/products?tx_led_product%5Baction%5D=download&tx_led_product%5Bcontroller%5D=Product&tx_led_product%5Bdownloads%5D%5Bactions%5D%5B0%5D=datasheet&tx_led_product%5Bfamily%5D=192&tx_led_product%5BlightSource%5D=1&tx_led_product%5Bproduct%5D=769&tx_led_product%5Btransmission%5D=329&cHash=16c0bc87507ed72ec62b28b920b2c847";

const CONFIGURATOR_HTML = `
  <html><body>
    <h1>XOOLINE IP67 HD</h1>
    <a href="/products?tx_led_product%5Baction%5D=download&amp;tx_led_product%5Bcontroller%5D=Product&amp;tx_led_product%5Bdownloads%5D%5Bactions%5D%5B0%5D=datasheet&amp;tx_led_product%5Bfamily%5D=192&amp;tx_led_product%5BlightSource%5D=1&amp;tx_led_product%5Bproduct%5D=769&amp;tx_led_product%5Btransmission%5D=329&amp;cHash=16c0bc87507ed72ec62b28b920b2c847">Spec sheet</a>
  </body></html>
`;

describe("BPR L13 LED Linear spec find", () => {
  it("detects LED Linear styled 404 pages", () => {
    const html = `
      <html><body>
        <h1>OOPS... WHO TURNED THE LIGHT OFF?</h1>
        <p>404 - Requested page cannot be found, but we have some alternatives for you:</p>
      </body></html>
    `;
    expect(isManufacturerHtmlErrorPage(html)).toBe(true);
  });

  it("maps XOOLINE HD10 IP67 to xooline-ip67 family page", () => {
    expect(
      ledLinearProductFamilySlug("XOOLINE HD10", L13_FIXTURE.modelNumberRaw)
    ).toBe("xooline-ip67");
    expect(ledLinearProductPageUrlGuesses("XOOLINE HD10", L13_FIXTURE.modelNumberRaw)[0]).toBe(
      "https://www.led-linear.com/products/xooline-ip67"
    );
  });

  it("prioritizes HD configurator page over xooline-hd10 slug", () => {
    const urls = collectPriorityDirectSpecUrls(L13_FIXTURE, "led-linear.com");
    expect(urls[0]).toContain("/category/2");
    expect(urls.some((url) => url.includes("xooline-hd10"))).toBe(false);
    expect(ledLinearConfiguratorPageUrlGuesses("XOOLINE HD10", L13_FIXTURE.modelNumberRaw)[0]).toContain(
      "/category/2"
    );
  });

  it("finds spec from configurator page HTML and rejects 404 slug", async () => {
    const provider = new StubWebSearchProvider(
      {},
      [
        {
          title: "Bad guess",
          url: "https://www.led-linear.com/products/xooline-hd10",
          snippet: "404",
          domain: "led-linear.com",
          rank: 1,
          sourceTypeGuess: "manufacturer_page",
          confidence: 0.5,
        },
        {
          title: "XOOLINE IP67 HD configurator",
          url: "https://www.led-linear.com/products/xooline-ip67/lighting-source/static-white/category/2",
          snippet: "Spec sheet download W820 HD10",
          domain: "led-linear.com",
          rank: 2,
          sourceTypeGuess: "manufacturer_page",
          confidence: 0.9,
        },
      ]
    );

    const badPageHtml = `
      <html><body>
        <h1>OOPS... WHO TURNED THE LIGHT OFF?</h1>
        <p>404 - Requested page cannot be found</p>
      </body></html>
    `;

    const result = await findOneFixture(
      L13_FIXTURE,
      {
        maxConcurrency: 1,
        maxSearchAttemptsPerFixture: 6,
        maxFetchedSourcesPerFixture: 8,
        maxOfficialDomainSearches: 6,
        maxDistributorClueSearches: 1,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
        maxHeadlessPdfAttempts: 0,
        fastBatchMode: true,
      },
      provider,
      new InMemorySpecSearcherCache(),
      async (url) => {
        if (url.includes("xooline-hd10")) {
          return {
            url,
            domain: "led-linear.com",
            title: "404",
            mimeType: "text/html",
            html: badPageHtml,
            text: "OOPS WHO TURNED THE LIGHT OFF 404 Requested page cannot be found",
            fetchedAt: new Date().toISOString(),
            fetchStatus: "ok",
            sourceType: "manufacturer_page",
          };
        }
        if (url.includes("product%5D=769") || url === L13_DATASHEET_URL) {
          return {
            url,
            domain: "led-linear.com",
            title: "Spec",
            mimeType: "application/pdf",
            text: "XOOLINE HYD HD10 W820 318 B OL LSDCMP IP67 White High Efficiency HD IP67 spec sheet",
            pdfText: "XOOLINE HYD HD10 W820 318 B OL LSDCMP IP67 White High Efficiency HD IP67 spec sheet",
            fetchedAt: new Date().toISOString(),
            fetchStatus: "ok",
            sourceType: "manufacturer_pdf",
          };
        }
        if (url.includes("/category/2")) {
          return {
            url,
            domain: "led-linear.com",
            title: "XOOLINE IP67 HD",
            mimeType: "text/html",
            html: CONFIGURATOR_HTML,
            text: "XOOLINE IP67 HD W820 HD10 spec sheet",
            fetchedAt: new Date().toISOString(),
            fetchStatus: "ok",
            sourceType: "manufacturer_page",
          };
        }
        return {
          url,
          domain: "led-linear.com",
          title: "XOOLINE IP67",
          mimeType: "text/html",
          html: CONFIGURATOR_HTML,
          text: "XOOLINE IP67 W820 HD10 XOOLINE HYD HD10 spec sheet",
          fetchedAt: new Date().toISOString(),
          fetchStatus: "ok",
          sourceType: "manufacturer_page",
        };
      }
    );

    expect(result.status, JSON.stringify(result, null, 2)).not.toBe("not_found");
    expect(result.specSheetUrl).toContain("product%5D=769");
    expect(result.specSheetUrl).toContain("datasheet");
    expect(result.specSheetUrl).not.toContain("xooline-hd10");
  }, 30_000);
});
