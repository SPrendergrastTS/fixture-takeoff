import { describe, expect, it } from "vitest";

import {
  answerProcurementQuestion,
  buildProcurementQuestions,
  buildValidationSnapshots,
  syncProcurementQuestions,
} from "@/lib/services/fixture-intake/procurement-questions.service";
import type { BidComparisonResponse } from "@/lib/fixture-intake/bids";
import type { FixtureSeed, IntakeDocument } from "@/lib/fixture-intake/types";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";

describe("procurement questions", () => {
  it("generates stable designer questions for unresolved project configurator gaps", () => {
    const fixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const model = resolvedFixture("spec-l1", "GP 139-2512 [Finish]", {
      gapName: "Finish",
      allowedValues: ["RAL9004", "RAL9016"],
    });

    const questions = buildProcurementQuestions({
      projectDocumentId: "project-q-gap",
      specFixtures: [fixture],
      specFindResults: [],
      modelConfigureResults: [model],
      now: "2026-06-01T00:00:00.000Z",
    });

    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({
      projectDocumentId: "project-q-gap",
      dedupeKey: "project:spec-l1:gap:Finish",
      audience: "designer",
      category: "configuration_gap",
      severity: "blocker",
      suggestedOptions: ["RAL9004", "RAL9016"],
    });
  });

  it("generates bidder questions for link, OEM, commercial, and feature issues", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const bidFixture = fixtureSeed("bid-l1", "Bid row 1", "WE-EF", "139-2512");
    const comparison: BidComparisonResponse = {
      specDocument: document("spec-doc"),
      specFixtures: [specFixture],
      bids: [
        {
          document: document("bid-doc"),
          uploadedAt: "2026-06-01T00:00:00.000Z",
          vendorName: "Acme Lighting",
          fixtures: [
            {
              bidDocumentId: "bid-doc",
              bidFixtureId: "bid-l1",
              bidFixture,
              linkedSpecFixtureId: null,
              linkedSpecTag: null,
              linkKind: "unmatched",
              specFixture: null,
              specOemResult: null,
              bidSpecFindResult: null,
              bidOemResult: null,
              oemComparison: {
                status: "unlinked",
                label: "Link bid fixture",
                specModelNumber: null,
                bidModelNumber: null,
                specGapCount: 0,
                bidGapCount: 0,
              },
              decisionReadiness: {
                status: "needs_link",
                label: "Link needed",
                ready: false,
                reasons: [],
              },
              featureRows: [
                {
                  key: "leadTime",
                  label: "Lead time",
                  group: "commercial",
                  specValue: null,
                  bidValue: null,
                  status: "missing_bid",
                  blocker: false,
                },
              ],
              blockers: [],
              commercial: {
                quantity: null,
                unitPrice: null,
                extendedPrice: null,
                leadTime: null,
                alternate: null,
                notes: null,
              },
              decision: "pending",
              decisionNote: null,
            },
          ],
          summary: {
            totalFixtures: 1,
            linkedFixtures: 0,
            unresolvedOemFixtures: 1,
            pricedFixtures: 0,
            decisionReadyFixtures: 0,
            reviewRequiredFixtures: 1,
            promotedFixtures: 0,
            eliminatedFixtures: 0,
            featureMismatchFixtures: 0,
            commercialGapFixtures: 1,
          },
        },
      ],
    };

    const questions = buildProcurementQuestions({
      projectDocumentId: "spec-doc",
      specFixtures: [specFixture],
      specFindResults: [],
      modelConfigureResults: [],
      bidComparison: comparison,
      now: "2026-06-01T00:00:00.000Z",
    });

    expect(questions.map((question) => question.category)).toEqual([
      "bid_link",
      "commercial_gap",
    ]);
    expect(questions[0]?.sourceRefs[0]).toMatchObject({
      source: "bid_fixture",
      documentId: "bid-doc",
      vendorName: "Acme Lighting",
    });
  });

  it("preserves answered questions and dismisses stale open questions on sync", async () => {
    const projectDocumentId = `project-sync-${Date.now()}`;
    const generated = buildProcurementQuestions({
      projectDocumentId,
      specFixtures: [fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512")],
      specFindResults: [],
      modelConfigureResults: [
        resolvedFixture("spec-l1", "GP 139-2512 [Finish]", { gapName: "Finish" }),
      ],
    });

    const synced = await syncProcurementQuestions({ projectDocumentId, generated });
    const answered = await answerProcurementQuestion({
      projectDocumentId,
      questionId: synced[0]!.id,
      answer: "RAL9004",
    });
    expect(answered.status).toBe("answered");

    const afterRefresh = await syncProcurementQuestions({
      projectDocumentId,
      generated: [],
    });
    expect(afterRefresh.find((question) => question.id === answered.id)).toMatchObject({
      status: "answered",
      answer: "RAL9004",
    });
  });

  it("records unresolved question ids in validation snapshots", () => {
    const fixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const questions = buildProcurementQuestions({
      projectDocumentId: "snapshot-project",
      specFixtures: [fixture],
      specFindResults: [],
      modelConfigureResults: [
        resolvedFixture("spec-l1", "GP 139-2512 [Finish]", { gapName: "Finish" }),
      ],
    });

    const snapshots = buildValidationSnapshots({
      projectDocumentId: "snapshot-project",
      specFixtures: [fixture],
      modelConfigureResults: [
        resolvedFixture("spec-l1", "GP 139-2512 [Finish]", { gapName: "Finish" }),
      ],
      questions,
    });

    expect(snapshots[0]).toMatchObject({
      fixtureId: "spec-l1",
      unresolvedQuestionIds: [questions[0]!.id],
    });
  });
});

