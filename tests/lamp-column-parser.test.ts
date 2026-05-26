import { describe, expect, it } from "vitest";

import {
  mergeLampAttributesFromFields,
  parseLampColumnAttributes,
} from "@/lib/services/fixture-intake/lamp-column-parser";

describe("lamp column parser", () => {
  it("parses BPR-style Lamp(s) blobs into structured attributes", () => {
    const blob =
      "Output: 3500lm, 4000K, 80 CRI, 1% 0-10V dimming, Recessed, LED, 120V";

    expect(parseLampColumnAttributes(blob)).toMatchObject({
      lumens: "3500lm",
      colorTemp: "4000K",
      cri: "80",
      dimming: "0-10V",
      mounting: "Recessed",
      type: "LED",
      voltage: "120V",
    });
  });

  it("merges lamp blobs into attrs and evidence without overwriting existing values", () => {
    const evidence: Array<{ field: string; value: string }> = [];
    const attrs = mergeLampAttributesFromFields({
      fields: {
        lampType: "4000K, 90 CRI, 3000lm recessed LED",
      },
      attrs: { colorTemp: "3500K" },
      evidence,
      evidenceBase: {
        sourceFileId: "f1",
        sourceFileName: "schedule.pdf",
        pageNumber: 1,
      },
    });

    expect(attrs.colorTemp).toBe("3500K");
    expect(attrs.cri).toBe("90");
    expect(attrs.lumens).toBe("3000lm");
    expect(attrs.mounting).toBe("Recessed");
    expect(evidence.some((item) => item.field === "cri" && item.value === "90")).toBe(true);
  });
});
