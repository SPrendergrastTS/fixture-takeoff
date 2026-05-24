import { describe, it, expect } from "vitest";

import {
  buildPageTextSample,
  detectSchedulePageNumbers,
  getLightingSchedulePageCandidates,
  pageTextItemsToTsv,
  scorePageForLightingFixtureSchedule,
} from "@/lib/services/fixtureSchedulePdf.service";

describe("pageTextItemsToTsv", () => {
  it("groups items on the same y into tab-separated columns", () => {
    const tsv = pageTextItemsToTsv([
      { str: "TYPE", transform: [1, 0, 0, 1, 10, 100] },
      { str: "MODEL", transform: [1, 0, 0, 1, 80, 100] },
      { str: "L2A", transform: [1, 0, 0, 1, 10, 80] },
      { str: "LED DOWNLIGHT", transform: [1, 0, 0, 1, 80, 80] },
    ]);
    expect(tsv).toContain("TYPE");
    expect(tsv).toContain("MODEL");
    expect(tsv).toContain("L2A");
    expect(tsv).toContain("LED DOWNLIGHT");
    const rows = tsv.split("\n");
    expect(rows.some((r) => r.includes("TYPE") && r.includes("MODEL"))).toBe(true);
    expect(rows.some((r) => r.includes("L2A"))).toBe(true);
  });
});

describe("buildPageTextSample", () => {
  it("preserves tail content when page text exceeds max length", () => {
    const head = "A".repeat(10_000);
    const tail = "PEERLESS LIGHTING L1A DOWNLIGHT MANUFACTURER";
    const sample = buildPageTextSample(`${head} ${tail}`, 500);
    expect(sample).toContain("PEERLESS");
    expect(sample).toContain("L1A");
    expect(sample.length).toBeLessThanOrEqual(500);
  });
});

describe("scorePageForLightingFixtureSchedule", () => {
  it("scores UCCS-style lighting fixture and control schedule title", () => {
    const text =
      "LIGHTING FIXTURE & CONTROL SCHEDULE Time Based Lighting Control Schedule Manufacturer Model Load Lamp Driver Voltage Mounting L1A 4' SQUARE DOWNLIGHT LED";
    expect(scorePageForLightingFixtureSchedule(text)).toBeGreaterThanOrEqual(4);
  });

  it("prefers pages with manufacturer + downlight over sheet index only", () => {
    const index =
      "SHEET LIST E7.1 LIGHTING FIXTURE SCHEDULE E6.0 COVER GENERAL PROJECT INFORMATION";
    const table =
      "LIGHTING FIXTURE & CONTROL SCHEDULE E7.1 Peerless Gotham DOWNLIGHT L2A Manufacturer Model Load Lamp";
    expect(scorePageForLightingFixtureSchedule(table)).toBeGreaterThan(
      scorePageForLightingFixtureSchedule(index)
    );
  });
});

describe("getLightingSchedulePageCandidates", () => {
  it("returns only top-scoring pages for LLM classification", () => {
    const pages = Array.from({ length: 50 }, (_, i) => ({
      pageNumber: i + 1,
      textSample: i === 41 ? "LIGHTING FIXTURE Peerless L1A downlight 120V" : "floor plan",
      scheduleScore: i === 41 ? 15 : 0,
    }));
    const candidates = getLightingSchedulePageCandidates(pages, 20);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.pageNumber).toBe(42);
  });
});

describe("detectSchedulePageNumbers with fileName hint", () => {
  it("focuses on the page matching E7.1 in the filename", () => {
    const pages = [
      { pageNumber: 2, textSample: "SHEET LIST E7.1 LIGHTING FIXTURE", scheduleScore: 20 },
      {
        pageNumber: 106,
        textSample: "LIGHTING FIXTURE & CONTROL E7.1 Peerless DOWNLIGHT L2A Manufacturer",
        scheduleScore: 40,
      },
    ];
    const picked = detectSchedulePageNumbers(pages, 12, { fileName: "E7.1.pdf" });
    expect(picked[0]).toBe(106);
  });
});

describe("detectSchedulePageNumbers", () => {
  it("includes pages with lighting fixture table signals at the bottom", () => {
    const filler = "x".repeat(12_000);
    const tail =
      "LIGHTING FIXTURE & CONTROL SCHEDULE Manufacturer Model Load Lamp Driver Voltage Mounting Peerless Lighting L1A DOWNLIGHT LED 120V";
    const textSample = buildPageTextSample(`${filler} ${tail}`);
    const pages = detectSchedulePageNumbers([
      {
        pageNumber: 42,
        textSample,
        scheduleScore: scorePageForLightingFixtureSchedule(`${filler} ${tail}`),
      },
    ]);
    expect(pages).toContain(42);
  });
});
