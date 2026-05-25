import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { validateFixtureCandidates } from "@/lib/services/fixture-intake/fixture-validator";
import { detectFixtureCandidatesFromExtractions } from "@/lib/services/fixture-intake/fixture-candidate-detector";
import type { DocumentFileInput } from "@/lib/services/fixture-intake/types";

const CLEAN_SCHEDULE_CSV = `TYPE,MANUFACTURER,MODEL #,DESCRIPTION,QTY,VOLTAGE,FINISH
L1,Lithonia,CPX 2X4 ALO8 SWW7,2x4 LED flat panel,42,MVOLT,white
L2,Lithonia,CPX 2X2 ALO8 SWW7,2x2 LED flat panel,18,MVOLT,white`;

const MESSY_SCHEDULE = `Ref. L3A L3B
TYPE\tMFR\tCAT. NO.\tDESC\tQTY
L3A\tGotham\tEVO 40/25 6AR LS MVOLT GZ1\t6" square downlight\t1\tMVOLT\t`;

const DUPLICATE_TAG_CSV = `TYPE,MANUFACTURER,MODEL #
L4,Peerless,OPM4 LLP 16FT
L4,Prudential,P43-PSTD`;

function csvFile(id: string, filename: string, content: string): DocumentFileInput {
  return {
    id,
    filename,
    mimeType: "text/csv",
    uploadedAt: new Date().toISOString(),
    content: Buffer.from(content, "utf8"),
  };
}

describe("fixture document intake", () => {
  it("extracts a clean lighting schedule with evidence", async () => {
    const pkg = await runFixtureDocumentIntake({
      projectId: "test",
      files: [csvFile("f1", "lighting-schedule.csv", CLEAN_SCHEDULE_CSV)],
    });

    expect(pkg.fixtures.length).toBeGreaterThanOrEqual(2);
    const l1 = pkg.fixtures.find((f) => f.tag === "L1");
    expect(l1).toMatchObject({
      manufacturerRaw: "Lithonia",
      modelNumberRaw: "CPX 2X4 ALO8 SWW7",
      status: "ready_for_search",
    });
    expect(l1?.evidence.some((e) => e.field === "tag" && e.value === "L1")).toBe(true);
    expect(l1?.searchHints.some((h) => h.includes("Lithonia"))).toBe(true);
  });

  it("handles messy fixture schedule rows", async () => {
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f2", "fixture-schedule.tsv", MESSY_SCHEDULE)],
    });
    const l3a = pkg.fixtures.find((f) => f.tag === "L3A");
    expect(l3a?.manufacturerRaw).toBe("Gotham");
    expect(l3a?.modelNumberRaw).toContain("EVO");
  });

  it("flags duplicate tag conflicts", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f3", "dup.csv", DUPLICATE_TAG_CSV)],
      pdfUnits: [],
      excelUnits: [
        {
          fileId: "f3",
          filename: "dup.csv",
          sheets: [],
          detectedTables: [
            {
              sourceFileId: "f3",
              sheetName: "dup",
              headerRowIndex: 0,
              headers: ["TYPE", "MANUFACTURER", "MODEL #"],
              rows: [
                ["L4", "Peerless", "OPM4 LLP 16FT"],
                ["L4", "Prudential", "P43-PSTD"],
              ],
            },
          ],
          contacts: [],
        },
      ],
    });

    const { fixtures } = validateFixtureCandidates(candidates);
    expect(fixtures.some((f) => f.status === "conflicting_data")).toBe(true);
  });

  it("rejects specification prose rows that only look like schedule columns", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f-spec", "specification.pdf", "")],
      pdfUnits: [
        {
          fileId: "f-spec",
          filename: "specification.pdf",
          pages: [],
          detectedTables: [
            {
              sourceFileId: "f-spec",
              pageNumber: 3,
              headerRowIndex: 0,
              headers: ["Type", "Manufacturer", "Model", "Qty"],
              rows: [
                ["SOLE", "PRODUCT OR MANUFACTURER", "SOURCE", "-"],
                ["SINGLE", "PRODUCT OR MANUFACTURER", "SOURCE IS NAMED", "-"],
                ["SUBJECT", "TO COMPLIANCE WITH REQUIREMENTS", "COMPARABLE", "-"],
              ],
            },
          ],
          imageCandidates: [],
          contacts: [],
          ocrPending: false,
        },
      ],
      excelUnits: [],
    });

    expect(candidates).toEqual([]);
  });

  it("flags missing manufacturer", async () => {
    const csv = `TYPE,MODEL #,QTY
L9,ABC-100,3`;
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f4", "missing-mfr.csv", csv)],
    });
    expect(pkg.fixtures[0]?.status).toBe("needs_user_review");
    expect(pkg.fixtures[0]?.missingRequiredFields).toContain("manufacturer");
  });

  it("collects contact/domain hints", async () => {
    const csv = `TYPE,MANUFACTURER,MODEL #,NOTES
L1,Peerless,OPM4,Contact sales@peerlesslighting.com for submittal`;
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f5", "contacts.csv", csv)],
    });
    expect(pkg.globalContacts.some((c) => c.email?.includes("@"))).toBe(true);
  });
});
