import { describe, expect, it } from "vitest";

import {
  plainEnglishGapLine,
  pruneScheduleRedundantUnknownItems,
  pruneSpeculativeUnknownItems,
  pruneUnknownConfigurationItems,
  unknownConfigurationIssueLines,
} from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import { unmatchedScheduleConfigTokens } from "@/lib/services/fixtureManufacturerWeb.service";

describe("fixtureManufacturerUnknownConfigIssues", () => {
  it("does not ask to confirm schedule tokens the user already provided", () => {
    const schedule = "OPM4 LLP 22FT MSL8 80CRI 40K I910LMF 810LMF";
    const items = [
      "Spec sheet ordering guide — confirm: LLP",
      "Spec sheet ordering guide — confirm: 22FT",
      "Spec sheet ordering guide — confirm: XXX",
    ];
    expect(pruneScheduleRedundantUnknownItems(schedule, items)).toEqual([
      "Spec sheet ordering guide — confirm: XXX",
    ]);
  });

  it("formats remaining gaps as guide validation failures", () => {
    const lines = unknownConfigurationIssueLines(
      ["Spec sheet ordering guide — confirm: ZZZ99"],
      "OPM4 LLP 22FT"
    );
    expect(lines[0]).toContain("ZZZ99");
    expect(lines[0]).toContain("ordering guide");
    expect(lines[0]).not.toContain("Human review");
  });

  it("translates LLM unknown-config lines to plain English", () => {
    expect(
      plainEnglishGapLine("Product family — not found in the provided document")
    ).toBe("We couldn’t find this product family on the spec sheet.");
    expect(
      plainEnglishGapLine(
        "Exact fixture length — schedule states to refer to plans"
      )
    ).toContain("see plans");
    expect(
      plainEnglishGapLine("Finish code — schedule unclear")
    ).toContain("Finish color");
    expect(plainEnglishGapLine("Human review — unconfirmed: Optic type — not specified")).toContain(
      "Optic"
    );
  });

  it("drops speculative optic flag when schedule order code already encodes distribution", () => {
    expect(
      pruneSpeculativeUnknownItems("P43-PSTD FLSH LED4 SO R", [
        "Optic type — not specified in the schedule or document",
      ])
    ).toEqual([]);
  });

  it("drops stale generic review flags once verified", () => {
    expect(
      pruneUnknownConfigurationItems("OPM4 LLP 22FT MSL8", {
        status: "verified",
        modelMatchOnPage: true,
        modelConfigurationCompleteness: 1,
        unknownConfigurationItems: ["OEM catalog not fully verified for this model #."],
      })
    ).toEqual([]);
  });
});

describe("ordering guide token aliases", () => {
  it("matches CCT and length codes in spec text", () => {
    const specText = `Ordering Guide
OPM4 LLP 22 80 4000K 277V`;
    const gaps = unmatchedScheduleConfigTokens(
      "OPM4 LLP 22FT MSL8 80CRI 40K 277",
      [],
      specText
    );
    expect(gaps).not.toContain("40K");
    expect(gaps).not.toContain("80CRI");
    expect(gaps).not.toContain("22FT");
    expect(gaps).not.toContain("277");
  });
});
