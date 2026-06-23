import { describe, expect, it } from "vitest";

import { buildBidDocumentComparison } from "@/lib/services/fixture-intake/bid-comparison.service";
import type { FixtureSeed, IntakeDocument } from "@/lib/fixture-intake/types";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";

describe("bid comparison", () => {
  it("links bid fixtures to project fixture tags and summarizes decisions", () => {
    const specFixture = fixtureSeed("spec-l1", "L-1", "WE-EF", "139-2512");
    const linkedBidFixture = fixtureSeed("bid-l1", "L1", "WE-EF", "139-2512", {
      bidUnitPrice: "$100.00",
      bidExtendedPrice: "$200.00",
      bidLeadTime: "6 weeks",
    });
    const unmatchedBidFixture = fixtureSeed("bid-x", "ALT-1", "Other", "ALT");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [linkedBidFixture, unmatchedBidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
        fixtureDecisions: {
          "bid-l1": {
            decision: "promoted",
            updatedAt: "2026-05-30T00:00:00.000Z",
          },
        },
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    const linked = comparison.fixtures.find((fixture) => fixture.bidFixtureId === "bid-l1");
    const unmatched = comparison.fixtures.find((fixture) => fixture.bidFixtureId === "bid-x");

    expect(linked?.linkedSpecFixtureId).toBe("spec-l1");
    expect(linked?.linkKind).toBe("normalized_tag");
    expect(linked?.decision).toBe("promoted");
    expect(linked?.oemComparison.status).toBe("pending_bid_oem");
    expect(linked?.decisionReadiness).toMatchObject({
      status: "needs_oem",
      ready: false,
    });
    expect(linked?.commercial).toMatchObject({
      unitPrice: "$100.00",
      extendedPrice: "$200.00",
      leadTime: "6 weeks",
    });
    expect(unmatched?.linkKind).toBe("unmatched");
    expect(unmatched?.decisionReadiness).toMatchObject({
      status: "needs_link",
      ready: false,
    });
    expect(comparison.summary).toMatchObject({
      totalFixtures: 2,
      linkedFixtures: 1,
      pricedFixtures: 1,
      decisionReadyFixtures: 0,
      reviewRequiredFixtures: 2,
      promotedFixtures: 1,
      eliminatedFixtures: 0,
    });
  });

  it("uses manual fixture links when a bid tag does not match", () => {
    const specFixture = fixtureSeed("spec-l2", "L2", "Gotham", "EVO");
    const bidFixture = fixtureSeed("bid-alt", "ALT-2", "Gotham", "EVO");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
        fixtureLinks: {
          "bid-alt": {
            specFixtureId: "spec-l2",
            updatedAt: "2026-05-30T00:00:00.000Z",
          },
        },
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures[0]?.linkedSpecFixtureId).toBe("spec-l2");
    expect(comparison.fixtures[0]?.linkedSpecTag).toBe("L2");
    expect(comparison.fixtures[0]?.linkKind).toBe("manual");
    expect(comparison.summary.linkedFixtures).toBe(1);
    expect(comparison.summary.reviewRequiredFixtures).toBe(1);
  });

  it("falls back to current bid extraction when the stored vendor label is generic table text", () => {
    const specFixture = fixtureSeed("spec-l8", "L8", "LED Linear", "XOOLINE");
    const bidFixture = fixtureSeed("bid-l8", "L8", "Architape", "A005Ma");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Quotation - L18 - Architape.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
        vendorName: "LIMITATIONS",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.vendorName).toBe("Architape");
  });

  it("links an unextracted bid package to the matching BOD tag from its filename", () => {
    const specL1 = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const specL15 = fixtureSeed("spec-l15", "L15", "Color Kinetics", "LFM-CR");
    const filename =
      "SO14775.MB.HM.TISHMAN SPEYER  123-151 Buckingham Palace Ref L15 Colour Kinetics.pdf";

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", filename, "quote"),
        fixtures: [],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
        vendorName:
          "SO14775.MB.HM.TISHMAN SPEYER 123 151 Buckingham Palace Ref L15 Colour Kinetics",
      },
      specFixtures: [specL1, specL15],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.vendorName).toBe("Colour Kinetics");
    expect(comparison.fixtures).toHaveLength(1);
    expect(comparison.fixtures[0]).toMatchObject({
      bidFixtureId: "bid-doc-package-L15",
      linkedSpecFixtureId: "spec-l15",
      linkedSpecTag: "L15",
      linkKind: "exact_tag",
    });
    expect(comparison.fixtures[0]?.bidFixture.tag).toBe("L15");
    expect(comparison.summary).toMatchObject({
      totalFixtures: 1,
      linkedFixtures: 1,
      pricedFixtures: 0,
    });
  });

  it("links bid fixture rows with common tag prefixes to project fixture tags", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const bidFixture = fixtureSeed("bid-l1", "Fixture Type L-1", "WE-EF", "139-2512");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures[0]?.linkedSpecFixtureId).toBe("spec-l1");
    expect(comparison.fixtures[0]?.linkedSpecTag).toBe("L1");
    expect(comparison.fixtures[0]?.linkKind).toBe("normalized_tag");
    expect(comparison.summary.linkedFixtures).toBe(1);
  });

  it("fans parent-tag bid offers out to matching suffixed spec fixtures", () => {
    const specL4A = fixtureSeed(
      "spec-l4a",
      "L4A",
      "Light Projects",
      "4531 0 00 1 0 - 927 70 *Finish TBC"
    );
    const specL4B = fixtureSeed(
      "spec-l4b",
      "L4B",
      "Light Projects",
      "4531 0 00 1 0 - 927 70 *Finish TBC"
    );
    const specL10 = fixtureSeed("spec-l10", "L10", "Other", "LD56");
    const bidFixture = quoteBidFixture({
      fixtureId: "bid-l4-parent",
      tag: "L4",
      description: "L4 453100010-927-70-2 Black RAL 9011 (TBC)",
      quantity: 1,
      unitPrice: "145.97",
      extendedPrice: "5021.37",
      row: 14,
    });
    bidFixture.manufacturerRaw = null;
    bidFixture.manufacturerNormalized = null;

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Light Projects Quote.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
        vendorName: "Light Projects",
      },
      specFixtures: [specL4A, specL4B, specL10],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures).toHaveLength(2);
    expect(comparison.fixtures.map((fixture) => fixture.linkedSpecTag).sort()).toEqual([
      "L4A",
      "L4B",
    ]);
    expect(comparison.fixtures.every((fixture) => fixture.linkKind === "normalized_tag")).toBe(true);
    expect(comparison.summary).toMatchObject({
      totalFixtures: 2,
      linkedFixtures: 2,
      pricedFixtures: 2,
    });
  });

  it("reads bid pricing from extracted evidence labels when normalized attributes are missing", () => {
    const specFixture = fixtureSeed("spec-l2", "L2", "Zero Lighting", "12007306D30");
    const bidFixture = fixtureSeed("bid-l2", "L2", "Zero Lighting", "12007306D30");
    bidFixture.quantity = null;
    bidFixture.sourceEvidence = [
      evidence("Quantity", "9"),
      evidence("Unit Price", "2,548.92"),
      evidence("Discount", "25.00"),
      evidence("Net Price", "1,911.69"),
      evidence("Total", "17,205.21"),
    ];

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures[0]?.commercial).toMatchObject({
      quantity: 9,
      unitPrice: "1,911.69",
      extendedPrice: "17,205.21",
      notes: "Discount 25.00",
    });
    expect(comparison.summary.pricedFixtures).toBe(1);
  });

  it("infers bid pricing from compact quote row text", () => {
    const specFixture = fixtureSeed("spec-l6", "L6", "Zero Lighting", "7829301HF-F");
    const bidFixture = fixtureSeed("bid-l6", "L6", "Zero Lighting", "7829301HF-F");
    bidFixture.quantity = null;
    bidFixture.description = "7829301HF-F 4 3,252.87 25.00 2,439.65 9,758.61";

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures[0]?.commercial).toMatchObject({
      quantity: 4,
      unitPrice: "2,439.65",
      extendedPrice: "9,758.61",
    });
    expect(comparison.summary.pricedFixtures).toBe(1);
  });

  it("rolls same-tag quote components and accessories into one bid offer", () => {
    const specFixture = fixtureSeed("spec-l18", "L18", "LED Linear", "VENUS");
    const mainA = quoteBidFixture({
      fixtureId: "bid-l18-main-a",
      tag: "L18",
      description: "Architape Opaline G2 SB 4525mm",
      quantity: 4,
      unitPrice: "$100.00",
      extendedPrice: "$400.00",
      row: 16,
    });
    const mainB = quoteBidFixture({
      fixtureId: "bid-l18-main-b",
      tag: "L18",
      description: "Architape Opaline G2 SB 4088mm",
      quantity: 1,
      unitPrice: "$120.00",
      extendedPrice: "$120.00",
      row: 17,
    });
    const mountingProfile = quoteBidFixture({
      fixtureId: "bid-l18-profile",
      tag: "L18",
      description: "Architape Opaline Flex G2 Mounting Profile 2000mm",
      quantity: 2,
      unitPrice: "$20.00",
      extendedPrice: "$40.00",
      row: 18,
      model: "OFL.A01x.S.2.P00002-L2000",
    });
    const delivery = quoteBidFixture({
      fixtureId: "bid-l18-delivery",
      tag: "L18",
      description: "Standard overnight",
      quantity: 1,
      unitPrice: "$10.00",
      extendedPrice: "$10.00",
      row: 19,
      model: "STANDARD OVERNIGHT",
    });

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Quotation - L18 - Architape.pdf", "quote"),
        fixtures: [mainA, mainB, mountingProfile, delivery],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures).toHaveLength(1);
    expect(comparison.fixtures[0]?.bidFixtureId).toBe("bid-l18-main-a");
    expect(comparison.fixtures[0]?.commercial).toMatchObject({
      quantity: 5,
      unitPrice: "$ 114.00",
      extendedPrice: "$ 570.00",
    });
    expect(comparison.fixtures[0]?.commercial.notes).toContain("Mounting Profile");
    expect(comparison.summary).toMatchObject({
      totalFixtures: 1,
      linkedFixtures: 1,
      pricedFixtures: 1,
    });
  });

  it("consolidates same-tag quote continuation lines without dropping detail fields", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "BEGA", "84969K3");
    const pricedLine = quoteBidFixture({
      fixtureId: "bid-l1-priced",
      tag: "L1",
      description: "BEGA gobo floodlight",
      quantity: 1,
      unitPrice: "$250.00",
      extendedPrice: "$250.00",
      row: 31,
    });
    pricedLine.manufacturerRaw = "BEGA";
    pricedLine.manufacturerNormalized = "BEGA";
    pricedLine.modelNumberRaw = null;
    pricedLine.modelNumberCleanGuess = null;
    const continuation = quoteContinuationFixture({
      fixtureId: "bid-l1-detail",
      tag: "L1",
      manufacturer: "BEGA",
      model: "84969K3",
      description: "84969K3 3000K graphite finish with visor",
      row: 32,
      attrs: {
        colorTemp: "3000K",
        finish: "Graphite",
        accessories: "Visor",
      },
    });

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Quotation - L18 - Architape.pdf", "quote"),
        fixtures: [pricedLine, continuation],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures).toHaveLength(1);
    expect(comparison.fixtures[0]?.bidFixtureId).toBe("bid-l1-priced");
    expect(comparison.fixtures[0]?.bidFixture.modelNumberRaw).toBe("84969K3");
    expect(comparison.fixtures[0]?.bidFixture.technicalAttributes).toMatchObject({
      colorTemp: "3000K",
      finish: "Graphite",
      accessories: "Visor",
      bidComponentCount: "2",
    });
    expect(comparison.fixtures[0]?.commercial).toMatchObject({
      quantity: 1,
      unitPrice: "$ 250.00",
      extendedPrice: "$ 250.00",
    });
    expect(comparison.fixtures[0]?.commercial.notes).toContain("84969K3 3000K");
    expect(
      comparison.fixtures[0]?.bidFixture.sourceEvidence.some(
        (item) => item.fieldName === "modelNumberRaw" && item.value === "84969K3"
      )
    ).toBe(true);
  });

  it("collapses matching bid source revisions without merging different models", () => {
    const specFixture = fixtureSeed("spec-l4a", "L4A", "Generic Lighting", "GL-100-A");
    specFixture.quantity = 12;
    const revisionOne = quoteBidFixture({
      fixtureId: "bid-l4a-rev-one",
      tag: "L4A",
      description: "GL-100-A fixture package",
      quantity: 3,
      unitPrice: "$40.00",
      extendedPrice: "$120.00",
      row: 10,
      model: "GL-100-A",
    });
    const revisionThree = quoteBidFixture({
      fixtureId: "bid-l4a-rev-three",
      tag: "L4A",
      description: "GL-100-A fixture package",
      quantity: 12,
      unitPrice: "$40.00",
      extendedPrice: "$480.00",
      row: 10,
      model: "GL-100-A",
    });
    const alternateModel = quoteBidFixture({
      fixtureId: "bid-l4a-alternate",
      tag: "L4A",
      description: "GL-200-B alternate fixture package",
      quantity: 12,
      unitPrice: "$45.00",
      extendedPrice: "$540.00",
      row: 11,
      model: "GL-200-B",
    });
    setBidFixtureSourceFile(revisionOne, "Generic Quote_v1.pdf");
    setBidFixtureSourceFile(revisionThree, "Generic Quote_v3.pdf");
    setBidFixtureSourceFile(alternateModel, "Generic Quote Alternate.pdf");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Generic Lighting package.zip", "quote"),
        fixtures: [revisionOne, revisionThree, alternateModel],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.fixtures).toHaveLength(2);
    const modelA = comparison.fixtures.find((fixture) => fixture.bidFixtureId === "bid-l4a-rev-three");
    const modelB = comparison.fixtures.find((fixture) => fixture.bidFixtureId === "bid-l4a-alternate");
    expect(modelA?.commercial).toMatchObject({
      quantity: 12,
      unitPrice: "$40.00",
      extendedPrice: "$480.00",
    });
    expect(modelA?.bidFixture.technicalAttributes).toMatchObject({
      bidSourceRevisionCount: "2",
    });
    expect(modelA?.commercial.notes).toContain("Generic Quote_v3.pdf");
    expect(modelA?.commercial.notes).toContain("Generic Quote_v1.pdf");
    const modelASourceFiles = new Set(modelA?.bidFixture.sourceEvidence.map((item) => item.sourceFile));
    expect(modelASourceFiles.has("Generic Quote_v3.pdf")).toBe(true);
    expect(modelASourceFiles.has("Generic Quote_v1.pdf")).toBe(true);
    expect(modelB?.bidFixture.modelNumberRaw).toBe("GL-200-B");
    expect(comparison.summary).toMatchObject({
      totalFixtures: 2,
      linkedFixtures: 2,
      pricedFixtures: 2,
    });
  });

  it("rolls pricing-engine components and infers the bidder from quote header evidence", () => {
    const specFixture = fixtureSeed("spec-l8", "L8", "CPR", "DL24102095655");
    const ribbon = pricingEngineBidFixture({
      fixtureId: "bid-l8-ribbon",
      tag: "L8",
      model: "DL24102095655",
      description: "RIBBON GO 5 FL DC 4W 827 140 5M IP66",
      quantity: 4,
      unitPrice: "\u00a354.78",
      extendedPrice: "\u00a3219.12",
      row: 1,
    });
    const channel = pricingEngineBidFixture({
      fixtureId: "bid-l8-channel",
      tag: "L8",
      model: "DA24102106755",
      description: "RIBBON GO 5 U-CHANNEL 1401 980 INDOOR",
      quantity: 22,
      unitPrice: "£4.62",
      extendedPrice: "£101.64",
      row: 2,
    });
    const powerSupply = pricingEngineBidFixture({
      fixtureId: "bid-l8-power",
      tag: "L8",
      model: "DA24102107355",
      description: "POWER SUPPLY 5 150W 24V DALI INDOOR",
      quantity: 4,
      unitPrice: "£124.74",
      extendedPrice: "£498.96",
      row: 3,
    });

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document(
          "bid-doc",
          "TX-1160 Buckingham Palace Road - London Q3 2026 - OPP Import - Pricing Engine v2705.pdf",
          "quote"
        ),
        fixtures: [ribbon, channel, powerSupply],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.vendorName).toBe("CPR");
    expect(comparison.fixtures).toHaveLength(1);
    expect(comparison.fixtures[0]?.commercial).toMatchObject({
      quantity: 4,
      unitPrice: "£ 204.93",
      extendedPrice: "£ 819.72",
    });
    expect(comparison.fixtures[0]?.commercial.notes).toContain("U-CHANNEL");
    expect(comparison.fixtures[0]?.commercial.notes).toContain("POWER SUPPLY");
    expect(comparison.summary).toMatchObject({
      totalFixtures: 1,
      linkedFixtures: 1,
      pricedFixtures: 1,
    });
  });

  it("prefers current explicit bidder evidence over a stale stored vendor label", () => {
    const specFixture = fixtureSeed("spec-l8", "L8", "Traxon e:cue", "DL24102095655");
    const bidFixture = pricingEngineBidFixture({
      fixtureId: "bid-l8-ribbon",
      tag: "L8",
      manufacturer: "Traxon e:cue",
      bidderName: "Traxon e:cue",
      model: "DL24102095655",
      description: "RIBBON GO 5 FL DC 4W 827 140 5M IP66",
      quantity: 4,
      unitPrice: "£54.78",
      extendedPrice: "£219.12",
      row: 1,
    });

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document(
          "bid-doc",
          "TX-1160 Buckingham Palace Road - London Q3 2026 - OPP Import - Pricing Engine v2705.pdf",
          "quote"
        ),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
        vendorName: "CPR",
      },
      specFixtures: [specFixture],
      specOemResults: [],
      bidSpecFindResults: [],
      bidOemResults: [],
    });

    expect(comparison.vendorName).toBe("Traxon e:cue");
    expect(comparison.fixtures[0]?.blockers).not.toContainEqual(
      expect.objectContaining({ code: "feature_manufacturer" })
    );
  });

  it("sorts bid rows by review priority before ready rows", () => {
    const specFixtures = [
      fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512"),
      fixtureSeed("spec-l2", "L2", "WE-EF", "139-2512"),
      fixtureSeed("spec-l3", "L3", "WE-EF", "139-2512"),
    ];
    const readyBid = fixtureSeed("bid-ready", "L1", "WE-EF", "139-2512");
    const gapBid = fixtureSeed("bid-gap", "L2", "WE-EF", "139-2512");
    const unlinkedBid = fixtureSeed("bid-unlinked", "ALT-2", "WE-EF", "139-2512");
    const mismatchBid = fixtureSeed("bid-mismatch", "L3", "WE-EF", "139-2512");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [readyBid, gapBid, unlinkedBid, mismatchBid],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures,
      specOemResults: [
        resolvedFixture("spec-l1", "GP 139-2512 1343.5 lm RAL9004"),
        resolvedFixture("spec-l2", "GP 139-2512 1343.5 lm RAL9004"),
        resolvedFixture("spec-l3", "GP 139-2512 1343.5 lm RAL9004"),
      ],
      bidSpecFindResults: [],
      bidOemResults: [
        resolvedFixture("bid-ready", "GP 139-2512 1343.5 lm RAL9004"),
        resolvedFixture("bid-gap", "GP 139-2512 [Lumens] [Finish]", { gapCount: 2 }),
        resolvedFixture("bid-mismatch", "GP 139-2512 1300.8 lm RAL9004"),
      ],
    });

    expect(comparison.fixtures.map((fixture) => fixture.bidFixtureId)).toEqual([
      "bid-unlinked",
      "bid-gap",
      "bid-ready",
      "bid-mismatch",
    ]);
  });

  it("compares validated bid OEM order codes to linked project spec fixtures", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const bidFixture = fixtureSeed("bid-l1", "L1", "WE-EF", "139-2512");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [resolvedFixture("spec-l1", "GP 139-2512 1343.5 lm RAL9004")],
      bidSpecFindResults: [],
      bidOemResults: [resolvedFixture("bid-l1", "GP 139-2512 1343.5 lm RAL9004")],
    });

    expect(comparison.fixtures[0]?.oemComparison).toMatchObject({
      status: "matched",
      specModelNumber: "GP 139-2512 1343.5 lm RAL9004",
      bidModelNumber: "GP 139-2512 1343.5 lm RAL9004",
      specGapCount: 0,
      bidGapCount: 0,
    });
    expect(comparison.fixtures[0]?.decisionReadiness).toMatchObject({
      status: "ready",
      ready: true,
    });
    expect(comparison.summary).toMatchObject({
      decisionReadyFixtures: 1,
      reviewRequiredFixtures: 0,
    });
  });

  it("emits side-by-side feature rows for technical and commercial gaps", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512", {
      finish: "RAL9004",
      colorTemp: "3000K",
    });
    const bidFixture = fixtureSeed("bid-l1", "L1", "WE-EF", "139-2512", {
      finish: "RAL9016",
      colorTemp: "3000K",
      bidUnitPrice: "$100.00",
    });

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [resolvedFixture("spec-l1", "GP 139-2512")],
      bidSpecFindResults: [],
      bidOemResults: [resolvedFixture("bid-l1", "GP 139-2512")],
    });

    const fixture = comparison.fixtures[0]!;
    expect(fixture.featureRows.find((row) => row.key === "finish")).toMatchObject({
      status: "mismatch",
      specValue: "RAL9004",
      bidValue: "RAL9016",
      blocker: false,
    });
    expect(fixture.featureRows.find((row) => row.key === "extendedPrice")).toMatchObject({
      status: "missing_bid",
      blocker: true,
    });
    expect(fixture.decisionReadiness).toMatchObject({
      status: "ready",
      ready: true,
    });
    expect(comparison.summary).toMatchObject({
      featureMismatchFixtures: 1,
      commercialGapFixtures: 1,
    });
  });

  it("uses saved configurator edits before raw placeholder model numbers", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const bidFixture = fixtureSeed("bid-l1", "L1", "WE-EF", "139-2512");
    const completedSpec = resolvedFixture(
      "spec-l1",
      "GP 139-2512 __LUMENS_UNKNOWN__ __FINISH_UNKNOWN__",
      { mirrorModelNumber: "GP 139-2512 1343.5 lm RAL9004" }
    );
    const completedBid = resolvedFixture("bid-l1", "GP 139-2512 1343.5 lm RAL9004");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [completedSpec],
      bidSpecFindResults: [],
      bidOemResults: [completedBid],
    });

    expect(comparison.fixtures[0]?.oemComparison).toMatchObject({
      status: "matched",
      specModelNumber: "GP 139-2512 1343.5 lm RAL9004",
      bidModelNumber: "GP 139-2512 1343.5 lm RAL9004",
      specGapCount: 0,
    });
  });

  it("flags bid configurator gaps before comparing model numbers", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const bidFixture = fixtureSeed("bid-l1", "L1", "WE-EF", "139-2512");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [resolvedFixture("spec-l1", "GP 139-2512 1343.5 lm RAL9004")],
      bidSpecFindResults: [],
      bidOemResults: [
        resolvedFixture("bid-l1", "GP 139-2512 [Lumens] [Finish]", { gapCount: 2 }),
      ],
    });

    expect(comparison.fixtures[0]?.oemComparison).toMatchObject({
      status: "bid_gap",
      bidGapCount: 2,
      specGapCount: 0,
    });
    expect(comparison.fixtures[0]?.decisionReadiness).toMatchObject({
      status: "needs_gap_resolution",
      ready: false,
    });
    expect(comparison.summary).toMatchObject({
      decisionReadyFixtures: 0,
      reviewRequiredFixtures: 1,
    });
  });

  it("keeps confident OEM mismatches decision-ready", () => {
    const specFixture = fixtureSeed("spec-l1", "L1", "WE-EF", "139-2512");
    const bidFixture = fixtureSeed("bid-l1", "L1", "WE-EF", "139-2512");

    const comparison = buildBidDocumentComparison({
      bid: {
        document: document("bid-doc", "Lighting Bid.pdf", "quote"),
        fixtures: [bidFixture],
      },
      link: {
        specDocumentId: "spec-doc",
        bidDocumentId: "bid-doc",
        uploadedAt: "2026-05-30T00:00:00.000Z",
      },
      specFixtures: [specFixture],
      specOemResults: [resolvedFixture("spec-l1", "GP 139-2512 1343.5 lm RAL9004")],
      bidSpecFindResults: [],
      bidOemResults: [resolvedFixture("bid-l1", "GP 139-2512 1300.8 lm RAL9004")],
    });

    expect(comparison.fixtures[0]?.oemComparison.status).toBe("mismatch");
    expect(comparison.fixtures[0]?.decisionReadiness).toMatchObject({
      status: "ready",
      ready: true,
    });
    expect(comparison.fixtures[0]?.blockers).not.toContainEqual(
      expect.objectContaining({ code: "model_mismatch" })
    );
    expect(comparison.fixtures[0]?.blockers).not.toContainEqual(
      expect.objectContaining({ severity: "blocker" })
    );
    expect(comparison.summary).toMatchObject({
      decisionReadyFixtures: 1,
      reviewRequiredFixtures: 0,
    });
  });
});

