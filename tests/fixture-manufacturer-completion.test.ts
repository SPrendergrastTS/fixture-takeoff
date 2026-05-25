import { describe, expect, it } from "vitest";

import {
  acuityCatalogFieldHints,
  deriveProductPageHintFromSpecUrl,
  enrichmentHasSpecSheetProof,
  manufacturerOutboundLinksVisible,
  mergePriorManufacturerEnrichment,
  needsManufacturerDocumentCompletion,
  reconcileManufacturerEnrichmentStatus,
  resolvedSpecSheetUrl,
  resolveManufacturerVerificationStatus,
  stripUnverifiedOemUrls,
  hitlManufacturerUrlHints,
  manufacturerEnrichmentNotesForDisplay,
  urlsFailedVerification,
} from "@/lib/services/fixtureManufacturerCompletion.service";
import { buildManufacturerVerificationGapSummary } from "@/lib/services/fixtureManufacturerVerificationIssues";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

describe("fixtureManufacturerCompletion", () => {
  it("keeps rescuing spec-only rows without guide proof until configured", () => {
    const line = {
      tag: "L7",
      manufacturerEnrichment: {
        status: "low_confidence",
        confidence: 0.9,
        specSheetUrl: "https://example.com/downloads/specs/mini.pdf",
        productPageUrl: null,
        modelMatchOnPage: true,
      },
    } as FixtureScheduleLineDraft;
    expect(needsManufacturerDocumentCompletion(line)).toBe(true);
  });

  it("stops rescuing when spec and ordering guide proof exist", () => {
    const line = {
      tag: "L7b",
      manufacturerEnrichment: {
        status: "incomplete",
        confidence: 0.9,
        specSheetUrl: "https://example.com/downloads/specs/mini.pdf",
        productPageUrl: null,
        proofGuideImageStoredFileIds: ["guide-1"],
        modelConfigurationCompleteness: 0.75,
      },
    } as FixtureScheduleLineDraft;
    expect(needsManufacturerDocumentCompletion(line)).toBe(false);
  });

  it("stops rescuing when both URLs exist and row is verified", () => {
    const line = {
      tag: "L1",
      manufacturerEnrichment: {
        status: "verified",
        confidence: 0.95,
        specSheetUrl: "https://example.com/spec.pdf",
        productPageUrl: "https://example.com/product/mini",
        modelMatchOnPage: true,
      },
    } as FixtureScheduleLineDraft;
    expect(needsManufacturerDocumentCompletion(line)).toBe(false);
  });

  it("derives a product page hint from a spec PDF URL", () => {
    expect(
      deriveProductPageHintFromSpecUrl(
        "https://designlightprojects.co.uk/downloads/specs/45008030-927-70-1.pdf"
      )
    ).toContain("designlightprojects.co.uk");
  });

  it("promotes spec-backed near matches with filled OEM fields to verified", () => {
    const status = resolveManufacturerVerificationStatus({
      scheduleModel: "45008030-927-70-1",
      catalogEval: { tier: "near", acceptForEnrichment: true, gapTokens: [], oemCandidate: null },
      enrichment: {
        status: "low_confidence",
        confidence: 0.78,
        scheduleModel: "45008030-927-70-1",
        specSheetUrl: "https://example.com/spec.pdf",
        primaryDocumentUrl: "https://example.com/spec.pdf",
        modelMatchOnPage: true,
        proofPageStoredFileId: "proof-1",
        filledFields: { wattage: "12W" },
      },
    });
    expect(status).toBe("verified");
  });

  it("promotes configurable spec-sheet matches with gap flags to incomplete", () => {
    const status = resolveManufacturerVerificationStatus({
      scheduleModel: "OPM4 LLP 16FT MSL8 80CRI 40K",
      catalogEval: {
        tier: "configurable",
        acceptForEnrichment: true,
        gapTokens: ["I910LMF", "810LMF"],
        oemCandidate: null,
      },
      enrichment: {
        status: "low_confidence",
        confidence: 0.85,
        scheduleModel: "OPM4 LLP 16FT MSL8 80CRI 40K",
        specSheetUrl: "https://example.com/opm4.pdf",
        primaryDocumentUrl: "https://example.com/opm4.pdf",
        modelMatchOnPage: true,
        proofPageStoredFileId: "proof-1",
        proofGuideImageStoredFileIds: ["guide-1"],
        modelConfigurationCompleteness: 0.625,
        filledFields: { voltage: "277", colorTemp: "4000K" },
        unknownConfigurationItems: ["Spec sheet ordering guide — confirm: I910LMF"],
      },
    });
    expect(status).toBe("incomplete");
  });

  it("reconciles incomplete rows after rescue passes", () => {
    const reconciled = reconcileManufacturerEnrichmentStatus({
      status: "low_confidence",
      confidence: 0.78,
      scheduleModel: "LP-SB-12",
      specSheetUrl: "https://example.com/downloads/specs/lp-sb-12.pdf",
      primaryDocumentUrl: "https://example.com/downloads/specs/lp-sb-12.pdf",
      modelMatchOnPage: true,
      proofPageStoredFileId: "proof-1",
      filledFields: { wattage: "12W" },
    });
    expect(reconciled.status).toBe("verified");
    expect(reconciled.productPageUrl).toBeTruthy();
  });

  it("does not carry forward broken prior OEM URLs on re-lookup", () => {
    const base: FixtureManufacturerEnrichment = {
      status: "low_confidence",
      confidence: 0.7,
      productPageUrl: "https://www.prulite.com/product/p43-d1w/",
      specSheetUrl: null,
      modelMatchOnPage: false,
    };
    mergePriorManufacturerEnrichment(base, {
      status: "low_confidence",
      confidence: 0.5,
      productPageUrl: "https://prudentiallighting.com/downloads",
      specSheetUrl: "https://prudentiallighting.com/downloads/p43_spec.pdf",
      modelMatchOnPage: false,
      verificationIssues: [
        "Proof capture failed — could not download the page (https://prudentiallighting.com/downloads).",
      ],
    });
    expect(base.productPageUrl).toBe("https://www.prulite.com/product/p43-d1w/");
    expect(base.specSheetUrl).toBeNull();
  });

  it("hides outbound links for unverified agent URLs blocked by bot protection", () => {
    expect(
      manufacturerOutboundLinksVisible({
        status: "low_confidence",
        confidence: 0.85,
        productPageUrl:
          "https://www.acuitybrands.com/products/detail/1160590/peerless/one-space-gen-2/linear-pendant",
        notes: "OEM site blocked automated fetch (cloudflare).",
      } as FixtureManufacturerEnrichment)
    ).toBe(false);
  });

  it("formats headless Acuity notes for display without URLs or boilerplate", () => {
    const notes =
      'Discovered via headless OEM site navigation (Cloudflare blocks server fetch). Acuity search "OPM4" → Compare Quick View Open LED Suspended OPM4 , LED , Indirect & Direct , Suspended — Agent could not verify OEM URL(s) — site blocked automated access (https://www.acuitybrands.com/api/products/getasset/peerless/366100/opm4.pdf). Paste the correct link manually.';
    expect(
      manufacturerEnrichmentNotesForDisplay({
        notes,
        filledFields: { productName: "Open LED Suspended - OPM4" },
      })
    ).toBe("Open LED Suspended OPM4 · LED · Indirect & Direct · Suspended");
    expect(manufacturerEnrichmentNotesForDisplay({ notes })).not.toContain("https://");
    expect(manufacturerEnrichmentNotesForDisplay({ notes })).not.toContain("Cloudflare");
  });

  it("maps Acuity catalog card segments to spec field hints", () => {
    const notes =
      'Acuity search "OPM4" → Compare Quick View Open LED Suspended OPM4 , LED , Indirect & Direct , Suspended';
    expect(acuityCatalogFieldHints({ notes })).toEqual([
      { key: "lampType", label: "Lamp type", value: "LED" },
      { key: "distribution", label: "Distribution", value: "Indirect & Direct" },
      { key: "mounting", label: "Mounting", value: "Suspended" },
    ]);
  });

  it("prefills HITL hints for headless discovery even when server fetch was blocked", () => {
    const enrichment = {
      status: "low_confidence",
      confidence: 0.9,
      productPageUrl:
        "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
      specSheetUrl:
        "https://www.acuitybrands.com/api/products/getasset/peerless/366100/246d82d0/opm4.pdf?DOC_Type=SPEC_SHEET",
      notes:
        "Discovered via headless OEM site navigation (Cloudflare blocks server fetch). Acuity search opm4 — Agent could not verify OEM URL(s) — site blocked automated access.",
    } as FixtureManufacturerEnrichment;

    expect(urlsFailedVerification(enrichment)).toBe(false);
    expect(manufacturerOutboundLinksVisible(enrichment)).toBe(true);
    expect(hitlManufacturerUrlHints(enrichment).productPageUrl).toContain("366100");
  });

  it("clears HITL hints when bot-protected URLs failed verification", () => {
    const enrichment = {
      status: "low_confidence",
      confidence: 0.85,
      productPageUrl:
        "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
      specSheetUrl:
        "https://www.acuitybrands.com/api/products/getasset/peerless/366100/246d82d0/opm4.pdf?DOC_Type=SPEC_SHEET",
      notes: "OEM site blocked automated fetch (Cloudflare).",
      verificationIssues: ["Bot-protected site (Cloudflare); spec sheet auto-discovery not possible."],
    } as FixtureManufacturerEnrichment;

    expect(urlsFailedVerification(enrichment)).toBe(true);
    expect(hitlManufacturerUrlHints(enrichment)).toEqual({
      productPageUrl: "",
      specSheetUrl: "",
    });
  });

  it("keeps HITL hints for user-provided URLs even when verification failed", () => {
    const enrichment = {
      status: "low_confidence",
      confidence: 0.85,
      productPageUrl: "https://www.acuitybrands.com/products/detail/366100/peerless/opm4",
      specSheetUrl:
        "https://www.acuitybrands.com/api/products/getasset/peerless/366100/spec.pdf",
      notes: "User-provided manufacturer URLs.",
      verificationIssues: ["Bot-protected site (Cloudflare); spec sheet auto-discovery not possible."],
    } as FixtureManufacturerEnrichment;

    expect(hitlManufacturerUrlHints(enrichment).specSheetUrl).toContain("getasset");
  });

  it("strips unverified OEM URLs after failed proof capture", () => {
    const enrichment = {
      status: "low_confidence",
      confidence: 0.85,
      productPageUrl:
        "https://www.acuitybrands.com/products/detail/1160590/peerless/one-space-linear-pendant/linear-pendant",
      specSheetUrl: null,
      notes: "web_search result",
    } as FixtureManufacturerEnrichment;
    expect(
      stripUnverifiedOemUrls(enrichment, { proofCaptureOutcome: "blocked" })
    ).toBe(true);
    expect(enrichment.productPageUrl).toBeNull();
  });

  it("shows outbound links for headless OEM discovery without proof capture", () => {
    expect(
      manufacturerOutboundLinksVisible({
        status: "low_confidence",
        confidence: 0.9,
        scheduleModel: "OPM4 LLP 16FT",
        productPageUrl:
          "https://www.acuitybrands.com/products/detail/366100/peerless/open-led-suspended/opm4-led-indirect-direct-suspended",
        specSheetUrl:
          "https://www.acuitybrands.com/api/products/getasset/peerless/366100/246d82d0-165d-4b25-a262-ea4e554b16c9/opm4.pdf?DOC_Type=SPEC_SHEET",
        notes:
          "Discovered via headless OEM site navigation (Cloudflare blocks server fetch). Acuity search opm4.",
      } as FixtureManufacturerEnrichment)
    ).toBe(true);
  });

  it("resolves spec sheet URL from proofPageUrl when specSheetUrl was stripped", () => {
    const enrichment = {
      status: "not_found",
      confidence: 0.6,
      specSheetUrl: null,
      proofPageUrl: "https://www.prulite.com/downloads/bpro5-spec.pdf",
      modelConfigurationCompleteness: 0.35,
      unknownConfigurationItems: ["Model 'BPRO5' wasn't found on the spec sheet"],
    } as FixtureManufacturerEnrichment;

    expect(resolvedSpecSheetUrl(enrichment)).toContain("bpro5-spec.pdf");
    expect(enrichmentHasSpecSheetProof(enrichment)).toBe(true);
    expect(hitlManufacturerUrlHints(enrichment).specSheetUrl).toContain("bpro5-spec.pdf");
    expect(manufacturerOutboundLinksVisible(enrichment)).toBe(true);
  });

  it("does not strip OEM URLs when spec ordering guide was captured", () => {
    const enrichment = {
      status: "low_confidence",
      confidence: 0.7,
      productPageUrl: "https://www.prulite.com/products/bpro5",
      specSheetUrl: "https://www.prulite.com/downloads/bpro5-spec.pdf",
      proofPageUrl: "https://www.prulite.com/downloads/bpro5-spec.pdf",
      proofGuideImageStoredFileIds: ["guide-1"],
      modelConfigurationCompleteness: 0.4,
      modelMatchOnPage: false,
      notes: "web_search result",
    } as FixtureManufacturerEnrichment;

    expect(stripUnverifiedOemUrls(enrichment, { proofCaptureOutcome: "failed" })).toBe(false);
    expect(enrichment.specSheetUrl).toContain("bpro5-spec.pdf");
  });

  it("promotes not_found rows with spec proof to incomplete status", () => {
    const status = resolveManufacturerVerificationStatus({
      scheduleModel: "BPRO5-LIN FLSH LED4",
      enrichment: {
        status: "not_found",
        confidence: 0.55,
        specSheetUrl: null,
        proofPageUrl: "https://www.prulite.com/downloads/bpro5-spec.pdf",
        proofGuideImageStoredFileIds: ["guide-1"],
        modelConfigurationCompleteness: 0.4,
        modelMatchOnPage: false,
        unknownConfigurationItems: ["Model 'BPRO5' wasn't found on the spec sheet"],
      } as FixtureManufacturerEnrichment,
    });
    expect(status).toBe("incomplete");
  });

  it("uses confirm-order-code title when spec was read but model unconfirmed", () => {
    const summary = buildManufacturerVerificationGapSummary(
      {
        status: "not_found",
        confidence: 0.55,
        specSheetUrl: null,
        proofPageUrl: "https://www.prulite.com/downloads/bpro5-spec.pdf",
        proofGuideImageStoredFileIds: ["guide-1"],
        modelConfigurationCompleteness: 0.4,
        unknownConfigurationItems: ["Model 'BPRO5' wasn't found on the spec sheet"],
      } as FixtureManufacturerEnrichment,
      "BPRO5-LIN FLSH LED4"
    );
    expect(summary.title).toMatch(/Almost done|Confirm order code/);
    expect(summary.gaps.some((g) => /Missing spec sheet PDF URL/i.test(g))).toBe(false);
  });
});
