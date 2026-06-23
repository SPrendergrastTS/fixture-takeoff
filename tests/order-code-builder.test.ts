import { describe, expect, it } from "vitest";

import {
  buildConfiguratorMirror,
  buildOrderCodeFromSelections,
  ensureConfiguratorMirror,
  initialOrderCodeSelections,
  isOrderCodePlaceholder,
  oemEvidencePreview,
  oemEvidencePreviews,
  orderCodeBuilderSegments,
  specSheetPreviewUrl,
  syncResolvedFixtureWithConfiguratorMirror,
} from "@/lib/services/spec-searcher/order-code-builder";
import { productFamilyFromProductPageUrl } from "@/lib/services/spec-searcher/product-family";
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

  it("seeds selections from saved configurator mirror edits", () => {
    const result = baseResult({
      specSheetSegments: [
        {
          segment: "Finish",
          token: "Black",
          status: "unresolved",
          reason: "PDF extract did not match a spec option.",
        },
      ],
      configuratorMirror: {
        fixtureId: "fx-1",
        assembledModelNumber: "GP 139-2512 1343.5 lm RAL9004",
        segments: [
          {
            name: "Light Distribution",
            position: 0,
            required: true,
            allowedValues: ["GP"],
            selectedValue: "GP",
            sourceValue: null,
            status: "inferred_from_valid_option",
            gap: false,
            reason: null,
          },
          {
            name: "Finish",
            position: 1,
            required: true,
            allowedValues: ["RAL9004", "RAL9016"],
            selectedValue: "RAL9004",
            sourceValue: "Black",
            status: "confirmed",
            gap: false,
            reason: null,
          },
        ],
        hasGaps: false,
        gapCount: 0,
      },
    });

    expect(initialOrderCodeSelections(result)).toMatchObject({
      "Light Distribution": "GP",
      Finish: "RAL9004",
    });
  });

  it("can explicitly clear a saved configurator mirror edit back to a gap", () => {
    const result = baseResult({
      orderingGuide: {
        segments: [
          {
            name: "Finish",
            position: 0,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish / color options",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Finish",
          token: "Black",
          status: "unresolved",
          reason: "PDF extract did not match a spec option.",
        },
      ],
      configuratorMirror: {
        fixtureId: "fx-1",
        assembledModelNumber: "RAL9004",
        segments: [
          {
            name: "Finish",
            position: 0,
            required: true,
            allowedValues: ["RAL9004", "RAL9016"],
            selectedValue: "RAL9004",
            sourceValue: "Black",
            status: "confirmed",
            gap: false,
            reason: null,
          },
        ],
        hasGaps: false,
        gapCount: 0,
      },
    });

    const mirror = buildConfiguratorMirror(result, {}, { clearSegments: ["Finish"] });

    expect(mirror.segments[0]).toMatchObject({
      name: "Finish",
      selectedValue: null,
      gap: true,
      status: "gap",
    });
    expect(mirror.gapCount).toBe(1);
    expect(mirror.assembledModelNumber).toBe(formatUnresolvedPlaceholder("Finish"));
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

  it("keeps non-spec extracted values out of selected order-code segments", () => {
    const result = baseResult({
      orderingGuide: {
        segments: [
          {
            name: "Finish",
            position: 0,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "Spec sheet finish column",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Finish",
          token: "Black",
          status: "inferred_from_valid_option",
        },
      ],
    });

    const segments = orderCodeBuilderSegments(result, { Finish: "Black" });
    expect(segments[0]?.options).toEqual(["RAL9004", "RAL9016"]);
    expect(segments[0]?.selected).toBeUndefined();
    expect(segments[0]?.status).toBe("unresolved");
    expect(buildOrderCodeFromSelections(segments, { Finish: "Black" })).toBe(
      formatUnresolvedPlaceholder("Finish")
    );
  });

  it("builds WE-EF buyable configurator fields from compatible configuration rows", () => {
    const result = baseResult({
      manufacturerDomain: "we-ef.com",
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512", "139-2116"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Color Temperature",
            position: 1,
            allowedValues: ["2700K", "3000K"],
            required: true,
            evidence: "WE-EF configurations table",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Dimming",
          token: "DALI",
          status: "confirmed",
          reason: "Matched schedule control value to spec-sheet electrical description.",
        },
      ],
    });
    const sourceText = `Configurations
Light distribution\tPart ID\tLight source\tRated lumens\tRated input\tCRI
[GP] symmetric Gobo-Projector
139-2512\tLED-1/37W/2700K\t1300.8 lm\t37 W\t80
139-2116\tLED-1/37W/3000K\t1339.3 lm\t37 W\t80
WE-EF LIGHTING`;

    const segments = orderCodeBuilderSegments(
      result,
      { "Catalog Number": "139-2512" },
      { sourceText }
    );
    expect(segments.map((segment) => segment.name)).toEqual([
      "Light Distribution",
      "Catalog Number",
      "Lumens",
    ]);
    expect(segments.find((segment) => segment.name === "Light Distribution")?.selected).toBe(
      "GP"
    );
    expect(segments.find((segment) => segment.name === "Lumens")?.options).toEqual([
      "1300.8 lm",
    ]);
    expect(segments.find((segment) => segment.name === "Color Temperature")).toBeUndefined();
    expect(segments.find((segment) => segment.name === "Dimming")).toBeUndefined();
  });

  it("auto-selects a required segment when only one compatible spec option remains", () => {
    const result = baseResult({
      manufacturerDomain: "we-ef.com",
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512", "139-2116"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Color Temperature",
            position: 1,
            allowedValues: ["2700K", "3000K"],
            required: true,
            evidence: "WE-EF options / configurations table",
          },
          {
            name: "Driver",
            position: 2,
            allowedValues: ["EC"],
            required: false,
            evidence: "WE-EF electrical description",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Color Temperature",
          token: "__COLOR_TEMPERATURE_UNKNOWN__",
          status: "unresolved",
          reason: "No schedule value mapped to this OEM order-code segment",
        },
      ],
    });
    const sourceText = `Configurations
Light distribution\tPart ID\tLight source\tRated lumens\tRated input\tCRI
[GP] symmetric Gobo-Projector
139-2512\tLED-1/37W/2700K\t1300.8 lm\t37 W\t80
139-2116\tLED-1/37W/3000K\t1339.3 lm\t37 W\t80
WE-EF LIGHTING`;

    const segments = orderCodeBuilderSegments(
      result,
      { "Catalog Number": "139-2512" },
      { sourceText }
    );

    const lumens = segments.find((segment) => segment.name === "Lumens");
    expect(lumens?.selected).toBe("1300.8 lm");
    expect(lumens?.status).toBe("inferred_from_valid_option");
    expect(segments.find((segment) => segment.name === "Color Temperature")).toBeUndefined();
    expect(segments.find((segment) => segment.name === "Driver")).toBeUndefined();
    expect(buildOrderCodeFromSelections(segments, { "Catalog Number": "139-2512" })).toBe(
      "GP 139-2512 1300.8 lm"
    );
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
              allowedValues: ["2X4", "1X4"],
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
    expect(decodeURIComponent(decodeURIComponent(preview?.fullDocumentUrl ?? ""))).toContain(
      "locale=en-US"
    );
  });

  it("builds separate evidence previews when fields come from separate spec sheet areas", () => {
    const result = baseResult({
      manufacturerDomain: "we-ef.com",
      orderingGuidePageNumbers: [5, 4, 3],
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish / color options",
          },
          {
            name: "Color Temperature",
            position: 2,
            allowedValues: ["2700K", "3000K"],
            required: true,
            evidence: "WE-EF options / configurations table",
          },
          {
            name: "Light Distribution",
            position: 3,
            allowedValues: ["[GP] symmetric Gobo-Projector"],
            required: false,
            evidence: "WE-EF options table",
          },
          {
            name: "Dimming",
            position: 4,
            allowedValues: ["DALI"],
            required: false,
            evidence: "WE-EF electrical description",
          },
        ],
      },
    });
    const sourceText = `--- Page 3 ---
Specifications
Material description
Colors
RAL9004 RAL9016
Electrical description
Driver / Ballast DALI
--- Page 4 ---
Options
Light distribution Color temperature Nominal Watt
[GP] symmetric Gobo-Projector 2700K
--- Page 5 ---
Configurations
Light distribution Part ID Light source Rated lumens Rated input CRI
[GP] symmetric Gobo-Projector
139-2512 LED-1/37W/2700K 1300.8 lm 37 W 80`;
    const segments = orderCodeBuilderSegments(
      result,
      { "Catalog Number": "139-2512", Dimming: "DALI" },
      { sourceText }
    );

    const previews = oemEvidencePreviews(result, { sourceText, segments });

    expect(previews.map((preview) => preview.sourceLabel)).toEqual([
      "Configurations table",
      "Finish / colors",
    ]);
    expect(previews[0]?.backedSegments).toEqual([
      "Light Distribution",
      "Catalog Number",
      "Lumens",
    ]);
    expect(previews[1]?.previewSrc).toContain("page=3");
    expect(previews[0]?.previewSrc).toContain("page=5");
    expect(previews[0]?.previewSrc).toContain("crop=guide");
    const finishTerms = new URL(
      previews[1]!.previewSrc,
      "http://takeoff.local"
    ).searchParams.getAll("term");
    expect(finishTerms).toEqual([]);
    expect(segments.find((segment) => segment.name === "Dimming")).toBeUndefined();
    expect(segments.find((segment) => segment.name === "Color Temperature")).toBeUndefined();
    expect(
      buildOrderCodeFromSelections(segments, {
        "Catalog Number": "139-2512",
        Dimming: "DALI",
      })
    ).toBe(`GP 139-2512 1300.8 lm ${formatUnresolvedPlaceholder("Finish")}`);
  });

  it("omits configuration highlight terms from evidence preview URLs", () => {
    const result = baseResult({
      manufacturerDomain: "we-ef.com",
      orderingGuidePageNumbers: [5],
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2509", "139-2512", "139-2116"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Color Temperature",
            position: 1,
            allowedValues: ["2700K", "3000K"],
            required: true,
            evidence: "WE-EF configurations table",
          },
        ],
      },
    });
    const sourceText = `--- Page 5 ---
Configurations
Light distribution Part ID Light source Rated lumens Rated input CRI
[GP] symmetric Gobo-Projector
139-2509 LED-1/24W/2700K 958.9 lm 24 W 80
139-2512 LED-1/37W/2700K 1300.8 lm 37 W 80
139-2512 LED-1/37W/2700K 1343.5 lm 37 W 80
139-2116 LED-1/37W/3000K 1339.3 lm 37 W 80`;

    const segments = orderCodeBuilderSegments(
      result,
      { "Catalog Number": "139-2512" },
      { sourceText }
    );
    const previews = oemEvidencePreviews(result, { sourceText, segments });
    const terms = new URL(previews[0]!.previewSrc, "http://takeoff.local").searchParams.getAll(
      "term"
    );

    expect(previews[0]?.previewSrc).toContain("page=5");
    expect(previews[0]?.previewSrc).toContain("crop=guide");
    expect(terms).toEqual([]);
  });

  it("uses the selected model token to choose generic ordering guide evidence page", () => {
    const result = baseResult({
      manufacturer: "Zero Lighting via Inform",
      manufacturerDomain: "zerolighting.com",
      modelNumberRaw: "12007306D30",
      finalModelNumber: "12007306D30",
      productFamily: "City Globe",
      orderingGuidePageNumbers: [1],
      orderingGuide: {
        segments: [
          {
            name: "Ordering Guide",
            position: 0,
            allowedValues: [],
            required: true,
            evidence: "ordering_guide",
          },
        ],
      },
    });
    const sourceText = `--- Page 1 ---
CITY GLOBE
Finish
Painted aluminium and metal. Black RAL 9005.
--- Page 4 ---
CITY GLOBE
PRODUCT SPECIFICATION
EFFEKT/POWER KELVIN CRI INRE SKARM/INTERNAL SHADE ART.
23W/1900LM 3000K >80 Cognac/Cognac Dali 12007306D30
23W/1900LM 3000K >80 Red/Red Dali 12008306D30`;
    const segments = orderCodeBuilderSegments(result, {}, { sourceText });

    const previews = oemEvidencePreviews(result, { sourceText, segments });

    expect(previews[0]?.sourceLabel).toBe("Ordering guide");
    expect(previews[0]?.previewSrc).toContain("page=4");
  });

  it("uses exact extracted model as the order code when no guide was parsed", () => {
    const result = baseResult({
      manufacturer: "Zero Lighting via Inform",
      manufacturerDomain: "zerolighting.com",
      modelNumberRaw: "12007306D30",
      finalModelNumber: "12007306D30",
      unresolvedPlaceholders: [
        {
          segment: "ordering_guide",
          reason: "No ordering guide parsed from official source",
        },
      ],
      evidence: [
        {
          field: "modelNumberRaw",
          value: "12007306D30",
          sourceUrl: "https://example.com/spec.pdf",
          sourceType: "manufacturer_pdf",
          evidenceText: "12007306D30",
          confidence: 0.85,
        },
      ],
    });
    const sourceText = `--- Page 4 ---
PRODUCT SPECIFICATION
EFFEKT/POWER KELVIN CRI INRE SKARM/INTERNAL SHADE ART.
23W/1900LM 3000K >80 Cognac/Cognac Dali 12007306D30`;

    const segments = orderCodeBuilderSegments(result, {}, { sourceText });

    expect(segments).toEqual([
      expect.objectContaining({
        name: "Model Number",
        selected: "12007306D30",
        status: "confirmed",
        required: true,
      }),
    ]);
    expect(buildOrderCodeFromSelections(segments, {})).toBe("12007306D30");
    const exactPreviews = oemEvidencePreviews(result, { sourceText, segments });
    expect(exactPreviews[0]?.previewSrc).toContain("page=4");
    const fullDocumentUrl = new URL(
      exactPreviews[0]!.fullDocumentUrl!,
      "http://takeoff.local"
    );
    expect(fullDocumentUrl.searchParams.get("page")).toBe("4");
    expect(fullDocumentUrl.searchParams.getAll("term")).toEqual([]);
  });

  it("uses page one for exact model evidence when the same model appears later", () => {
    const result = baseResult({
      manufacturer: "Linea Light",
      manufacturerDomain: "linealight.com",
      modelNumberRaw: "77416M12",
      finalModelNumber: "77416M12",
      unresolvedPlaceholders: [
        {
          segment: "ordering_guide",
          reason: "No ordering guide parsed from official source",
        },
      ],
      evidence: [
        {
          field: "modelNumberRaw",
          value: "77416M12",
          sourceUrl: "https://example.com/spec.pdf",
          sourceType: "manufacturer_pdf",
          evidenceText: "77416M12",
          confidence: 0.85,
        },
      ],
    });
    const sourceText = `--- Page 1 ---
Cubit Pro
77416M12
Technical data
--- Page 2 ---
Base 77416M12`;
    const segments = orderCodeBuilderSegments(result, {}, { sourceText });
    const preview = oemEvidencePreviews(result, { sourceText, segments })[0]!;
    const fullDocumentUrl = new URL(preview.fullDocumentUrl!, "http://takeoff.local");

    expect(preview.previewSrc).toContain("page=1");
    expect(fullDocumentUrl.searchParams.get("page")).toBe("1");
    expect(fullDocumentUrl.searchParams.getAll("term")).toEqual([]);
  });

  it("keeps lumens unresolved when a selected Part ID has multiple spec rows", () => {
    const result = baseResult({
      manufacturerDomain: "we-ef.com",
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish / color options",
          },
        ],
      },
    });
    const sourceText = `Configurations
Light distribution Part ID Light source Rated lumens Rated input CRI
[GP] symmetric Gobo-Projector
139-2512 LED-1/37W/2700K 1300.8 lm 37 W 80
139-2512 LED-1/37W/2700K 1343.5 lm 37 W 80
WE-EF LIGHTING`;

    const segments = orderCodeBuilderSegments(
      result,
      { "Catalog Number": "139-2512" },
      { sourceText }
    );

    const lumens = segments.find((segment) => segment.name === "Lumens");
    expect(lumens?.selected).toBeUndefined();
    expect(lumens?.options).toEqual(["1300.8 lm", "1343.5 lm"]);
    expect(buildOrderCodeFromSelections(segments, { "Catalog Number": "139-2512" })).toBe(
      `GP 139-2512 ${formatUnresolvedPlaceholder("Lumens")} ${formatUnresolvedPlaceholder("Finish")}`
    );
  });

  it("builds persisted WE-EF mirrors from source-text configuration rows", () => {
    const result = baseResult({
      manufacturerDomain: "we-ef.com",
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish / color options",
          },
          {
            name: "Dimming",
            position: 2,
            allowedValues: ["DALI"],
            required: false,
            evidence: "WE-EF electrical description",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Catalog Number",
          token: "139-2512",
          status: "confirmed",
          reason: "Matched schedule catalog number.",
        },
      ],
    });
    const sourceText = `Configurations
Light distribution Part ID Light source Rated lumens Rated input CRI
[GP] symmetric Gobo-Projector
139-2512 LED-1/37W/2700K 1300.8 lm 37 W 80
139-2512 LED-1/37W/2700K 1343.5 lm 37 W 80
WE-EF LIGHTING`;

    const mirror = buildConfiguratorMirror(
      result,
      { "Catalog Number": "139-2512" },
      { sourceText }
    );

    expect(mirror.segments.map((segment) => segment.name)).toEqual([
      "Light Distribution",
      "Catalog Number",
      "Lumens",
      "Finish",
    ]);
    expect(mirror.segments.find((segment) => segment.name === "Light Distribution")).toMatchObject({
      selectedValue: "GP",
      gap: false,
    });
    expect(mirror.segments.find((segment) => segment.name === "Lumens")).toMatchObject({
      allowedValues: ["1300.8 lm", "1343.5 lm"],
      selectedValue: null,
      gap: true,
    });
    expect(mirror.segments.find((segment) => segment.name === "Dimming")).toBeUndefined();
    expect(mirror.assembledModelNumber).toBe(
      `GP 139-2512 ${formatUnresolvedPlaceholder("Lumens")} ${formatUnresolvedPlaceholder("Finish")}`
    );
    expect(mirror.gapCount).toBe(2);
  });

  it("backfills a persisted result with a configurator mirror", () => {
    const result = baseResult({
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish / color options",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Catalog Number",
          token: "139-2512",
          status: "confirmed",
          reason: "Matched schedule catalog number.",
        },
      ],
    });

    const mirrored = ensureConfiguratorMirror(result);

    expect(mirrored).not.toBe(result);
    expect(mirrored.configuratorMirror?.assembledModelNumber).toBe(
      `139-2512 ${formatUnresolvedPlaceholder("Finish")}`
    );
    expect(mirrored.configuratorMirror?.gapCount).toBe(1);
  });

  it("syncs exact model evidence into a verified fallback result", () => {
    const result = baseResult({
      status: "resolved_partial",
      modelNumberRaw: "3329-3-85",
      finalModelNumber: "3329 85",
      unresolvedPlaceholders: [
        {
          segment: "ordering_guide",
          reason: "No ordering guide parsed from official source",
        },
      ],
      evidence: [
        {
          field: "modelNumberRaw",
          value: "3329-3-85",
          sourceUrl: "https://example.com/spec.pdf",
          sourceType: "manufacturer_pdf",
          evidenceText: "3329-3-85",
          confidence: 0.85,
        },
      ],
      confidenceScore: 0.72,
      confidenceLabel: "medium",
    });

    const synced = syncResolvedFixtureWithConfiguratorMirror(result);

    expect(synced.status).toBe("resolved");
    expect(synced.finalModelNumber).toBe("3329-3-85");
    expect(synced.unresolvedPlaceholders).toEqual([]);
    expect(synced.configuratorMirror).toMatchObject({
      assembledModelNumber: "3329-3-85",
      gapCount: 0,
      hasGaps: false,
    });
  });

  it("backfills product family from official product-page URL when exact model is resolved", () => {
    const result = baseResult({
      status: "resolved_partial",
      manufacturer: "Zero Lighting",
      manufacturerDomain: "zerolighting.com",
      modelNumberRaw: "12007306D30",
      finalModelNumber: "12007306D30",
      productFamily: undefined,
      productPageUrl: "https://www.zerolighting.com/city-globe-utomva",
      unresolvedPlaceholders: [
        {
          segment: "ordering_guide",
          reason: "No ordering guide parsed from official source",
        },
      ],
      evidence: [
        {
          field: "modelNumberRaw",
          value: "12007306D30",
          sourceUrl: "https://example.com/city-globe.pdf",
          sourceType: "manufacturer_pdf",
          evidenceText: "12007306D30",
          confidence: 0.85,
        },
      ],
    });

    const synced = syncResolvedFixtureWithConfiguratorMirror(result);

    expect(synced.status).toBe("resolved");
    expect(synced.productFamily).toBe("City Globe");
    expect(synced.configuratorMirror?.productFamily).toBe("City Globe");
    expect(synced.finalModelNumber).toBe("12007306D30");
  });

  it("derives product families from common OEM product URL shapes", () => {
    expect(
      productFamilyFromProductPageUrl(
        "https://www.linealight.com/en/group_cubit/cubit-pro?utm_source=openai",
        "77416M12"
      )
    ).toBe("Cubit Pro");
    expect(
      productFamilyFromProductPageUrl(
        "https://www.linealight.com/en/group_horus/horus-concentric/ca120dd1wdi",
        "CA120DD1WDI"
      )
    ).toBe("Horus Concentric");
    expect(
      productFamilyFromProductPageUrl(
        "https://www.lumenpulse.com/products/5155/lumenfacade-max-continuous-run",
        "LFM-CR"
      )
    ).toBe("Lumenfacade Max Continuous Run");
  });

  it("syncs deterministic PDF-extracted values into the configurator mirror", () => {
    const result = baseResult({
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
      modelNumberRaw: "139-2512",
      finalModelNumber: `GP 139-2512 ${formatUnresolvedPlaceholder(
        "Lumens"
      )} ${formatUnresolvedPlaceholder("Finish")}`,
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512", "139-2512_us"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish options",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Catalog Number",
          token: "139-2512",
          status: "confirmed",
          reason: "Matched schedule catalog number.",
        },
      ],
      unresolvedPlaceholders: [
        {
          segment: "Lumens",
          reason: "Schedule lumen value needed.",
          allowedValues: ["1343.5 lm", "2000 lm"],
        },
        {
          segment: "Finish",
          reason: "Schedule finish value needed.",
          allowedValues: ["RAL9004", "RAL9016"],
        },
      ],
    });
    const sourceText = `Configurations
Light distribution Part ID Light source Rated lumens Rated input CRI
[GP] symmetric Gobo-Projector
139-2512 LED-1/37W/2700K 1343.5 lm 37 W 80
139-2512_us LED-1/37W/2700K 2000 lm 37 W 80
WE-EF LIGHTING
Finishes
RAL9004 Signal black
RAL9016 Traffic white`;

    const synced = syncResolvedFixtureWithConfiguratorMirror(result, {
      extractedValues: {
        Lumens: { value: "1343 lm" },
        Finish: { value: "Black" },
      },
      sourceText,
    });

    expect(synced.status).toBe("resolved");
    expect(synced.finalModelNumber).toBe("GP 139-2512 1343.5 lm RAL9004");
    expect(synced.unresolvedPlaceholders).toEqual([]);
    expect(synced.configuratorMirror).toMatchObject({
      assembledModelNumber: "GP 139-2512 1343.5 lm RAL9004",
      gapCount: 0,
      hasGaps: false,
    });
    expect(
      synced.configuratorMirror?.segments.find((segment) => segment.name === "Finish")
    ).toMatchObject({
      selectedValue: "RAL9004",
      status: "inferred_from_valid_option",
      gap: false,
    });
  });

  it("does not persist non-spec extracted selections into a configurator mirror", () => {
    const result = baseResult({
      orderingGuide: {
        segments: [
          {
            name: "Catalog Number",
            position: 0,
            allowedValues: ["139-2512"],
            required: true,
            evidence: "WE-EF configurations table",
          },
          {
            name: "Finish",
            position: 1,
            allowedValues: ["RAL9004", "RAL9016"],
            required: true,
            evidence: "WE-EF finish / color options",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Catalog Number",
          token: "139-2512",
          status: "confirmed",
          reason: "Matched schedule catalog number.",
        },
        {
          segment: "Finish",
          token: "Black",
          status: "inferred_from_valid_option",
          reason: "PDF extract said Black.",
        },
      ],
    });

    const mirrored = ensureConfiguratorMirror(result);
    const finish = mirrored.configuratorMirror?.segments.find(
      (segment) => segment.name === "Finish"
    );

    expect(finish).toMatchObject({
      selectedValue: null,
      status: "gap",
      gap: true,
    });
    expect(mirrored.configuratorMirror?.assembledModelNumber).toBe(
      `139-2512 ${formatUnresolvedPlaceholder("Finish")}`
    );
    expect(mirrored.configuratorMirror?.gapCount).toBe(1);
  });

  it("infers ordered Light Projects suffix tokens from the schedule model before asking for finish", () => {
    const result = baseResult({
      status: "resolved_partial",
      manufacturer: "Light Projects",
      manufacturerDomain: "lightprojects.co.uk",
      modelNumberRaw: "4531 0 00 1 0 - 927 70",
      finalModelNumber: `${formatUnresolvedPlaceholder("Cable Type")} ${formatUnresolvedPlaceholder(
        "Colour"
      )} ${formatUnresolvedPlaceholder("Beam")} ${formatUnresolvedPlaceholder("Finish")}`,
      orderingGuide: {
        segments: [
          {
            name: "Cable Type",
            position: 0,
            allowedValues: ["0", "1"],
            required: true,
            evidence: "Light Projects cable table",
          },
          {
            name: "Colour",
            position: 1,
            allowedValues: ["927", "930"],
            required: true,
            evidence: "Light Projects colour table",
          },
          {
            name: "Beam",
            position: 2,
            allowedValues: ["20", "35", "70"],
            required: true,
            evidence: "Light Projects beam table",
          },
          {
            name: "Finish",
            position: 3,
            allowedValues: ["1", "2", "3", "2A", "5"],
            required: true,
            evidence: "Light Projects finish table",
          },
        ],
      },
      specSheetSegments: [
        {
          segment: "Finish",
          token: "4531",
          status: "confirmed",
          reason: "Stale product-family token from a previous run.",
        },
      ],
      resolvedAttributes: {
        Finish: "4531",
      },
      unresolvedPlaceholders: [
        { segment: "Cable Type", reason: "No schedule value mapped.", allowedValues: ["0", "1"] },
        { segment: "Colour", reason: "No schedule value mapped.", allowedValues: ["927", "930"] },
        { segment: "Beam", reason: "No schedule value mapped.", allowedValues: ["20", "35", "70"] },
        { segment: "Finish", reason: "No schedule value mapped.", allowedValues: ["1", "2", "3"] },
      ],
    });

    const synced = syncResolvedFixtureWithConfiguratorMirror(result);

    expect(synced.finalModelNumber).toBe(
      `4531 0 00 1 0 - 927 70 ${formatUnresolvedPlaceholder("Finish")}`
    );
    expect(synced.unresolvedPlaceholders.map((placeholder) => placeholder.segment)).toEqual([
      "Finish",
    ]);
    expect(synced.resolvedAttributes).toMatchObject({
      "Cable Type": "0",
      Colour: "927",
      Beam: "70",
    });
    expect(synced.resolvedAttributes.Finish).toBeUndefined();
    expect(synced.configuratorMirror?.segments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Cable Type", selectedValue: "0", gap: false }),
        expect.objectContaining({ name: "Colour", selectedValue: "927", gap: false }),
        expect.objectContaining({ name: "Beam", selectedValue: "70", gap: false }),
        expect.objectContaining({ name: "Finish", selectedValue: null, gap: true }),
      ])
    );
  });

  it("appends a user-selected trailing Light Projects finish to the extracted model code", () => {
    const result = baseResult({
      manufacturer: "Light Projects",
      manufacturerDomain: "lightprojects.co.uk",
      modelNumberRaw: "4531 0 00 1 0 - 927 70",
      orderingGuide: {
        segments: [
          {
            name: "Cable Type",
            position: 0,
            allowedValues: ["0", "1"],
            required: true,
            evidence: "Light Projects cable table",
          },
          {
            name: "Colour",
            position: 1,
            allowedValues: ["927", "930"],
            required: true,
            evidence: "Light Projects colour table",
          },
          {
            name: "Beam",
            position: 2,
            allowedValues: ["20", "35", "70"],
            required: true,
            evidence: "Light Projects beam table",
          },
          {
            name: "Finish",
            position: 3,
            allowedValues: ["1", "2", "3", "2A", "5"],
            required: true,
            evidence: "Light Projects finish table",
          },
        ],
      },
    });

    const mirror = buildConfiguratorMirror(result, { Finish: "2" });

    expect(mirror.assembledModelNumber).toBe("4531 0 00 1 0 - 927 70 2");
    expect(mirror.gapCount).toBe(0);
  });

  it("keeps an existing configurator mirror unchanged", () => {
    const result = baseResult({
      configuratorMirror: {
        fixtureId: "fx-1",
        assembledModelNumber: "CUSTOM",
        segments: [],
        hasGaps: false,
        gapCount: 0,
      },
    });

    expect(ensureConfiguratorMirror(result)).toBe(result);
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