function document(id: string, filename: string, documentType: string): IntakeDocument {
  return {
    id,
    filename,
    projectName: "Project",
    contentType: "application/pdf",
    documentType,
    status: "extracted",
    classificationReason: null,
  };
}

function fixtureSeed(
  fixtureId: string,
  tag: string,
  manufacturer: string,
  model: string,
  technicalAttributes: Record<string, string> = {}
): FixtureSeed {
  return {
    fixtureId,
    tag,
    manufacturerRaw: manufacturer,
    manufacturerNormalized: manufacturer,
    modelNumberRaw: model,
    modelNumberCleanGuess: model,
    description: `${tag} fixture`,
    quantity: 1,
    technicalAttributes,
    contacts: [],
    sourceEvidence: [],
    confidence: {
      requiredFields: 1,
      modelConfidence: 0.9,
      quantityConfidence: 0.9,
      overall: 0.9,
    },
    status: "ready_for_search",
    searchHints: [],
  };
}

function quoteBidFixture(input: {
  fixtureId: string;
  tag: string;
  description: string;
  quantity: number;
  unitPrice: string;
  extendedPrice: string;
  row: number;
  model?: string;
}): FixtureSeed {
  const fixture = fixtureSeed(
    input.fixtureId,
    input.tag,
    "Architape",
    input.model ?? "",
    {
      bidUnitPrice: input.unitPrice,
      bidExtendedPrice: input.extendedPrice,
    }
  );
  fixture.description = input.description;
  fixture.quantity = input.quantity;
  fixture.modelNumberRaw = input.model ?? null;
  fixture.modelNumberCleanGuess = input.model ?? null;

  const sourceFile = "Quotation - L18 - Architape.pdf";
  const rawText = `Quote row ${input.tag}: ${input.model ? `${input.model} ` : ""}${input.description}`;
  fixture.sourceEvidence = [
    quoteEvidence("tag", input.tag, rawText, sourceFile, input.row),
    quoteEvidence("description", input.description, rawText, sourceFile, input.row),
    quoteEvidence("quantity", String(input.quantity), rawText, sourceFile, input.row),
    quoteEvidence("bidUnitPrice", input.unitPrice, rawText, sourceFile, input.row),
    quoteEvidence("bidExtendedPrice", input.extendedPrice, rawText, sourceFile, input.row),
  ];
  if (input.model) {
    fixture.sourceEvidence.push(
      quoteEvidence("modelNumberRaw", input.model, rawText, sourceFile, input.row)
    );
  }

  return fixture;
}

