import { describe, expect, it } from "vitest";

import {
  selectFixtureScheduleOrderSource,
  sortFixtureCandidatesByScheduleOrder,
} from "@/lib/services/fixture-intake/fixture-schedule-ordering.service";
import type {
  DocumentClassification,
  FixtureCandidate,
  FixtureEvidence,
} from "@/lib/services/fixture-intake/types";

const FILES = [
  {
    id: "luminaire-schedule",
    filename: "BPR-BDP-ZZ-00-SC-YL-70-80-0001_Schedule of Luminaires.pdf",
  },
  {
    id: "control-schedule",
    filename: "BPR-BDP-ZZ-00-SC-YL-70-80-0002_Lighting Control Schedule.pdf",
  },
];

const SOURCE_DOCUMENTS: DocumentClassification[] = [
  {
    fileId: "luminaire-schedule",
    classification: "fixture_schedule",
    confidence: 0.95,
    reasons: ["Schedule-like column headers detected"],
  },
  {
    fileId: "control-schedule",
    classification: "fixture_schedule",
    confidence: 0.95,
    reasons: ["Schedule-like column headers detected"],
  },
];

describe("fixture schedule ordering", () => {
  it("uses the schedule of luminaires as the default order source", () => {
    const candidates = [
      candidate("L4A", { luminaireRow: 4, controlRow: 1 }),
      candidate("L1", { luminaireRow: 1, controlRow: 2 }),
      candidate("L6", { luminaireRow: 6, controlRow: 3 }),
      candidate("L2", { luminaireRow: 2, controlRow: 4 }),
      candidate("L4", { controlRow: 5 }),
    ];

    const source = selectFixtureScheduleOrderSource({
      fixtures: candidates,
      files: FILES,
      sourceDocuments: SOURCE_DOCUMENTS,
    });
    const ordered = sortFixtureCandidatesByScheduleOrder({
      fixtures: candidates,
      files: FILES,
      sourceDocuments: SOURCE_DOCUMENTS,
    });

    expect(source?.id).toBe("luminaire-schedule");
    expect(ordered.map((fixture) => fixture.tag)).toEqual(["L1", "L2", "L4A", "L6", "L4"]);
  });
});

function candidate(
  tag: string,
  rows: { luminaireRow?: number; controlRow?: number }
): FixtureCandidate {
  const evidence: FixtureEvidence[] = [];
  if (rows.controlRow != null) {
    evidence.push(evidenceFor(tag, FILES[1]!, rows.controlRow));
  }
  if (rows.luminaireRow != null) {
    evidence.push(evidenceFor(tag, FILES[0]!, rows.luminaireRow));
  }

  return {
    id: tag,
    tag,
    manufacturerRaw: "WE-EF",
    manufacturerNormalized: "WE-EF",
    modelNumberRaw: `${tag}-MODEL`,
    modelNumberCleanGuess: `${tag}-MODEL`,
    description: `${tag} fixture`,
    quantity: undefined,
    locations: [],
    drawingRefs: [],
    technicalAttributes: {},
    contacts: [],
    images: [],
    evidence,
    conflicts: [],
    missingRequiredFields: [],
    confidence: 0.9,
    status: "ready_for_search",
    searchHints: [],
  };
}

function evidenceFor(
  tag: string,
  file: { id: string; filename: string },
  row: number
): FixtureEvidence {
  return {
    field: "tag",
    value: tag,
    sourceFileId: file.id,
    sourceFileName: file.filename,
    pageNumber: 1,
    row,
    column: "Type",
    cell: `Type:${tag}`,
    evidenceText: `Schedule row ${tag}`,
    confidence: 0.9,
  };
}
