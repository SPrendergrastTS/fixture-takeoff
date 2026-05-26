import { describe, expect, it } from "vitest";

import { detectOrderingGuideViewportRect } from "@/lib/services/fixtureManufacturerOrderingGuideCrop.service";
import type { PdfTextItem } from "@/lib/services/fixtureScheduleAgent/zones";

describe("ordering guide crop", () => {
  it("crops to the guide block, not the full page", () => {
    const pageWidth = 612;
    const pageHeight = 792;
    const items: PdfTextItem[] = [
      { str: "Catalog Number Configuration Guide", x: 40, y: 72, width: 220, height: 12 },
      { str: "P43", x: 48, y: 96, width: 24, height: 10 },
      { str: "PSTD", x: 96, y: 96, width: 28, height: 10 },
      { str: "FLSH", x: 144, y: 96, width: 30, height: 10 },
      { str: "LED4", x: 192, y: 96, width: 28, height: 10 },
      { str: "SO", x: 240, y: 120, width: 18, height: 10 },
      { str: "AWL", x: 288, y: 120, width: 24, height: 10 },
      { str: "Photometric Data", x: 40, y: 420, width: 120, height: 12 },
      { str: "Page 1", x: 520, y: 760, width: 40, height: 10 },
    ];

    const rect = detectOrderingGuideViewportRect(items, pageWidth, pageHeight);
    expect(rect).not.toBeNull();
    expect(rect!.y).toBeLessThan(100);
    expect(rect!.y + rect!.height).toBeLessThan(300);
    expect(rect!.width * rect!.height).toBeLessThan(pageWidth * pageHeight * 0.35);
  });

  it("anchors on EXAMPLE SPECIFICATION instead of factory fitted options", () => {
    const pageWidth = 612;
    const pageHeight = 792;
    const items: PdfTextItem[] = [
      { str: "EXAMPLE SPECIFICATION", x: 40, y: 220, width: 160, height: 12 },
      { str: "CABLE TYPE", x: 48, y: 248, width: 72, height: 10 },
      { str: "0", x: 48, y: 264, width: 10, height: 10 },
      { str: "BEAM", x: 160, y: 248, width: 40, height: 10 },
      { str: "30", x: 160, y: 264, width: 16, height: 10 },
      { str: "FACTORY FITTED OPTIONS", x: 40, y: 520, width: 180, height: 12 },
      { str: "Tree Strap", x: 48, y: 540, width: 72, height: 10 },
    ];

    const rect = detectOrderingGuideViewportRect(items, pageWidth, pageHeight);
    expect(rect).not.toBeNull();
    expect(rect!.y).toBeLessThan(260);
    expect(rect!.y + rect!.height).toBeLessThan(420);
  });

  it("crops EXAMPLE SPECIFICATION through segment tables", () => {
    const pageWidth = 612;
    const pageHeight = 792;
    const items: PdfTextItem[] = [
      { str: "Technical Details", x: 40, y: 60, width: 100, height: 10 },
      { str: "EXAMPLE SPECIFICATION", x: 40, y: 220, width: 160, height: 12 },
      { str: "CABLE TYPE", x: 48, y: 260, width: 72, height: 10 },
      { str: "BEAM", x: 220, y: 260, width: 40, height: 10 },
      { str: "FINISH", x: 320, y: 260, width: 40, height: 10 },
      { str: "0", x: 48, y: 276, width: 10, height: 10 },
      { str: "30", x: 220, y: 276, width: 16, height: 10 },
      { str: "2", x: 320, y: 276, width: 10, height: 10 },
      { str: "SPOTLIGHT LED POWER", x: 40, y: 520, width: 140, height: 12 },
    ];

    const rect = detectOrderingGuideViewportRect(items, pageWidth, pageHeight);
    expect(rect).not.toBeNull();
    expect(rect!.y).toBeLessThan(230);
    expect(rect!.y + rect!.height).toBeLessThan(400);
    expect(rect!.y + rect!.height).toBeGreaterThan(280);
  });

  it("anchors on EXAMPLE SPECIFICATION, not PRODUCT CODE higher on the page", () => {
    const pageWidth = 612;
    const pageHeight = 792;
    const items: PdfTextItem[] = [
      { str: "Product code example 45008000 - 0 - 927 - 30 - 2", x: 40, y: 72, width: 260, height: 10 },
      { str: "Technical Details", x: 40, y: 120, width: 100, height: 10 },
      { str: "EXAMPLE SPECIFICATION", x: 40, y: 220, width: 160, height: 12 },
      { str: "CABLE TYPE", x: 48, y: 260, width: 72, height: 10 },
      { str: "BEAM", x: 220, y: 260, width: 40, height: 10 },
      { str: "FINISH", x: 320, y: 260, width: 40, height: 10 },
      { str: "0", x: 48, y: 276, width: 10, height: 10 },
      { str: "30", x: 220, y: 276, width: 16, height: 10 },
      { str: "2", x: 320, y: 276, width: 10, height: 10 },
      { str: "SPOTLIGHT LED POWER", x: 40, y: 520, width: 140, height: 12 },
    ];

    const rect = detectOrderingGuideViewportRect(items, pageWidth, pageHeight);
    expect(rect).not.toBeNull();
    expect(rect!.y).toBeGreaterThan(200);
    expect(rect!.y).toBeLessThan(230);
    expect(rect!.y + rect!.height).toBeLessThan(400);
  });
});
