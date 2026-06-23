import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { extractPdfDocument } from "@/lib/services/fixture-intake/pdf-extractor";
import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { parseScheduleRowsFromTableTsv } from "@/lib/services/fixtureScheduleTableParse.service";
import { scorePageForLightingFixtureSchedule } from "@/lib/services/fixtureSchedulePdf.service";

const PDF = "./storage/filestore/7c32621d-d5df-40dc-829b-8a3567e3aa5e.pdf";
const fixtureIt = existsSync(PDF) ? it : it.skip;

describe("e71-user.pdf intake debug", () => {
  fixtureIt("parses schedule rows from real upload", async () => {
    const bytes = await readFile(PDF);
    const unit = await extractPdfDocument({
      id: "f",
      filename: "e71-user.pdf",
      mimeType: "application/pdf",
      uploadedAt: new Date().toISOString(),
      content: Uint8Array.from(bytes),
    });

    const schedulePages = unit.pages.filter(
      (p) => scorePageForLightingFixtureSchedule(p.text) >= 4
    );

    let legacyRowCount = 0;
    for (const page of schedulePages) {
      legacyRowCount += parseScheduleRowsFromTableTsv(page.tableTsv).length;
    }

    const pkg = await runFixtureDocumentIntake({
      files: [
        {
          id: "f",
          filename: "e71-user.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: Uint8Array.from(bytes),
        },
      ],
    });

    expect(legacyRowCount).toBeGreaterThan(0);
    expect(pkg.fixtures.length).toBeGreaterThan(0);
    expect(pkg.fixtures.filter((f) => f.description?.trim()).length).toBeGreaterThan(0);
    expect(pkg.extractionSummary.needsReviewCount + pkg.extractionSummary.readyCount).toBeGreaterThan(
      0
    );
  });
});
