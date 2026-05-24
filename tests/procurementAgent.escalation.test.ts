import { describe, expect, it } from "vitest";

import { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import {
  filterProcurementActionQueue,
  shouldRunRescuePhase,
} from "@/lib/services/procurementAgent/escalationLadder";

describe("procurement escalation ladder", () => {
  it("skips rescue phases already attempted in procurement", () => {
    const scratchpad = new BrandScratchpad({
      brandKey: "peerless",
      officialDomain: "acuitybrands.com",
      displayName: "Peerless",
    });
    scratchpad.markProcurementActionAttempted("peer_url_template");
    expect(shouldRunRescuePhase(scratchpad, "A")).toBe(false);
    expect(shouldRunRescuePhase(scratchpad, "C")).toBe(true);
  });

  it("filters procurement queue by attempted actions", () => {
    const scratchpad = new BrandScratchpad({
      brandKey: "peerless",
      officialDomain: "acuitybrands.com",
      displayName: "Peerless",
    });
    scratchpad.markProcurementActionAttempted("ai_web_search");
    const filtered = filterProcurementActionQueue(
      ["ai_web_search", "deterministic_search", "headless_spec_browse"],
      scratchpad
    );
    expect(filtered).toEqual(["deterministic_search", "headless_spec_browse"]);
  });
});
