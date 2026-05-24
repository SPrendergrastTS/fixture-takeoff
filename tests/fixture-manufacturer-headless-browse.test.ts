import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  __testing__,
  browseProductPageHeadless,
  isHeadlessRescueEnabled,
  readManufacturerUrlHeadless,
} from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";

describe("fixtureManufacturerHeadlessBrowse", () => {
  describe("isHeadlessRescueEnabled gating", () => {
    let saved: string | undefined;
    beforeEach(() => {
      saved = process.env.HEADLESS_RESCUE_ENABLED;
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.HEADLESS_RESCUE_ENABLED;
      else process.env.HEADLESS_RESCUE_ENABLED = saved;
    });

    it("returns true by default on Node when env var is unset", () => {
      delete process.env.HEADLESS_RESCUE_ENABLED;
      expect(isHeadlessRescueEnabled()).toBe(true);
    });

    it("returns false when env var is explicitly disabled", () => {
      process.env.HEADLESS_RESCUE_ENABLED = "0";
      expect(isHeadlessRescueEnabled()).toBe(false);
      process.env.HEADLESS_RESCUE_ENABLED = "false";
      expect(isHeadlessRescueEnabled()).toBe(false);
    });

    it("returns true when env var equals '1'", () => {
      process.env.HEADLESS_RESCUE_ENABLED = "1";
      expect(isHeadlessRescueEnabled()).toBe(true);
    });
  });

  describe("browseProductPageHeadless no-op behaviour", () => {
    let saved: string | undefined;
    beforeEach(() => {
      saved = process.env.HEADLESS_RESCUE_ENABLED;
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.HEADLESS_RESCUE_ENABLED;
      else process.env.HEADLESS_RESCUE_ENABLED = saved;
    });

    it("returns a no-op result with a clear reason when disabled", async () => {
      process.env.HEADLESS_RESCUE_ENABLED = "0";
      const result = await browseProductPageHeadless({
        url: "https://www.linealight.com/en/group_horus_concentric/ca120dd1wdi",
        allowedDomains: ["linealight.com"],
      });
      expect(result.pdfUrl).toBeNull();
      expect(result.pageLoaded).toBe(false);
      expect(result.candidates).toEqual([]);
      expect(result.reason).toMatch(/disabled|Headless browse/i);
    });

    it("readManufacturerUrlHeadless returns failed when disabled", async () => {
      process.env.HEADLESS_RESCUE_ENABLED = "0";
      const result = await readManufacturerUrlHeadless({
        url: "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
        allowedDomains: ["acuitybrands.com"],
      });
      expect(result.kind).toBe("failed");
      if (result.kind === "failed") {
        expect(result.reason).toMatch(/disabled/i);
      }
    });
  });

  describe("scoreSpecText scoring", () => {
    const { scoreSpecText } = __testing__;

    it("scores 'Data sheet' / 'Datasheet' / 'Spec sheet' / 'Cut sheet' high", () => {
      expect(scoreSpecText("Data sheet")).toBeGreaterThanOrEqual(10);
      expect(scoreSpecText("Datasheet")).toBeGreaterThanOrEqual(10);
      expect(scoreSpecText("Specification sheet")).toBeGreaterThanOrEqual(10);
      expect(scoreSpecText("Cut sheet")).toBeGreaterThanOrEqual(10);
    });

    it("scores 'Technical data' / 'Submittal' as secondary", () => {
      expect(scoreSpecText("Technical data sheet")).toBeGreaterThan(0);
      expect(scoreSpecText("Submittal")).toBeGreaterThan(0);
    });

    it("returns 0 or negative for unrelated text", () => {
      expect(scoreSpecText("Add to cart")).toBe(0);
      expect(scoreSpecText("")).toBe(0);
    });

    it("penalizes 'installation instruction' / 'user manual'", () => {
      expect(scoreSpecText("Installation instruction")).toBeLessThan(0);
      expect(scoreSpecText("User manual")).toBeLessThan(0);
    });

    it("bonuses 'Download datasheet'", () => {
      const base = scoreSpecText("Datasheet");
      const withDownload = scoreSpecText("Download datasheet");
      expect(withDownload).toBeGreaterThan(base);
    });
  });
});
