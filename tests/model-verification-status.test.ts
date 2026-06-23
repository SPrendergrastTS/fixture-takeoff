import { describe, expect, it } from "vitest";

import { modelVerificationState } from "@/lib/fixture-intake/model-verification-status";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";

const fixture: FixtureSeed = {
  fixtureId: "fx-1",
  tag: "L1",
  manufacturerRaw: "WE-EF",
  manufacturerNormalized: "WE-EF",
  modelNumberRaw: "139-2512",
  modelNumberCleanGuess: "139-2512",
  description: null,
  quantity: null,
  technicalAttributes: {},
  contacts: [],
  sourceEvidence: [],
  confidence: {
    requiredFields: 1,
    modelConfidence: 0.9,
    quantityConfidence: 0.5,
    overall: 0.9,
  },
  status: "ready_for_search",
  searchHints: [],
};

function specFind(overrides: Partial<SpecFindResult> = {}): SpecFindResult {
  return {
    fixtureId: "fx-1",
    tag: "L1",
    status: "found",
    manufacturer: "WE-EF",
    searchAttempts: [],
    rejectedSources: [],
    evidence: [],
    confidence: { score: 0.85, label: "high", factors: [] },
    officialSource: true,
    ...overrides,
  };
}

function model(overrides: Partial<ResolvedFixture> = {}): ResolvedFixture {
  return {
    fixtureId: "fx-1",
    tag: "L1",
    status: "resolved",
    manufacturer: "WE-EF",
    finalModelNumber: "GP 139-2512 1343.5 lm RAL9004",
    modelNumberRaw: "139-2512",
    unresolvedPlaceholders: [],
    specSheetSegments: [],
    resolvedAttributes: {},
    unresolvedAttributes: {},
    confidenceScore: 0.92,
    confidenceLabel: "high",
    evidence: [],
    rejectedSources: [],
    searchAttempts: [],
    nextActions: [],
    configuratorMirror: {
      fixtureId: "fx-1",
      tag: "L1",
      assembledModelNumber: "GP 139-2512 1343.5 lm RAL9004",
      hasGaps: false,
      gapCount: 0,
      segments: [],
    },
    ...overrides,
  };
}

