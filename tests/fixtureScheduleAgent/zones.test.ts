import { describe, expect, it } from "vitest";

import {
  detectFixtureZones,
  extractZoneText,
  inferRowZoneForTagOnPage,
  type PdfPageItems,
  type PdfTextItem,
} from "@/lib/services/fixtureScheduleAgent/zones";

/** Items are in VIEWPORT coords: x rightward, y downward (top-left origin). */
function buildItem(str: string, x: number, y: number): PdfTextItem {
  return { str, x, y, width: str.length * 6, height: 10 };
}

describe("detectFixtureZones — vertical table (tag-per-row)", () => {
  it("produces one full-width horizontal-strip zone per TYPE tag", () => {
    // Tags stacked vertically (same x, different y).
    const items: PdfTextItem[] = [
      buildItem("TYPE", 40, 40),
      buildItem("MODEL", 200, 40),
      buildItem("L1", 40, 100),
      buildItem("4' downlight", 200, 100),
      buildItem("L2", 40, 140),
      buildItem("2x4 troffer", 200, 140),
      buildItem("L3", 40, 180),
      buildItem("Linear", 200, 180),
    ];
    const page: PdfPageItems = {
      pageNumber: 1,
      widthUserUnits: 612,
      heightUserUnits: 792,
      items,
    };
    const coverage = detectFixtureZones({
      pages: [page],
      layoutFamily: "vertical_table",
    });

    expect([...coverage.zones.keys()].sort()).toEqual(["L1", "L2", "L3"]);
    for (const tag of ["L1", "L2", "L3"]) {
      const rects = coverage.zones.get(tag)!;
      expect(rects).toHaveLength(1);
      expect(rects[0]!.x).toBe(0);
      expect(rects[0]!.width).toBeGreaterThanOrEqual(612);
    }

    const l1 = coverage.zones.get("L1")![0]!;
    const l2 = coverage.zones.get("L2")![0]!;
    expect(l1.y).toBeGreaterThan(0);
    expect(l1.height).toBeLessThan(80);
    expect(l1.y + l1.height).toBeLessThanOrEqual(l2.y + 5);
  });

  it("zone text isolates only items inside the row strip", () => {
    const items: PdfTextItem[] = [
      buildItem("L1", 40, 100),
      buildItem("4' downlight", 200, 100),
      buildItem("L2", 40, 140),
      buildItem("2x4 troffer", 200, 140),
    ];
    const page: PdfPageItems = {
      pageNumber: 1,
      widthUserUnits: 612,
      heightUserUnits: 792,
      items,
    };
    const coverage = detectFixtureZones({
      pages: [page],
      layoutFamily: "vertical_table",
    });

    const l1 = coverage.zones.get("L1")![0]!;
    const { rawText } = extractZoneText(l1, items);
    expect(rawText).toContain("L1");
    expect(rawText).toContain("downlight");
    expect(rawText).not.toContain("troffer");
  });
});

describe("detectFixtureZones — card grid (tag-per-column)", () => {
  it("produces full-height vertical-column zones when tags cluster on the same y", () => {
    // Tags side-by-side horizontally (same y, different x) — true card layout.
    const items: PdfTextItem[] = [
      buildItem("L1", 100, 200),
      buildItem("L2", 300, 200),
      buildItem("L3", 500, 200),
      // Data above each tag (smaller y = higher on page in viewport coords)
      buildItem("Range A", 80, 60),
      buildItem("Range B", 280, 60),
      buildItem("Range C", 480, 60),
      // Data below each tag
      buildItem("Spec A", 80, 300),
      buildItem("Spec B", 280, 300),
      buildItem("Spec C", 480, 300),
    ];
    const page: PdfPageItems = {
      pageNumber: 1,
      widthUserUnits: 612,
      heightUserUnits: 792,
      items,
    };
    const coverage = detectFixtureZones({
      pages: [page],
      layoutFamily: "bpr_card",
    });

    expect([...coverage.zones.keys()].sort()).toEqual(["L1", "L2", "L3"]);

    const l1Rect = coverage.zones.get("L1")![0]!;
    const { rawText: l1Text } = extractZoneText(l1Rect, items);
    expect(l1Text).toContain("Range A");
    expect(l1Text).toContain("Spec A");
    expect(l1Text).not.toContain("Range C");
  });
});

describe("detectFixtureZones — missing-tag rescue", () => {
  it("reports tags that table TSV expected but visual detection couldn't find", () => {
    const items: PdfTextItem[] = [buildItem("L1", 40, 100)];
    const coverage = detectFixtureZones({
      pages: [
        {
          pageNumber: 1,
          widthUserUnits: 612,
          heightUserUnits: 792,
          items,
        },
      ],
      layoutFamily: "vertical_table",
      tableTsvByPage: new Map([
        [
          1,
          "TYPE\tMODEL\nL1\tA\nL2\tB",
        ],
      ]),
    });
    expect(coverage.missingTags).toContain("L2");
    expect(coverage.fallbackPageRects.get(1)?.width).toBe(612);
  });
});

describe("inferRowZoneForTagOnPage", () => {
  it("infers a tight row band for a tag missing from the zone map", () => {
    const items: PdfTextItem[] = [
      buildItem("L2A", 40, 400),
      buildItem("OPM4", 200, 400),
      buildItem("L2B", 40, 440),
      buildItem("OPM4", 200, 440),
    ];
    const page: PdfPageItems = {
      pageNumber: 106,
      widthUserUnits: 1200,
      heightUserUnits: 900,
      items,
    };
    const rect = inferRowZoneForTagOnPage(page, "L2A");
    expect(rect).not.toBeNull();
    expect(rect!.y).toBeGreaterThan(350);
    expect(rect!.height).toBeLessThan(60);
  });
});

describe("detectFixtureZones — single fixture per page", () => {
  it("gives the whole page to the only tag on it", () => {
    const items: PdfTextItem[] = [buildItem("L1", 40, 100)];
    const coverage = detectFixtureZones({
      pages: [
        {
          pageNumber: 1,
          widthUserUnits: 612,
          heightUserUnits: 792,
          items,
        },
      ],
      layoutFamily: "vertical_table",
    });
    const rect = coverage.zones.get("L1")![0]!;
    expect(rect.x).toBe(0);
    expect(rect.y).toBe(0);
    expect(rect.width).toBe(612);
    expect(rect.height).toBe(792);
  });
});
