import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { allowedDomainsForBrand } from "@/lib/services/fixtureManufacturerWeb.service";
import { fetchOfficialSearchResultSource } from "@/lib/services/spec-searcher/page-fetcher";
import { tryAcceptBlockedOfficialSpecUrl } from "@/lib/services/spec-searcher/evidence-drilldown";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";
const bprIt = existsSync(BPR_PDF) ? it : it.skip;
const liveIt = process.env.RUN_LIVE_OEM_TESTS === "1" ? it : it.skip;

describe("BPR L3 intake + fetch", () => {
  bprIt("extracts Linea Light Cubit Pro for L3", async () => {
    const bytes = await readFile(BPR_PDF);
    const pkg = await runFixtureDocumentIntake({
      files: [
        {
          id: "bpr",
          filename: "bpr.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: Uint8Array.from(bytes),
        },
      ],
    });

    const l3 = pkg.fixtures.find((fixture) => fixture.tag === "L3");
    expect(l3?.manufacturerRaw).toMatch(/linea light/i);
    expect(l3?.modelNumberRaw).toBe("77416M12");
    expect(l3?.description).toMatch(/cubit pro/i);
  });

  liveIt("accepts blocked Linea CDN URL when model matches path", async () => {
    const url = "https://static.linealight.com/attachment/datasheet/en-GB/77416M12";
    const allowed = allowedDomainsForBrand("Linea Light", "linealight.com");

    const source = await fetchOfficialSearchResultSource(url, allowed, {
      remainingHeadlessPdfAttempts: 0,
    });

    expect(source.fetchStatus).toBe("blocked");

    const acc = {
      bestSource: null,
      guide: null,
      evidence: [],
      validation: { segments: [], finalTokens: [], unresolvedPlaceholders: [] },
    };
    expect(
      tryAcceptBlockedOfficialSpecUrl(
        {
          fixtureId: "l3",
          modelNumberRaw: "77416M12",
          description: "Cubit Pro",
        },
        url,
        acc,
        "linealight.com"
      )
    ).toBe(true);
    expect(acc.specSheetUrl).toBe(url);
    expect(acc.urlOnlySpecAccepted).toBe(true);
  });
});
