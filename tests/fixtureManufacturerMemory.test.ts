import { describe, expect, it } from "vitest";

import { mergeFixtureCorrectionNominations } from "@/lib/services/fixtureAgentMemory.service";
import {
  deriveManufacturerReprocessNominations,
  partitionFixtureMemoryNominations,
} from "@/lib/services/fixtureManufacturerMemory.service";
import {
  emptyFixtureAgentMemoryPayload,
  fixtureAgentMemoryOrgRowId,
} from "@/schemas/fixtureAgentMemory";

describe("deriveManufacturerReprocessNominations", () => {
  it("nominates domain and URLs from HITL hints", () => {
    const nominations = deriveManufacturerReprocessNominations(
      {
        officialManufacturerDomain: "santacole.com",
        productPageUrl: "https://www.santacole.com/en/lighting/wall-lamps/cirio-591/",
      },
      { tag: "L16", manufacturer: "Santa & Cole", model: "N/A" }
    );
    expect(nominations.map((n) => n.key)).toContain("mfr_hitl_official_domain");
    const pathNom = nominations.find((n) => n.key.startsWith("mfr_product_path_"));
    expect(pathNom?.instruction).toContain("{product-slug}");
    expect(pathNom?.instruction).not.toContain("cirio-591");
  });
});

describe("partitionFixtureMemoryNominations", () => {
  it("routes manufacturer keys to manufacturer bucket", () => {
    const { takeoff, manufacturer } = partitionFixtureMemoryNominations([
      { key: "location_not_description", title: "a", instruction: "b" },
      { key: "mfr_product_path_santacole_com", title: "c", instruction: "d" },
    ]);
    expect(takeoff.map((n) => n.key)).toEqual(["location_not_description"]);
    expect(manufacturer.map((n) => n.key)).toEqual(["mfr_product_path_santacole_com"]);
  });
});

describe("org-scoped fixture memory", () => {
  it("promotes rules independently per org row id", () => {
    const orgId = fixtureAgentMemoryOrgRowId("org_test_1");
    expect(orgId).toBe("org:org_test_1");

    let globalPayload = emptyFixtureAgentMemoryPayload();
    let orgPayload = emptyFixtureAgentMemoryPayload();
    const nom = {
      key: "mfr_hitl_official_domain",
      title: "OEM domain",
      instruction: "Use santacole.com for Santa & Cole.",
    };

    for (const uploadId of ["d1", "d2", "d3"]) {
      orgPayload = mergeFixtureCorrectionNominations(orgPayload, [nom], uploadId);
    }
    globalPayload = mergeFixtureCorrectionNominations(globalPayload, [nom], "d-other");

    expect(orgPayload.standingRules).toHaveLength(1);
    expect(globalPayload.standingRules).toHaveLength(0);
    expect(orgPayload.pendingByKey["mfr_hitl_official_domain"]).toBeUndefined();
  });
});