function quoteContinuationFixture(input: {
  fixtureId: string;
  tag: string;
  description: string;
  row: number;
  attrs?: Record<string, string>;
  manufacturer?: string;
  model?: string;
}): FixtureSeed {
  const fixture = fixtureSeed(
    input.fixtureId,
    input.tag,
    input.manufacturer ?? "",
    input.model ?? "",
    input.attrs ?? {}
  );
  fixture.description = input.description;
  fixture.quantity = null;
  fixture.manufacturerRaw = input.manufacturer ?? null;
  fixture.manufacturerNormalized = input.manufacturer ?? null;
  fixture.modelNumberRaw = input.model ?? null;
  fixture.modelNumberCleanGuess = input.model ?? null;

  const sourceFile = "Quotation - L18 - Architape.pdf";
  const rawText = `Quote row ${input.tag}: ${input.description}`;
  fixture.sourceEvidence = [
    quoteEvidence("tag", input.tag, rawText, sourceFile, input.row),
    quoteEvidence("description", input.description, rawText, sourceFile, input.row),
  ];
  if (input.manufacturer) {
    fixture.sourceEvidence.push(
      quoteEvidence("manufacturerRaw", input.manufacturer, rawText, sourceFile, input.row)
    );
  }
  if (input.model) {
    fixture.sourceEvidence.push(
      quoteEvidence("modelNumberRaw", input.model, rawText, sourceFile, input.row)
    );
  }
  for (const [field, value] of Object.entries(input.attrs ?? {})) {
    fixture.sourceEvidence.push(quoteEvidence(field, value, rawText, sourceFile, input.row));
  }

  return fixture;
}

