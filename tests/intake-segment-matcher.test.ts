import { describe, expect, it } from "vitest";

import {
  candidateTokensForSegment,
  intakeEvidenceSummary,
  resolveIntakeSegmentMatch,
} from "@/lib/services/spec-searcher/intake-segment-matcher";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

describe("intake segment matcher", () => {
  it("derives CRI and color-temp tokens from schedule attributes", () => {
    expect(candidateTokensForSegment("CRI", "80")).toContain("80CRI");
    expect(candidateTokensForSegment("Color Temperature", "4000K")).toContain("40K");
  });

  it("resolves CRI segment from technicalAttributes when model token is missing", () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l1",
      modelNumberRaw: "BPR 2X4",
      technicalAttributes: {
        cri: "80",
        colorTemp: "4000K",
        mounting: "Recessed",
      },
    };

    const criMatch = resolveIntakeSegmentMatch(
      fixture,
      {
        name: "CRI",
        position: 2,
        allowedValues: ["80CRI", "90CRI"],
        required: true,
        evidence: "CRI column",
      },
      "BPR 2X4 ordering guide CRI 80CRI"
    );

    expect(criMatch).toMatchObject({
      rawValue: "80",
      resolvedToken: "80CRI",
      source: "technicalAttributes",
    });
  });

  it("summarizes structured schedule attributes for the detail panel", () => {
    const lines = intakeEvidenceSummary({
      fixtureId: "l1",
      technicalAttributes: {
        cri: "80",
        colorTemp: "4000K",
        lumens: "3500lm",
      },
    });

    expect(lines).toEqual(["CRI: 80", "Color temp: 4000K", "Lumens: 3500lm"]);
  });
});