describe("model verification status", () => {
  it("marks a gap-free resolved model as verified", () => {
    expect(
      modelVerificationState({
        fixture,
        specFindResult: specFind(),
        modelConfigureResult: model(),
      }).status
    ).toBe("verified");
  });

  it("does not verify a resolved model that drops the scheduled model number", () => {
    const state = modelVerificationState({
      fixture,
      specFindResult: specFind(),
      modelConfigureResult: model({
        finalModelNumber: "RAL9004",
        modelNumberRaw: "139-2512",
      }),
    });

    expect(state.status).toBe("needs_input");
    expect(state.label).toBe(
      "Model verification needs review: resolved model does not include the schedule model"
    );
  });

  it("marks configurator gaps as needing user input", () => {
    const state = modelVerificationState({
      fixture,
      specFindResult: specFind(),
      modelConfigureResult: model({
        status: "resolved_partial",
        finalModelNumber: "GP 139-2512 __LUMENS_UNKNOWN__ __FINISH_UNKNOWN__",
        unresolvedPlaceholders: [
          { segment: "Lumens", reason: "No schedule value mapped." },
        ],
        configuratorMirror: {
          fixtureId: "fx-1",
          assembledModelNumber: "GP 139-2512 __LUMENS_UNKNOWN__ __FINISH_UNKNOWN__",
          hasGaps: true,
          gapCount: 2,
          segments: [
            {
              name: "Finish",
              position: 3,
              required: true,
              allowedValues: ["RAL9004", "RAL9016"],
              selectedValue: null,
              sourceValue: null,
              status: "gap",
              gap: true,
              reason: "Schedule finish value needed.",
            },
          ],
        },
      }),
    });

    expect(state.status).toBe("needs_input");
    expect(state.label).toBe("Model verification needs user input: Finish and Lumens");
  });

  it("marks failed spec/model flows as failed", () => {
    expect(
      modelVerificationState({
        fixture,
        specFindResult: specFind({
          status: "not_found",
          failureReason: "No official spec sheet found.",
        }),
      }).status
    ).toBe("failed");
  });

  it("marks a generic ordering-guide gap without exact model proof as failed", () => {
    const state = modelVerificationState({
      fixture,
      specFindResult: specFind(),
      modelConfigureResult: model({
        status: "needs_review",
        finalModelNumber: "LD56-C1-500",
        unresolvedPlaceholders: [
          { segment: "ordering_guide", reason: "No ordering guide parsed." },
        ],
        unresolvedAttributes: {
          ordering_guide: "__ORDERING_GUIDE_UNKNOWN__",
        },
        configuratorMirror: {
          fixtureId: "fx-1",
          assembledModelNumber: "LD56-C1-500",
          hasGaps: true,
          gapCount: 1,
          segments: [
            {
              name: "ordering_guide",
              position: 0,
              required: true,
              allowedValues: [],
              selectedValue: null,
              sourceValue: null,
              status: "gap",
              gap: true,
              reason: "No ordering guide parsed.",
            },
          ],
        },
      }),
    });

    expect(state.status).toBe("failed");
    expect(state.label).toBe(
      "Model verification failed: no exact model number or structured OEM ordering guide was verified"
    );
  });

  it("marks an exact model on an official source as verified without a parsed guide", () => {
    const l2Fixture = {
      ...fixture,
      tag: "L2",
      modelNumberRaw: "12007306D30",
      modelNumberCleanGuess: "12007306D30",
    };
    const state = modelVerificationState({
      fixture: l2Fixture,
      specFindResult: specFind({
        fetchedSource: {
          url: "https://example.com/spec.pdf",
          domain: "example.com",
          title: "Spec",
          mimeType: "application/pdf",
          text: "",
          pdfText: "PRODUCT SPECIFICATION 12007306D30",
          fetchedAt: "2026-05-31T00:00:00.000Z",
          fetchStatus: "ok",
          sourceType: "manufacturer_pdf",
        },
      }),
      modelConfigureResult: model({
        status: "needs_review",
        finalModelNumber: "12007306D30",
        modelNumberRaw: "12007306D30",
        unresolvedPlaceholders: [
          { segment: "ordering_guide", reason: "No ordering guide parsed." },
        ],
        unresolvedAttributes: {
          ordering_guide: "__ORDERING_GUIDE_UNKNOWN__",
        },
        configuratorMirror: {
          fixtureId: "fx-1",
          assembledModelNumber: "12007306D30",
          hasGaps: true,
          gapCount: 1,
          segments: [
            {
              name: "ordering_guide",
              position: 0,
              required: true,
              allowedValues: [],
              selectedValue: null,
              sourceValue: null,
              status: "gap",
              gap: true,
              reason: "No ordering guide parsed.",
            },
          ],
        },
      }),
    });

    expect(state.status).toBe("verified");
    expect(state.label).toBe("Model number fully verified");
  });

  it("keeps explicit schedule placeholders as actionable user input", () => {
    const state = modelVerificationState({
      fixture,
      specFindResult: specFind(),
      modelConfigureResult: model({
        status: "needs_review",
        finalModelNumber: "LD56-C1-500 /LW27 /MB /Finish TBC /SC",
        modelNumberRaw: "LD56-C1-500 /LW27 /MB /Finish TBC /SC",
        unresolvedPlaceholders: [
          { segment: "ordering_guide", reason: "No ordering guide parsed." },
        ],
        unresolvedAttributes: {
          ordering_guide: "__ORDERING_GUIDE_UNKNOWN__",
        },
        configuratorMirror: {
          fixtureId: "fx-1",
          assembledModelNumber: "LD56-C1-500 /LW27 /MB /Finish TBC /SC",
          hasGaps: true,
          gapCount: 1,
          segments: [
            {
              name: "ordering_guide",
              position: 0,
              required: true,
              allowedValues: [],
              selectedValue: null,
              sourceValue: null,
              status: "gap",
              gap: true,
              reason: "No ordering guide parsed.",
            },
          ],
        },
      }),
    });

    expect(state.status).toBe("needs_input");
    expect(state.label).toBe("Model verification needs user input: Finish");
  });

  it("labels raw XXX order-code placeholders as user input", () => {
    const state = modelVerificationState({
      fixture,
      specFindResult: specFind(),
      modelConfigureResult: model({
        status: "needs_review",
        finalModelNumber: "VENUS SV HE05 W825 XXX DC IP67",
        modelNumberRaw: "VENUS SV HE05 W825 XXX DC IP67",
        unresolvedPlaceholders: [
          { segment: "ordering_guide", reason: "No ordering guide parsed." },
        ],
        unresolvedAttributes: {
          ordering_guide: "__ORDERING_GUIDE_UNKNOWN__",
        },
        configuratorMirror: {
          fixtureId: "fx-1",
          assembledModelNumber: "VENUS SV HE05 W825 XXX DC IP67",
          hasGaps: true,
          gapCount: 1,
          segments: [
            {
              name: "ordering_guide",
              position: 0,
              required: true,
              allowedValues: [],
              selectedValue: null,
              sourceValue: null,
              status: "gap",
              gap: true,
              reason: "No ordering guide parsed.",
            },
          ],
        },
      }),
    });

    expect(state.status).toBe("needs_input");
    expect(state.label).toBe(
      "Model verification needs user input: Length/configuration token (XXX)"
    );
  });
});