function document(id: string): IntakeDocument {
  return {
    id,
    filename: `${id}.pdf`,
    projectName: "Project",
    contentType: "application/pdf",
    documentType: "fixture_schedule",
    status: "extracted",
    classificationReason: null,
  };
}

function fixtureSeed(
  fixtureId: string,
  tag: string,
  manufacturer: string,
  model: string
): FixtureSeed {
  return {
    fixtureId,
    tag,
    manufacturerRaw: manufacturer,
    manufacturerNormalized: manufacturer,
    modelNumberRaw: model,
    modelNumberCleanGuess: model,
    description: `${tag} fixture`,
    quantity: 1,
    technicalAttributes: {},
    contacts: [],
    sourceEvidence: [],
    confidence: {
      requiredFields: 1,
      modelConfidence: 0.9,
      quantityConfidence: 0.9,
      overall: 0.9,
    },
    status: "ready_for_search",
    searchHints: [],
  };
}

function resolvedFixture(
  fixtureId: string,
  assembledModelNumber: string,
  options: { gapName?: string; allowedValues?: string[] } = {}
): ResolvedFixture {
  const gapName = options.gapName;
  return {
    fixtureId,
    status: gapName ? "resolved_partial" : "resolved",
    manufacturer: "WE-EF",
    manufacturerDomain: "we-ef.com",
    specSheetUrl: "https://we-ef.com/spec.pdf",
    finalModelNumber: assembledModelNumber,
    modelNumberRaw: assembledModelNumber,
    unresolvedPlaceholders: gapName
      ? [{ segment: gapName, reason: "Missing user selection", allowedValues: options.allowedValues }]
      : [],
    specSheetSegments: [],
    resolvedAttributes: {},
    unresolvedAttributes: {},
    confidenceScore: gapName ? 0.6 : 0.95,
    confidenceLabel: gapName ? "medium" : "high",
    evidence: [],
    rejectedSources: [],
    searchAttempts: [],
    nextActions: [],
    configuratorMirror: {
      fixtureId,
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
      modelNumberRaw: assembledModelNumber,
      segments: gapName
        ? [
            {
              name: gapName,
              position: 0,
              required: true,
              allowedValues: options.allowedValues ?? [],
              selectedValue: null,
              sourceValue: null,
              status: "gap",
              gap: true,
              reason: "Missing user selection",
            },
          ]
        : [],
      assembledModelNumber,
      hasGaps: Boolean(gapName),
      gapCount: gapName ? 1 : 0,
    },
  };
}
