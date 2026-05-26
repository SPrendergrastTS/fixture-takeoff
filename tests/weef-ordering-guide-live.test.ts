import { describe, expect, it } from "vitest";

import { detectOrderingGuidePageNumbers } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { parseWeEfOrderingGuideFromSpecText } from "@/lib/services/spec-searcher/ordering-guide-parser";
import { fetchDocumentWithCap, normalizeWeEfSpecSheetPdfUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import { extractTextFromPdfBytes } from "@/lib/services/fixtureSchedulePdf.service";

describe("WE-EF live spec ordering options", () => {
  it("does not surface header/footer tokens as Driver options", async () => {
    const url = normalizeWeEfSpecSheetPdfUrl(
      "https://api.we-ef.com/v3/public/luminaires/flc230-led-[gp]/pdf/en"
    )!;
    const fetched = await fetchDocumentWithCap(url);
    expect(fetched.kind).toBe("pdf");
    if (fetched.kind !== "pdf") return;

    const text = await extractTextFromPdfBytes(new Uint8Array(fetched.bytes));
    const pages = detectOrderingGuidePageNumbers(text);
    expect(pages[0]).toBeGreaterThanOrEqual(4);
    expect(pages).not.toContain(2);

    const guide = parseWeEfOrderingGuideFromSpecText(text);
    expect(guide).not.toBeNull();

    const driverOptions = guide?.segments.find((segment) => segment.name === "Driver")?.allowedValues ?? [];
    expect(driverOptions).not.toContain("WE-EF");
    expect(driverOptions).not.toContain("LIGHTING");
    expect(driverOptions).not.toContain("USA");
    expect(driverOptions).toContain("ECG");

    const finishOptions = guide?.segments.find((segment) => segment.name === "Finish")?.allowedValues ?? [];
    expect(finishOptions).toEqual(
      expect.arrayContaining(["RAL9004", "RAL9016", "RAL8019", "RAL9007"])
    );
  }, 60_000);
});
