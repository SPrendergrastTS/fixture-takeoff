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
    expect(candidateTokensForSegment("CRI", "80+")).toContain("80CRI");
    expect(candidateTokensForSegment("Color Temperature", "4000K")).toContain("40K");
    expect(candidateTokensForSegment("Voltage", "277V")).toContain("277");
    expect(candidateTokensForSegment("Rated input", "37 W")).toContain("37W");
    expect(candidateTokensForSegment("Beam", "25 deg")).toContain("25D");
    expect(candidateTokensForSegment("IP rating", "IP 66")).toContain("IP66");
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

  it("resolves additional order-code segments from normalized fixture attributes", () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l1",
      modelNumberRaw: "139-2512",
      technicalAttributes: {
        environmentRating: "IP 66",
        wattage: "37 W",
        voltage: "277V",
        beamAngle: "25 deg",
        control: "DALI dimming",
      },
    };

    expect(
      resolveIntakeSegmentMatch(
        fixture,
        {
          name: "IP rating",
          position: 1,
          allowedValues: ["IP65", "IP66"],
          required: true,
          evidence: "IP options",
        },
        "IP65 IP66"
      )
    ).toMatchObject({ resolvedToken: "IP66", source: "technicalAttributes" });
    expect(
      resolveIntakeSegmentMatch(
        fixture,
        {
          name: "Rated input",
          position: 2,
          allowedValues: ["20W", "37W"],
          required: true,
          evidence: "input power options",
        },
        "20W 37W"
      )
    ).toMatchObject({ resolvedToken: "37W", source: "technicalAttributes" });
    expect(
      resolveIntakeSegmentMatch(
        fixture,
        {
          name: "Beam",
          position: 3,
          allowedValues: ["15D", "25D"],
          required: true,
          evidence: "beam options",
        },
        "15D 25D"
      )
    ).toMatchObject({ resolvedToken: "25D", source: "technicalAttributes" });
    expect(
      resolveIntakeSegmentMatch(
        fixture,
        {
          name: "Control",
          position: 4,
          allowedValues: ["DALI", "DMX"],
          required: true,
          evidence: "control options",
        },
        "DALI DMX"
      )
    ).toMatchObject({ resolvedToken: "DALI", source: "technicalAttributes" });
    expect(
      resolveIntakeSegmentMatch(
        fixture,
        {
          name: "Voltage",
          position: 5,
          allowedValues: ["120", "277"],
          required: true,
          evidence: "voltage options",
        },
        "120 277"
      )
    ).toMatchObject({ resolvedToken: "277", source: "technicalAttributes" });
  });

  it("resolves segments from canonical aliases in raw intake evidence", () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l1",
      modelNumberRaw: "139-2512",
      intakeEvidence: [
        {
          field: "Power consumptions",
          value: "37 W",
          evidenceText: "Power consumptions: 37 W",
          sourceUrl: "schedule.pdf",
          sourceType: "manufacturer_pdf",
          confidence: 0.9,
        },
      ],
    };

    const match = resolveIntakeSegmentMatch(
      fixture,
      {
        name: "Rated input",
        position: 1,
        allowedValues: ["20W", "37W"],
        required: true,
        evidence: "rated input options",
      },
      "20W 37W"
    );

    expect(match).toMatchObject({
      rawValue: "37 W",
      resolvedToken: "37W",
      source: "intakeEvidence",
    });
  });

  it("summarizes structured schedule attributes for the detail panel", () => {
    const lines = intakeEvidenceSummary({
      fixtureId: "l1",
      technicalAttributes: {
        wattage: "42W",
        cri: "80",
        colorTemp: "4000K",
        lumens: "3500lm",
        beamAngle: "25 deg",
        environmentRating: "IP66",
        control: "DALI",
      },
    });

    expect(lines).toEqual([
      "Wattage: 42W",
      "CRI: 80",
      "Color temp: 4000K",
      "Lumens: 3500lm",
      "Beam angle: 25 deg",
      "Environment: IP66",
      "Control: DALI",
    ]);
  });
});
