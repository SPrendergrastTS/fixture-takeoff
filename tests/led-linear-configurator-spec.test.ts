import { describe, expect, it } from "vitest";

import {
  extractLedLinearDatasheetUrlsFromHtml,
  isLedLinearConfiguratorSpecUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  ledLinearConfiguratorPageUrlGuesses,
  ledLinearConfiguratorCategory,
  ledLinearDensityCategory,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import { collectPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/evidence-drilldown";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const L13_FIXTURE: SpecSearchInput = {
  fixtureId: "l13",
  tag: "L13",
  manufacturerRaw: "LED Linear",
  manufacturerNormalized: "LED Linear",
  modelNumberRaw: "XOOLINE HYD HD10 W820 318 B OL LSDCMP IP67",
  description: "XOOLINE HD10",
};

const L18_FIXTURE: SpecSearchInput = {
  fixtureId: "l18",
  tag: "L18",
  manufacturerRaw: "LED Linear",
  manufacturerNormalized: "LED Linear",
  modelNumberRaw: "VENUS SV HE05 W825 XXX DC IP67",
  description: "VENUS SV HE05 W825 XXX DC IP67",
};

const USER_SPEC_URL =
  "https://www.led-linear.com/products?tx_led_product%5Baction%5D=download&tx_led_product%5Bcontroller%5D=Product&tx_led_product%5Bdownloads%5D%5Bactions%5D%5B0%5D=datasheet&tx_led_product%5Bfamily%5D=192&tx_led_product%5BlightSource%5D=1&tx_led_product%5Bproduct%5D=769&tx_led_product%5Btransmission%5D=329&cHash=16c0bc87507ed72ec62b28b920b2c847";

describe("LED Linear configurator spec URLs", () => {
  it("recognizes TYPO3 datasheet download URLs", () => {
    expect(isLedLinearConfiguratorSpecUrl(USER_SPEC_URL)).toBe(true);
    expect(isLedLinearConfiguratorSpecUrl("https://www.led-linear.com/products/xooline-ip67")).toBe(
      false
    );
  });

  it("maps HYD HD10 schedule to high-density category/2 configurator page", () => {
    expect(ledLinearDensityCategory(L13_FIXTURE.modelNumberRaw)).toBe(2);
    expect(ledLinearConfiguratorPageUrlGuesses("XOOLINE HD10", L13_FIXTURE.modelNumberRaw)[0]).toBe(
      "https://www.led-linear.com/products/xooline-ip67/lighting-source/static-white/category/2"
    );
  });

  it("maps VENUS SV schedules to the side-view category/7 configurator page", () => {
    expect(ledLinearConfiguratorCategory("VENUS SV", L18_FIXTURE.modelNumberRaw)).toBe(7);
    expect(
      ledLinearConfiguratorPageUrlGuesses("VENUS SV", L18_FIXTURE.modelNumberRaw)[0]
    ).toBe(
      "https://www.led-linear.com/products/venus-family-ip67/lighting-source/static-white/category/7"
    );
  });

  it("prioritizes configurator page before family landing page", () => {
    const urls = collectPriorityDirectSpecUrls(L13_FIXTURE, "led-linear.com");
    expect(urls[0]).toContain("/category/2");
    expect(urls.some((url) => url.includes("xooline-hd10"))).toBe(false);
  });

  it("extracts embedded datasheet URL from configurator HTML", () => {
    const html = `
      <a href="/products?tx_led_product%5Baction%5D=download&amp;tx_led_product%5Bcontroller%5D=Product&amp;tx_led_product%5Bdownloads%5D%5Bactions%5D%5B0%5D=datasheet&amp;tx_led_product%5Bfamily%5D=192&amp;tx_led_product%5BlightSource%5D=1&amp;tx_led_product%5Bproduct%5D=769&amp;tx_led_product%5Btransmission%5D=329&amp;cHash=16c0bc87507ed72ec62b28b920b2c847">download</a>
    `;
    const urls = extractLedLinearDatasheetUrlsFromHtml(
      html,
      "https://www.led-linear.com/products/xooline-ip67/lighting-source/static-white/category/2"
    );
    expect(urls[0]).toContain("product%5D=769");
    expect(urls[0]).toContain("datasheet");
  });
});
