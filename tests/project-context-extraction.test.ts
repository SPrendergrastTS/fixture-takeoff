import { describe, expect, it } from "vitest";

import {
  extractMeaningfulProjectContextLines,
  projectContextTextFromPdfUnit,
  sanitizeProjectContextWarnings,
} from "@/lib/services/fixture-intake-local/project-context.service";
import type { PdfExtractionUnit } from "@/lib/services/fixture-intake/types";

describe("project context extraction", () => {
  it("preserves PDF page rows instead of flattening each page into one line", () => {
    const unit: PdfExtractionUnit = {
      fileId: "context-1",
      filename: "lighting-controls.pdf",
      pages: [
        {
          pageNumber: 1,
          text: "flattened page text",
          tableTsv: [
            "Lighting Control Schedule",
            "Fixture\tScene\tDriver",
            "L20\tNight event\tDALI",
          ].join("\n"),
        },
        {
          pageNumber: 2,
          text: "",
          tableTsv: "",
        },
      ],
      detectedTables: [],
      imageCandidates: [],
      contacts: [],
      ocrPending: true,
    };

    const text = projectContextTextFromPdfUnit(unit);

    expect(text).toContain("Page 1: Lighting Control Schedule");
    expect(text).toContain("Page 1: L20 | Night event | DALI");
    expect(text).not.toContain("flattened page text");
  });

  it("keeps short fixture tags when they are meaningful context", () => {
    const lines = extractMeaningfulProjectContextLines("L20\n--\nIP66\nDALI control");

    expect(lines).toContain("L20");
    expect(lines).toContain("IP66");
    expect(lines).toContain("DALI control");
    expect(lines).not.toContain("--");
  });

  it("removes internal retry OCR implementation errors from project file warnings", () => {
    const warnings = sanitizeProjectContextWarnings([
      "Lite OCR failed for BPR-BDP-ZZ-00-DR-YL-70-80-0003.pdf: Please provide binary data as `Uint8Array`, rather than `Buffer`.",
      "No fixture-relevant readable text is visible.",
    ]);

    expect(warnings).toEqual(["No fixture-relevant readable text is visible."]);
  });
});
