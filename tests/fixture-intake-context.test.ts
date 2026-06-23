import { describe, expect, it } from "vitest";

import {
  fixtureProductName,
  intakeDrivenSearchQueries,
  intakeScheduleEvidenceLines,
  weEfDirectSpecUrlGuesses,
  weEfLuminaireApiSlug,
} from "@/lib/services/spec-searcher/fixture-intake-context";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

const weefFixture: SpecSearchInput = {
  fixtureId: "f1",
  tag: "L1",
  manufacturerRaw: "WE-EF",
  manufacturerNormalized: "WE-EF",
  modelNumberRaw: "139-2512",
  description: "FLC220 LED (GP)",
  intakeEvidence: [
    {
      field: "productName",
      value: "FLC220 LED (GP)",
      sourceFileId: "doc",
      sourceFileName: "schedule.pdf",
      evidenceText: "Range: FLC220 LED (GP) Luminaire code: 139-2512",
      confidence: 0.9,
    },
  ],
};

describe("fixture intake context", () => {
  it("extracts product range separate from luminaire code", () => {
    expect(fixtureProductName(weefFixture)).toBe("FLC220 LED (GP)");
    const lines = intakeScheduleEvidenceLines(weefFixture);
    expect(lines.some((line) => line.includes("139-2512"))).toBe(true);
    expect(lines.some((line) => line.includes("FLC220"))).toBe(true);
  });

  it("appends persisted project context lines after schedule evidence", () => {
    const lines = intakeScheduleEvidenceLines({
      ...weefFixture,
      projectContextLines: [
        "123 Buckingham Palace Road lighting notes: Exterior projectors to use black finish unless scheduled otherwise.",
      ],
    });

    expect(lines.some((line) => line.startsWith("Project context:"))).toBe(true);
    expect(lines.join("\n")).toContain("black finish");
  });

  it("builds WE-EF api pdf search queries from intake", () => {
    const queries = intakeDrivenSearchQueries({
      fixture: weefFixture,
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
    });
    expect(queries.some((q) => /api\.we-ef\.com.*FLC220/i.test(q))).toBe(true);
    expect(queries.some((q) => /139-2512/i.test(q))).toBe(true);
  });

  it("guesses WE-EF family PDF URL from product range", () => {
    expect(weEfLuminaireApiSlug("FLC220 LED (GP)")).toBe("flc220-led");
    const urls = weEfDirectSpecUrlGuesses("FLC220 LED (GP)", "139-2512");
    expect(urls.some((url) => url.includes("flc220-led"))).toBe(true);
    expect(urls.some((url) => url.includes("flc230"))).toBe(false);
  });

  it("includes -led-gp variant for FLC210 family sheets", () => {
    const urls = weEfDirectSpecUrlGuesses("FLC210 LED", "139-2391");
    expect(urls).toEqual(
      expect.arrayContaining([
        "https://api.we-ef.com/v3/public/luminaires/flc210-led/pdf/flc210-led.pdf?locale=en-US",
        "https://api.we-ef.com/v3/public/luminaires/flc210-led-gp/pdf/flc210-led-gp.pdf?locale=en-US",
      ])
    );
  });
});
