import { describe, expect, it } from "vitest";

import { findSameModelFamilyPeer } from "@/lib/services/fixtureManufacturerCrossFixture.service";
import type { BrandPeer } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

describe("findSameModelFamilyPeer", () => {
  const l2b = {
    tag: "L2B",
    manufacturer: "PEERLESS LIGHTING",
    model: "OPM4 LLP 16FT MSL8 80CRI 40K",
  } as FixtureScheduleLineDraft;

  it("reuses URLs from a sibling with the same OPM4 family", () => {
    const peers: BrandPeer[] = [
      {
        tag: "L2A",
        productName: "LiteLine LED",
        model: "OPM4 LLP 22FT MSL8 80CRI 40K",
        productPageUrl:
          "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
        specSheetUrl:
          "https://www.acuitybrands.com/api/products/getasset/peerless/366100/246d82d0/opm4.pdf?DOC_Type=SPEC_SHEET",
        status: "verified",
      },
    ];

    const peer = findSameModelFamilyPeer(l2b, peers);
    expect(peer?.tag).toBe("L2A");
    expect(peer?.specSheetUrl).toContain("getasset");
  });

  it("returns null when catalog families differ", () => {
    const peers: BrandPeer[] = [
      {
        tag: "L1",
        productName: "Other",
        model: "FLP2 2X4",
        productPageUrl: "https://www.acuitybrands.com/products/detail/123/flp2",
        specSheetUrl: null,
        status: "verified",
      },
    ];

    expect(findSameModelFamilyPeer(l2b, peers)).toBeNull();
  });
});
