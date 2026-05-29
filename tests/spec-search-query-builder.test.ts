import { describe, expect, it } from "vitest";

import {
  buildOemSiteRestrictedQueries,
  buildWebSpecSearchQueries,
  combinatorialSpecPdfQueries,
  modelNumberSearchPrefixes,
} from "@/lib/services/spec-searcher/spec-search-query-builder";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

describe("spec search query builder", () => {
  it("derives model prefixes for common schedule formats", () => {
    expect(modelNumberSearchPrefixes("139-2512")).toEqual(
      expect.arrayContaining(["139-2512", "139"])
    );
    expect(modelNumberSearchPrefixes("77416M12")).toEqual(
      expect.arrayContaining(["77416M12", "77416"])
    );
    expect(modelNumberSearchPrefixes("4531 0 00 0 1 0 - 927 70")).toEqual(
      expect.arrayContaining(["4531 0 00 0 1 0 - 927 70", "4531"])
    );
  });

  it("builds pairwise and triple combos of manufacturer product spec pdf", () => {
    const queries = combinatorialSpecPdfQueries("Linea Light", "Cubit Pro");
    expect(queries).toContain("Linea Light Cubit Pro");
    expect(queries).toContain("Linea Light spec pdf");
    expect(queries).toContain("Linea Light Cubit Pro spec");
    expect(queries).toContain("Cubit Pro spec pdf");
  });

  it("restricts site queries to model and product only", () => {
    const queries = buildOemSiteRestrictedQueries({
      manufacturerDomain: "linealight.com",
      model: "77416M12",
      productName: "Cubit Pro",
    });
    expect(queries.some((q) => q.includes("77416"))).toBe(true);
    expect(queries.some((q) => q.includes("Cubit Pro"))).toBe(true);
    expect(queries.some((q) => /site:linealight\.com.*Linea Light/i.test(q))).toBe(false);
  });

  it("includes manufacturer product spec pdf combos in web queries", () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l3",
      manufacturerNormalized: "Linea Light",
      modelNumberRaw: "77416M12",
      description: "Cubit Pro",
      intakeEvidence: [
        {
          field: "productName",
          value: "Cubit Pro",
          sourceFileId: "d",
          sourceFileName: "s.pdf",
          evidenceText: "Cubit Pro",
          confidence: 0.9,
        },
      ],
    };
    const queries = buildWebSpecSearchQueries({ fixture, manufacturer: "Linea Light" });
    expect(queries[0]).toBe("Linea Light Cubit Pro");
    expect(queries.some((q) => /Linea Light.*Cubit Pro.*pdf/i.test(q))).toBe(true);
    expect(queries.some((q) => /77416M12.*pdf/i.test(q))).toBe(true);
  });

  it("skips N/A model noise and uses primary OEM for distributor strings", () => {
    const fixture: SpecSearchInput = {
      fixtureId: "l16",
      manufacturerRaw: "Santa & Cole via David Village Lighting",
      modelNumberRaw: "N/A",
      description: "Wally Cestita",
      intakeEvidence: [
        {
          field: "productName",
          value: "Wally Cestita",
          sourceFileId: "d",
          sourceFileName: "s.pdf",
          evidenceText: "Wally Cestita",
          confidence: 0.9,
        },
      ],
    };
    const queries = buildWebSpecSearchQueries({
      fixture,
      manufacturer: "Santa & Cole via David Village Lighting",
    });
    expect(queries[0]).toBe("Santa & Cole Wally Cestita");
    expect(queries.some((q) => /\bN\/A\b/i.test(q))).toBe(false);
  });
});