function setBidFixtureSourceFile(fixture: FixtureSeed, sourceFile: string): void {
  fixture.sourceEvidence = fixture.sourceEvidence.map((item) => ({
    ...item,
    sourceFile,
  }));
}

function pricingEngineBidFixture(input: {
  bidderName?: string;
  fixtureId: string;
  manufacturer?: string | null;
  tag: string;
  model: string;
  description: string;
  quantity: number;
  unitPrice: string;
  extendedPrice: string;
  row: number;
}): FixtureSeed {
  const manufacturer = input.manufacturer ?? null;
  const fixture = fixtureSeed(input.fixtureId, input.tag, manufacturer ?? "", input.model, {
    bidUnitPrice: input.unitPrice,
    bidExtendedPrice: input.extendedPrice,
  });
  fixture.manufacturerRaw = manufacturer;
  fixture.manufacturerNormalized = manufacturer;
  fixture.description = input.description;
  fixture.quantity = input.quantity;

  const sourceFile =
    "TX-1160 Buckingham Palace Road - London Q3 2026 - OPP Import - Pricing Engine v2705.pdf";
  const rawText = `Pricing engine row ${input.tag}: ${input.description}`;
  fixture.sourceEvidence = [
    quoteEvidence("tag", input.tag, rawText, sourceFile, input.row),
    quoteEvidence("modelNumberRaw", input.model, rawText, sourceFile, input.row),
    quoteEvidence("description", input.description, rawText, sourceFile, input.row),
    quoteEvidence("quantity", String(input.quantity), rawText, sourceFile, input.row),
    quoteEvidence("bidUnitPrice", input.unitPrice, rawText, sourceFile, input.row),
    quoteEvidence("bidExtendedPrice", input.extendedPrice, rawText, sourceFile, input.row),
  ];
  if (manufacturer) {
    fixture.sourceEvidence.push(
      quoteEvidence("manufacturerRaw", manufacturer, `Manufacturer: ${manufacturer}`, sourceFile, input.row)
    );
  }
  fixture.sourceEvidence.push(
    quoteEvidence(
      "bidderName",
      input.bidderName ?? "CPR",
      `Bidder: ${input.bidderName ?? "CPR"}`,
      sourceFile,
      input.row
    )
  );
  return fixture;
}

