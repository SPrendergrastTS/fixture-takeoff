import { describe, expect, it } from "vitest";

import { enrichCandidateFromScheduleDescription } from "@/lib/services/fixture-intake/description-enricher";
import { validateFixtureCandidates } from "@/lib/services/fixture-intake/fixture-validator";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import type { FixtureCandidate } from "@/lib/services/fixture-intake/types";

describe("description enricher", () => {
  it("parses Peerless manufacturer and model from schedule description", () => {
    const base: FixtureCandidate = {
      id: "l2a-1",
      tag: "L2A",
      description:
        "PEERLESS LIGHTING OPM4 LLP 22FT MSL8 80CRI 40K LED DIRECT/INDIRECT SUSP PENDANT FIXTURE",
      locations: [],
      drawingRefs: [],
      technicalAttributes: {},
      contacts: [],
      images: [],
      evidence: [],
      conflicts: [],
      missingRequiredFields: [],
      confidence: 0.4,
      status: "low_confidence_extraction",
      searchHints: [],
    };

    const enriched = enrichCandidateFromScheduleDescription(base);
    expect(enriched.manufacturerRaw).toBe("Peerless Lighting");
    expect(enriched.modelNumberRaw).toBe("OPM4 LLP");

    const validated = validateFixtureCandidates([enriched]).fixtures[0]!;
    expect(validated.status).toBe("ready_for_search");
    expect(
      isFixtureSearchable({
        fixtureId: validated.id,
        tag: validated.tag ?? null,
        manufacturerRaw: validated.manufacturerRaw ?? null,
        modelNumberRaw: validated.modelNumberRaw ?? null,
        description: validated.description ?? null,
        status: "ready_for_search",
      })
    ).toBe(true);
  });

  it("parses Prudential Lighting and hyphenated model from vertical schedule text", () => {
    const base: FixtureCandidate = {
      id: "l4a-1",
      tag: "L4A",
      description:
        "PRUDENTIAL LIGHTING P43-PSTD FLSH LED4 SO R(PER PLANS) TMW AWL D1R WTW SC X3B UNV DM01 10 VA LED DIMMING 1% 0-10V 277 V RECESSED REFER TO LIGHTING PLANS FOR REQUIRED LENGTH L4A LAKEWOOD, CO, 80215",
      locations: [],
      drawingRefs: [],
      technicalAttributes: {},
      contacts: [],
      images: [],
      evidence: [],
      conflicts: [],
      missingRequiredFields: [],
      confidence: 0.4,
      status: "low_confidence_extraction",
      searchHints: [],
    };

    const enriched = enrichCandidateFromScheduleDescription(base);
    expect(enriched.manufacturerRaw).toBe("Prudential Lighting");
    expect(enriched.modelNumberRaw).toBe("P43-PSTD");
    expect(enriched.technicalAttributes.mounting).toBe("Recessed");
    expect(enriched.technicalAttributes.voltage).toBe("277V");
    expect(enriched.technicalAttributes.dimming).toBe("0-10V");
    expect(enriched.description).not.toMatch(/LAKEWOOD, CO/i);

    const validated = validateFixtureCandidates([enriched]).fixtures[0]!;
    expect(validated.status).toBe("ready_for_search");
  });

  it("parses Gotham model tokens from description", () => {
    const enriched = enrichCandidateFromScheduleDescription({
      id: "l3a-1",
      tag: "L3A",
      description: "GOTHAM LIGHTING EV04SQ 2X2 LED RECESSED",
      locations: [],
      drawingRefs: [],
      technicalAttributes: {},
      contacts: [],
      images: [],
      evidence: [],
      conflicts: [],
      missingRequiredFields: [],
      confidence: 0.4,
      status: "low_confidence_extraction",
      searchHints: [],
    });

    expect(enriched.manufacturerRaw).toBe("Gotham Lighting");
    expect(enriched.modelNumberRaw).toBe("EV04SQ");
  });

  it("parses Fluxwerx spaced order code and mount height from vertical schedule text", () => {
    const enriched = enrichCandidateFromScheduleDescription({
      id: "l18a-1",
      tag: "L18A",
      description:
        'FLUXWERX LIGHTING APS R A C 40 B 22 G E1 M 03 187 VA 8 VA LED DIMMING 1% 0-10V 277 V PENDANT MOUNT @ 10\'-0" AFF TO BOTTOM OF FIXTURE',
      locations: [],
      drawingRefs: [],
      technicalAttributes: {},
      contacts: [],
      images: [],
      evidence: [],
      conflicts: [],
      missingRequiredFields: [],
      confidence: 0.4,
      status: "low_confidence_extraction",
      searchHints: [],
    });

    expect(enriched.manufacturerRaw).toBe("Fluxwerx Lighting");
    expect(enriched.modelNumberRaw).toBe("APS R A C 40 B 22 G E1 M 03");
    expect(enriched.technicalAttributes.mounting).toBe("Suspended");
    expect(enriched.technicalAttributes.voltage).toBe("277V");
    expect(enriched.technicalAttributes.dimming).toBe("0-10V");
    expect(enriched.technicalAttributes.length).toBe("10'-0\"");

    const validated = validateFixtureCandidates([enriched]).fixtures[0]!;
    expect(validated.status).toBe("ready_for_search");
  });
});
