import { describe, it, expect } from "vitest";

import { parseMergedCardRangeSegments } from "@/lib/services/fixtureScheduleTableParse.service";
import {
  FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING,
  filterFixtureScheduleIssueWarnings,
  filterLightingFixtureLines,
  buildExtractionThinkingSteps,
  formatExtractionStepLabel,
  isExtractionThinkingComplete,
  isFixtureScheduleDraftPreview,
  mergePreviewLinesPreservingEdits,
  normalizeFixtureScheduleLines,
  parseMfrEnrichInitStep,
  pickManufacturerLabel,
  relocateLocationFromDescription,
  sanitizeFixtureIdentifier,
  splitScheduleProductNameAndModel,
  coalesceScheduleModelFields,
  summarizeFilterWarnings,
} from "@/schemas/fixtureSchedule";

describe("parseMergedCardRangeSegments", () => {
  it("splits BPR merged Range + Luminaire code row into per-card segments", () => {
    const text =
      "Range: FLC220 LED (GP) Luminaire code: 139-2512 Acessories pattern gobos Range: City Globe Wall Luminaire code: 12007306D30 Range: Cubit Pro Luminaire code: 77416M12";
    const segments = parseMergedCardRangeSegments(text);
    expect(segments).toEqual([
      { productName: "FLC220 LED (GP)", model: "139-2512" },
      { productName: "City Globe Wall", model: "12007306D30" },
      { productName: "Cubit Pro", model: "77416M12" },
    ]);
  });

  it("keeps Range segments when luminaire code is N/A (column slot still counts)", () => {
    const text =
      "Range: Lumenfacade Max Continuous Run Luminaire code: LFM-CR Range: Wally Cestita Luminaire code: N/A Range: FLC210 LED Luminaire code: 139-2391 Range: Venus White Side View IP67 Luminaire code: VENUS SV HE05 W825 XXX DC IP67";
    expect(parseMergedCardRangeSegments(text)).toEqual([
      { productName: "Lumenfacade Max Continuous Run", model: "LFM-CR" },
      { productName: "Wally Cestita", model: "N/A" },
      { productName: "FLC210 LED", model: "139-2391" },
      { productName: "Venus White Side View IP67", model: "VENUS SV HE05 W825 XXX DC IP67" },
    ]);
  });
});

