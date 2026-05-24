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
});