function quoteEvidence(
  fieldName: string,
  value: string,
  rawText: string,
  sourceFile: string,
  row: number
): FixtureSeed["sourceEvidence"][number] {
  return {
    id: null,
    fieldName,
    value,
    rawText,
    sourceFile,
    page: 1,
    sheet: null,
    row,
    column: null,
    inferred: false,
    extractor: "typescript-intake",
  };
}

function evidence(fieldName: string, value: string): FixtureSeed["sourceEvidence"][number] {
  return {
    id: null,
    fieldName,
    value,
    rawText: `${fieldName}: ${value}`,
    sourceFile: "Lighting Bid.pdf",
    page: 1,
    sheet: null,
    row: null,
    column: null,
    inferred: false,
    extractor: "typescript-intake",
  };
}

function resolvedFixture(
  fixtureId: string,
  assembledModelNumber: string,
  options: { gapCount?: number; mirrorModelNumber?: string } = {}
): ResolvedFixture {
  const gapCount = options.gapCount ?? 0;
  const mirrorModelNumber = options.mirrorModelNumber ?? assembledModelNumber;
  return {
    fixtureId,
    status: gapCount > 0 ? "resolved_partial" : "resolved",
    manufacturer: "WE-EF",
    manufacturerDomain: "we-ef.com",
    finalModelNumber: assembledModelNumber,
    modelNumberRaw: assembledModelNumber,
    unresolvedPlaceholders: Array.from({ length: gapCount }, (_, index) => ({
      segment: `Gap ${index + 1}`,
      reason: "Missing user selection",
    })),
    specSheetSegments: [],
    resolvedAttributes: {},
    unresolvedAttributes: {},
    confidenceScore: gapCount > 0 ? 0.6 : 0.95,
    confidenceLabel: gapCount > 0 ? "medium" : "high",
    evidence: [],
    rejectedSources: [],
    searchAttempts: [],
    nextActions: [],
    configuratorMirror: {
      fixtureId,
      manufacturer: "WE-EF",
      manufacturerDomain: "we-ef.com",
      modelNumberRaw: assembledModelNumber,
      segments: [],
      assembledModelNumber: mirrorModelNumber,
      hasGaps: gapCount > 0,
      gapCount,
    },
  };
}