describe("filterLightingFixtureLines", () => {
  it("removes glazing, section headers, and weak rows from a bad extraction", () => {
    const { lines, warnings } = filterLightingFixtureLines([
      {
        tag: "GL-1",
        quantity: 1,
        description: "Insulated Glazing Unit",
        manufacturer: "Vitro",
        catalogNumber: "Solarban",
      },
      {
        tag: "L-1",
        quantity: 4,
        description: "LIGHT FIXTURES",
      },
      { tag: "TLT", quantity: 5, description: "TLT FIXTURES" },
      {
        tag: "A1",
        quantity: 12,
        description: "LED downlight",
        wattage: "15W",
        voltage: "120V",
        manufacturer: "Liteline",
      },
    ]);

    expect(lines).toHaveLength(1);
    expect(lines[0]!.tag).toBe("A1");
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("keeps fixture rows with manufacturer even without wattage fields", () => {
    const { lines } = filterLightingFixtureLines([
      {
        tag: "L1A",
        quantity: 1,
        description: "4' SQUARE DOWNLIGHT, LED",
        manufacturer: "Peerless Lighting",
        model: "LC6",
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.tag).toBe("L1A");
  });
});

describe("sanitizeFixtureIdentifier", () => {
  it("strips Range: prefix from manufacturer web / schedule model strings", () => {
    expect(sanitizeFixtureIdentifier("range: LEDSTAR Mini spotlight")).toBe(
      "LEDSTAR Mini spotlight"
    );
  });

  it("strips trailing slashes and semicolons from schedule model strings", () => {
    expect(sanitizeFixtureIdentifier("OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1/")).toBe(
      "OPM4 LLP 16FT MSL8 80CRI 40K I910LMF 810LMF DARK ZT 277 DCT F1"
    );
    expect(sanitizeFixtureIdentifier("/LC6")).toBe("LC6");
    expect(sanitizeFixtureIdentifier("  ")).toBeNull();
    expect(sanitizeFixtureIdentifier("ORDERED TO FIELD DIMENSIONS")).toBeNull();
    expect(sanitizeFixtureIdentifier("SEE NOTE ON SHEET E7")).toBeNull();
  });
});

describe("splitScheduleProductNameAndModel", () => {
  it("splits WE-EF card schedule product range from luminaire code", () => {
    expect(
      splitScheduleProductNameAndModel(
        "Range: FLC220 LED (GP) Luminaire code: 139-2512"
      )
    ).toEqual({
      productName: "FLC220 LED (GP)",
      model: "139-2512",
    });
  });

  it("maps range-only product names without order codes to description", () => {
    expect(splitScheduleProductNameAndModel("range: LEDSTAR Mini spotlight")).toEqual({
      productName: "LEDSTAR Mini spotlight",
      model: null,
    });
  });

  it("keeps long configured catalog strings when no split label is present", () => {
    expect(splitScheduleProductNameAndModel("OPM4 LLP 16FT MSL8 80CRI 40K")).toEqual({
      productName: null,
      model: "OPM4 LLP 16FT MSL8 80CRI 40K",
    });
  });
});

describe("coalesceScheduleModelFields", () => {
  it("relocates product name to description and keeps luminaire code in model", () => {
    const line = coalesceScheduleModelFields({
      tag: "L1",
      quantity: 1,
      model: "FLC220 LED (GP) Luminaire code: 139-2512",
      description: null,
    });
    expect(line.model).toBe("139-2512");
    expect(line.productName).toBe("FLC220 LED (GP)");
    expect(line.catalogNumber).toBeNull();
  });
});

describe("normalizeFixtureScheduleLines", () => {
  it("coalesces catalog # into model and clears catalogNumber", () => {
    const { lines } = normalizeFixtureScheduleLines([
      {
        tag: "L2B",
        quantity: 1,
        manufacturer: "Peerless",
        catalogNumber: "OPM4 LLP 16FT/",
        model: null,
      },
    ]);
    expect(lines[0]!.model).toBe("OPM4 LLP 16FT");
    expect(lines[0]!.catalogNumber).toBeNull();
  });
});

describe("summarizeFilterWarnings", () => {
  it("collapses many weak-row warnings", () => {
    const many = Array.from({ length: 50 }, (_, i) => `Removed weak row "X${i}" (no lighting fields).`);
    const out = summarizeFilterWarnings(many);
    expect(out.some((w) => w.includes("Filtered out 50"))).toBe(true);
    expect(out.length).toBeLessThan(10);
  });
});

describe("filterFixtureScheduleIssueWarnings", () => {
  it("drops informational success notes", () => {
    const out = filterFixtureScheduleIssueWarnings([
      "Column mapping: tag ← “TYPE”",
      "AI takeoff from 1 sheet(s): 106. Verify tags and electrical fields before saving.",
      "AI takeoff requires OPENAI_API_KEY. Configure the key and retry extraction.",
    ]);
    expect(out).toEqual([
      "AI takeoff requires OPENAI_API_KEY. Configure the key and retry extraction.",
    ]);
  });

  it("dedupes identical warnings", () => {
    const msg = "OEM confirmed rate 41% on 44 eligible row(s) < 85%.";
    const out = filterFixtureScheduleIssueWarnings([msg, msg, msg]);
    expect(out).toEqual([msg]);
  });

  it("drops informational enrichment success notes", () => {
    const out = filterFixtureScheduleIssueWarnings([
      "Cross-fixture rescue upgraded 1 fixture(s) for GOTHAM LIGHTING.",
      "Resolved official websites for 8 of 8 manufacturer brand(s).",
      "Filled 81 empty spec field(s) from manufacturer pages (schedule values were not overwritten).",
      "OEM confirmed rate 41% on 44 eligible row(s) < 85%.",
    ]);
    expect(out).toEqual(["OEM confirmed rate 41% on 44 eligible row(s) < 85%."]);
  });
});

describe("buildExtractionThinkingSteps (7-phase agent)", () => {
  it("marks completed trace phases done and current read sub-step active", () => {
    const steps = buildExtractionThinkingSteps(
      "read:interpret_zone:L4A:3:19",
      "running",
      ["discover", "survey"]
    );
    const discover = steps.find((s) => s.id === "discover");
    expect(discover?.state).toBe("done");
    const survey = steps.find((s) => s.id === "survey");
    expect(survey?.state).toBe("done");
    const read = steps.find((s) => s.id === "read");
    expect(read?.state).toBe("active");
    const interpret = read?.children?.find((c) => c.id === "read:interpret_zone");
    expect(interpret?.state).toBe("active");
    expect(interpret?.detail).toContain("L4A");
  });

  it("omits redundant detail lines on evaluate sub-steps", () => {
    const steps = buildExtractionThinkingSteps("evaluate:finalize", "running", [
      "discover",
      "survey",
      "read",
      "synthesize",
      "enrich",
      "reconcile",
    ]);
    const evaluate = steps.find((s) => s.id === "evaluate");
    expect(evaluate?.detail).toBeUndefined();
    const finalize = evaluate?.children?.find((c) => c.id === "evaluate:finalize");
    expect(finalize?.state).toBe("active");
    expect(finalize?.detail).toBeUndefined();
  });
});

describe("fixture schedule draft preview", () => {
  it("detects draft preview warning", () => {
    expect(
      isFixtureScheduleDraftPreview([FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING, "Other note"])
    ).toBe(true);
    expect(filterFixtureScheduleIssueWarnings([FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING])).toEqual(
      []
    );
  });
});

describe("isExtractionThinkingComplete", () => {
  it("is false while evaluate micro-steps are still running", () => {
    const running = buildExtractionThinkingSteps("evaluate:finalize", "running", [
      "discover",
      "survey",
      "read",
      "synthesize",
      "enrich",
      "reconcile",
      "evaluate",
    ]);
    expect(isExtractionThinkingComplete(running, "running")).toBe(false);
    expect(running.find((s) => s.id === "evaluate")?.state).toBe("active");
  });

  it("is true when status succeeded even if step tree lags", () => {
    const running = buildExtractionThinkingSteps("evaluate:finalize", "running", [
      "discover",
      "survey",
      "read",
      "synthesize",
      "enrich",
      "reconcile",
    ]);
    expect(isExtractionThinkingComplete(running, "succeeded")).toBe(true);
  });

  it("is true only when every pipeline phase is marked done", () => {
    const done = buildExtractionThinkingSteps("done:ready", "running", [
      "discover",
      "survey",
      "read",
      "synthesize",
      "enrich",
      "reconcile",
      "evaluate",
    ]);
    expect(isExtractionThinkingComplete(done, "running")).toBe(true);

    const inProgress = buildExtractionThinkingSteps("read:interpret_zone:L1:1:10", "running", [
      "discover",
      "survey",
    ]);
    expect(isExtractionThinkingComplete(inProgress, "running")).toBe(false);
  });
});

describe("formatExtractionStepLabel (7-phase agent)", () => {
  it("maps micro pipeline steps to readable labels", () => {
    expect(formatExtractionStepLabel("discover:toc_scan")).toBe(
      "Scanning sheet index / table of contents"
    );
    expect(formatExtractionStepLabel("read:interpret_zone:L4A:3:19")).toBe(
      "Reading fixture zone for L4A (3 of 19)"
    );
    expect(formatExtractionStepLabel("synthesize:declare_schema")).toBe(
      "Declaring document extraction schema"
    );
    expect(formatExtractionStepLabel("mfr:web_search:L2A:3:45")).toBe(
      "Web search on manufacturer site for L2A (3 of 45)"
    );
    expect(formatExtractionStepLabel("mfr:init:L1A,L2A:2")).toBe(
      "Looking up 2 fixture(s) on manufacturer websites"
    );
    expect(formatExtractionStepLabel("evaluate:score")).toBe(
      "Scoring extraction quality"
    );
  });
});

describe("parseMfrEnrichInitStep", () => {
  it("parses init step with tag list and total", () => {
    expect(parseMfrEnrichInitStep("mfr:init:L1A,L2B,L3A:45")).toEqual({
      tags: ["L1A", "L2B", "L3A"],
      total: 45,
    });
  });
});

describe("relocateLocationFromDescription", () => {
  it("moves colonnade pathway out of scheduleDescription", () => {
    const out = relocateLocationFromDescription({
      tag: "L1A",
      quantity: 1,
      scheduleDescription: "Colonnade pathway",
    });
    expect(out.roomOrArea).toBe("Colonnade pathway");
    expect(out.scheduleDescription).toBeNull();
  });

  it("does not move when roomOrArea already set", () => {
    const out = relocateLocationFromDescription({
      tag: "L1A",
      quantity: 1,
      scheduleDescription: "Colonnade pathway",
      roomOrArea: "North wing",
    });
    expect(out.scheduleDescription).toBe("Colonnade pathway");
    expect(out.roomOrArea).toBe("North wing");
  });
});

describe("normalizeFixtureScheduleLines", () => {
  it("merges duplicate tags and sums quantity", () => {
    const { lines, warnings } = normalizeFixtureScheduleLines([
      { tag: "A1", quantity: 2, description: "Downlight" },
      { tag: "a1", quantity: 3, manufacturer: "Acme" },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.tag).toBe("A1");
    expect(lines[0]!.quantity).toBe(5);
    expect(lines[0]!.manufacturer).toBe("Acme");
    expect(warnings.some((w) => w.includes("Merged duplicate"))).toBe(true);
  });

  it("preserves schedule row order (does not alphabetize)", () => {
    const { lines } = normalizeFixtureScheduleLines([
      { tag: "B2", quantity: 1 },
      { tag: "A1", quantity: 1 },
    ]);
    expect(lines.map((l) => l.tag)).toEqual(["B2", "A1"]);
  });

  it("sorts multi-page schedules by sheet order, not column index across pages", () => {
    const { lines } = normalizeFixtureScheduleLines([
      { tag: "L5", quantity: 1, scheduleRowIndex: 0, sourcePageNumbers: [2] },
      { tag: "L2", quantity: 1, scheduleRowIndex: 1, sourcePageNumbers: [1] },
      { tag: "L1", quantity: 1, scheduleRowIndex: 0, sourcePageNumbers: [1] },
      { tag: "L6", quantity: 1, scheduleRowIndex: 1, sourcePageNumbers: [2] },
    ]);
    expect(lines.map((l) => l.tag)).toEqual(["L1", "L2", "L5", "L6"]);
  });

  it("keeps first-seen manufacturer casing when merging duplicate tags", () => {
    const { lines } = normalizeFixtureScheduleLines([
      { tag: "A1", quantity: 1, manufacturer: "WE-EF" },
      { tag: "a1", quantity: 1, manufacturer: "we-ef" },
    ]);
    expect(lines[0]!.manufacturer).toBe("WE-EF");
  });
});

describe("manufacturer label casing", () => {
  it("prefers existing label when both sides have values", () => {
    expect(pickManufacturerLabel("WE-EF", "We-Ef")).toBe("WE-EF");
  });

  it("preserves table edits when preview poll returns different casing", () => {
    const merged = mergePreviewLinesPreservingEdits(
      [{ tag: "L1", quantity: 1, manufacturer: "WE-EF" }],
      [{ tag: "L1", quantity: 1, manufacturer: "We-Ef Lighting" }]
    );
    expect(merged[0]!.manufacturer).toBe("WE-EF");
  });
});
