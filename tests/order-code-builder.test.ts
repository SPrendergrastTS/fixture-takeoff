import { describe, expect, it } from "vitest";

import {
  buildOrderCodeFromSelections,
  initialOrderCodeSelections,
  isOrderCodePlaceholder,
  oemEvidencePreview,
  orderCodeBuilderSegments,
  specSheetPreviewUrl,
} from "@/lib/services/spec-searcher/order-code-builder";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";
import { formatUnresolvedPlaceholder } from "@/lib/services/spec-searcher/types";

function baseResult(overrides: Partial<ResolvedFixture> = {}): ResolvedFixture {
  return {
    fixtureId: "fx-1",
    manufacturerNormalized: "WE-EF",
    modelNumberRaw: "FLC220 __SIZE_UNKNOWN__ __CRI_UNKNOWN__",
    finalModelNumber: "FLC220 __SIZE_UNKNOWN__ __CRI_UNKNOWN__",
    confidence: 0.5,
    specSheetUrl: "https://example.com/spec.pdf",
    productPageUrl: "https://example.com/product",
    specSheetSegments: [],
    unresolvedPlaceholders: [],
    resolvedAttributes: {},
    nextActions: [],
    technicalAttributes: [],
    extractedFacts: [],
    sources: [],
    ...overrides,
  };
}

describe("order code builder", () => {
  it("detects placeholder tokens", () => {
    expect(isOrderCodePlaceholder("__SIZE_UNKNOWN__")).toBe(true);
    expect(isOrderCodePlaceholder("2X4")).toBe(false);
  });

  it("seeds selections from confirmed segments and resolved attributes", () => {
    const result = baseResult({
      specSheetSegments: [
        {
          segment: "Family",
          token: "FLC220",
          status: "confirmed",
        },
        {
          segment: "Size",
          token: "__SIZE_UNKNOWN__",
          status: "gap",
        },
      ],
      resolvedAttributes: {
        Finish: "BK",
      },
    });

    expect(initialOrderCodeSelections(result)).toEqual({
      Family: "FLC220",
      Finish: "BK",
    });
  });

  it("builds segments from ordering guide with merged options", () => {
    const result = baseResult({
      orderingGuide: {
        segments: [
          {
            name: "Size",
            position: 0,
            allowedValues: ["2X4", "1X4"],
            required: true,
            evidence: "Size column",
          },
          {
            name: "CRI",
            position: 1,
            allowedValues: ["80", "90"],
            required: true,
            evidence: "CRI column",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Size",
          token: "2X4",
          status: "confirmed",
        },
      ],
      unresolvedPlaceholders: [
        {
          segment: "CRI",
          reason: "Not on schedule",
          allowedValues: ["80", "90"],
        },
      ],
    });

    const segments = orderCodeBuilderSegments(result, { Size: "2X4" });
    expect(segments.map((segment) => segment.name)).toEqual(["Size", "CRI"]);
    expect(segments[0]?.options).toContain("2X4");
    expect(segments[1]?.options).toEqual(["80", "90"]);
  });

  it("assembles order code with placeholders for missing required segments", () => {
    const segments = orderCodeBuilderSegments(
      baseResult({
        orderingGuide: {
          segments: [
            {
              name: "Family",
              position: 0,
              allowedValues: ["FLC220"],
              required: true,
              evidence: "",
            },
            {
              name: "Size",
              position: 1,
              allowedValues: ["2X4"],
              required: true,
              evidence: "",
            },
          ],
        },
      }),
      { Family: "FLC220" }
    );

    const assembled = buildOrderCodeFromSelections(segments, { Family: "FLC220" });
    expect(assembled).toBe(`FLC220 ${formatUnresolvedPlaceholder("Size")}`);
  });

  it("builds spec sheet preview url with guide crop", () => {
    const url = specSheetPreviewUrl({
      specSheetUrl: "https://example.com/spec.pdf",
      pageNumber: 3,
      cropGuide: true,
      size: "large",
    });
    expect(url).toContain("/api/fixture-intake/spec-sheet-preview?");
    expect(url).toContain("url=https%3A%2F%2Fexample.com%2Fspec.pdf");
    expect(url).toContain("page=3");
    expect(url).toContain("crop=guide");
    expect(url).toContain("size=large");
  });

  it("uses auto page for spec preview when ordering guide pages are unknown", () => {
    const preview = oemEvidencePreview({
      fixtureId: "fx-weef",
      status: "needs_review",
      manufacturer: "WE-EF",
      modelNumberRaw: "139-2512",
      unresolvedPlaceholders: [],
      specSheetSegments: [],
      resolvedAttributes: {},
      unresolvedAttributes: {},
      confidenceScore: 0.45,
      confidenceLabel: "low",
      evidence: [],
      rejectedSources: [],
      searchAttempts: [],
      nextActions: [],
      specSheetUrl:
        "https://api.we-ef.com/v3/public/luminaires/flc220-led/pdf/flc220-led.pdf?locale=en-US",
    });

    expect(preview?.previewSrc).toContain("page=auto");
    expect(preview?.caption).toContain("configurations page");
    expect(preview?.fullDocumentUrl).toContain("locale=en-US");
  });

  it("falls back to product page preview when no spec sheet url exists", () => {
    const preview = oemEvidencePreview({
      fixtureId: "fx-1",
      status: "needs_review",
      manufacturer: "Light Projects",
      modelNumberRaw: "4531 00 927 70",
      unresolvedPlaceholders: [],
      specSheetSegments: [],
      resolvedAttributes: {},
      unresolvedAttributes: {},
      confidenceScore: 0.34,
      confidenceLabel: "low",
      evidence: [],
      rejectedSources: [],
      searchAttempts: [],
      nextActions: [],
      productPageUrl: "https://www.lightprojects.com/products/example",
    });

    expect(preview?.kind).toBe("product_page");
    expect(preview?.previewSrc).toContain("/api/fixture-intake/product-page-preview?");
    expect(preview?.caption).toContain("no spec sheet found");
  });
});
