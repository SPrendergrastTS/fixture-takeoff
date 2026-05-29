import { describe, expect, it } from "vitest";

import { computeTagHighlightFromTextItems } from "@/lib/services/fixture-intake/pdf-page-highlights";

function mockViewport(width = 612, height = 792) {
  return {
    width,
    height,
    convertToViewportPoint: (x: number, y: number) => [x, height - y] as [number, number],
  };
}

describe("pdf page highlights", () => {
  it("returns a full-width row band for a vertical schedule line", () => {
    const items = [
      { str: "L18A", transform: [1, 0, 0, 1, 72, 620], width: 24 },
      { str: "FLUXWERX", transform: [1, 0, 0, 1, 120, 620], width: 48 },
      { str: "LIGHTING", transform: [1, 0, 0, 1, 180, 620], width: 42 },
      { str: "APS", transform: [1, 0, 0, 1, 240, 620], width: 20 },
      { str: "L17A", transform: [1, 0, 0, 1, 72, 600], width: 24 },
      { str: "L19A", transform: [1, 0, 0, 1, 72, 640], width: 24 },
    ];

    const highlight = computeTagHighlightFromTextItems(items, mockViewport(), "L18A");
    expect(highlight).not.toBeNull();
    expect(highlight!.width).toBeGreaterThan(0.2);
    expect(highlight!.height).toBeLessThan(0.08);
  });

  it("highlights one table row in a vertical ref column, not the whole column", () => {
    const items = [
      { str: "L5", transform: [1, 0, 0, 1, 52, 500], width: 18 },
      { str: "WE-EF", transform: [1, 0, 0, 1, 140, 500], width: 36 },
      { str: "L6", transform: [1, 0, 0, 1, 52, 480], width: 18 },
      { str: "Zero", transform: [1, 0, 0, 1, 140, 480], width: 28 },
      { str: "3329-3-85", transform: [1, 0, 0, 1, 240, 480], width: 48 },
      { str: "L7", transform: [1, 0, 0, 1, 52, 460], width: 18 },
      { str: "Linea", transform: [1, 0, 0, 1, 140, 460], width: 30 },
    ];

    const highlight = computeTagHighlightFromTextItems(items, mockViewport(), "L6");
    expect(highlight).not.toBeNull();
    expect(highlight!.width).toBeGreaterThan(0.35);
    expect(highlight!.height).toBeLessThan(0.06);
  });

  it("highlights full row when tag and extracted fields sit on different lines", () => {
    const items = [
      { str: "L13", transform: [1, 0, 0, 1, 52, 520], width: 18 },
      { str: "L14", transform: [1, 0, 0, 1, 52, 400], width: 18 },
      { str: "Fluxwerx", transform: [1, 0, 0, 1, 200, 385], width: 50 },
      { str: "APS RA", transform: [1, 0, 0, 1, 280, 385], width: 40 },
      { str: "Recessed", transform: [1, 0, 0, 1, 350, 400], width: 55 },
      { str: "L15", transform: [1, 0, 0, 1, 52, 280], width: 18 },
    ];

    const highlight = computeTagHighlightFromTextItems(items, mockViewport(), "L14");
    expect(highlight).not.toBeNull();
    expect(highlight!.width).toBeGreaterThan(0.45);
    expect(highlight!.height).toBeGreaterThan(0.08);
  });

  it("keeps full row width when evidence values are provided for a vertical table row", () => {
    const items = [
      { str: "L8", transform: [1, 0, 0, 1, 40, 520], width: 16 },
      { str: "Diagram", transform: [1, 0, 0, 1, 120, 520], width: 48 },
      { str: "WE-EF", transform: [1, 0, 0, 1, 420, 520], width: 36 },
      { str: "139-2512", transform: [1, 0, 0, 1, 500, 520], width: 48 },
      { str: "L9", transform: [1, 0, 0, 1, 40, 500], width: 16 },
      { str: "Diagram", transform: [1, 0, 0, 1, 120, 500], width: 48 },
      { str: "Horus", transform: [1, 0, 0, 1, 420, 500], width: 36 },
      { str: "CA120DD1WDI", transform: [1, 0, 0, 1, 500, 500], width: 72 },
      { str: "L10", transform: [1, 0, 0, 1, 40, 480], width: 20 },
      { str: "Diagram", transform: [1, 0, 0, 1, 120, 480], width: 48 },
    ];

    const withoutEvidence = computeTagHighlightFromTextItems(items, mockViewport(), "L9")!;
    const withEvidence = computeTagHighlightFromTextItems(items, mockViewport(), "L9", [
      "Horus",
      "CA120DD1WDI",
    ])!;

    expect(withoutEvidence.width).toBeGreaterThan(0.45);
    expect(withEvidence.width).toBeCloseTo(withoutEvidence.width, 2);
    expect(withEvidence.x).toBeCloseTo(withoutEvidence.x, 2);
  });

  it("highlights a BPR card column instead of a horizontal row band", () => {
    const items = [
      { str: "Ref.", transform: [1, 0, 0, 1, 40, 700], width: 24 },
      { str: "L1", transform: [1, 0, 0, 1, 120, 700], width: 16 },
      { str: "L2", transform: [1, 0, 0, 1, 260, 700], width: 16 },
      { str: "L3", transform: [1, 0, 0, 1, 400, 700], width: 16 },
      { str: "Range:", transform: [1, 0, 0, 1, 80, 660], width: 36 },
      { str: "Range:", transform: [1, 0, 0, 1, 220, 660], width: 36 },
      { str: "Range:", transform: [1, 0, 0, 1, 360, 660], width: 36 },
    ];

    const highlight = computeTagHighlightFromTextItems(items, mockViewport(), "L2");
    expect(highlight).not.toBeNull();
    expect(highlight!.width).toBeLessThan(0.35);
    expect(highlight!.height).toBeGreaterThan(0.05);
  });
});
