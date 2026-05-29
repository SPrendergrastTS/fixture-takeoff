import { describe, expect, it } from "vitest";

import { runIntakeVisionPipeline } from "@/lib/services/fixture-intake/intake-vision-pipeline";
import type { FixtureCandidate } from "@/lib/services/fixture-intake/types";

describe("intake vision pipeline", () => {
  it("returns deterministic candidates when OpenAI is not configured", async () => {
    const candidate: FixtureCandidate = {
      id: "c1",
      tag: "L1",
      manufacturerRaw: "Lithonia",
      modelNumberRaw: "CPX 2X4",
      confidence: 0.7,
      status: "ready_for_search",
      evidence: [
        {
          field: "tag",
          value: "L1",
          sourceFileId: "file-1",
          sourceFileName: "schedule.pdf",
          pageNumber: 1,
          evidenceText: "L1",
          confidence: 0.9,
        },
      ],
      searchHints: [],
      contacts: [],
      technicalAttributes: {},
    };

    const result = await runIntakeVisionPipeline({
      files: [
        {
          id: "file-1",
          filename: "schedule.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: Buffer.from("%PDF-1.4"),
        },
      ],
      pdfUnits: [
        {
          fileId: "file-1",
          filename: "schedule.pdf",
          pages: [{ pageNumber: 1, text: "L1 Lithonia CPX", tableTsv: "TYPE\tMFR\nL1\tLithonia" }],
          detectedTables: [],
          imageCandidates: [],
          contacts: [],
          ocrPending: false,
        },
      ],
      deterministicCandidates: [candidate],
    });

    expect(result.usedVision).toBe(false);
    expect(result.candidates).toEqual([candidate]);
  });
});
