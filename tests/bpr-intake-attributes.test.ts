import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { extractPdfDocument } from "@/lib/services/fixture-intake/pdf-extractor";
import { parseScheduleRowsFromTableTsv } from "@/lib/services/fixtureScheduleTableParse.service";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";

describe("BPR intake attributes", () => {
  it("parses lamp column fields for L1 from card schedule TSV", async () => {
    const bytes = await readFile(BPR_PDF);
    const unit = await extractPdfDocument({
      id: "bpr",
      filename: "bpr.pdf",
      mimeType: "application/pdf",
      uploadedAt: new Date().toISOString(),
      content: Uint8Array.from(bytes),
    });

    const page1 = unit.pages.find((page) => page.pageNumber === 1);
    expect(page1?.tableTsv).toBeTruthy();

    const rows = parseScheduleRowsFromTableTsv(page1!.tableTsv);
    const l1Row = rows.find((row) => row.tag === "L1");
    expect(l1Row?.fields).toMatchObject({
      remarks: "80",
      lumens: "1343lm",
      colorTemp: "2700K",
      lampType: "LED",
      wattage: "42W",
    });
  });

  it("extracts CRI and lumens into technicalAttributes for L1", async () => {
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

    const l1 = pkg.fixtures.find((fixture) => fixture.tag === "L1");
    expect(l1?.technicalAttributes).toMatchObject({
      cri: "80",
      colorTemp: "2700K",
      lumens: "1343lm",
      type: "LED",
      wattage: "42W",
    });
  });
});
