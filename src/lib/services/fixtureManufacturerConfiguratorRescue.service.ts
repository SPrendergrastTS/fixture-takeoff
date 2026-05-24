/**
 * Phase G — configurator-aware spec sheet capture.
 *
 * Runs after Phase F (headless rescue) when the row still has a productPageUrl
 * but no specSheetUrl. The page has a configurator (length / wattage / CCT /
 * finish dropdowns or button groups), and the spec sheet button generates a
 * PDF for the CURRENTLY-SELECTED variant. Hitting the spec button without
 * matching the schedule's values would download the wrong variant's PDF.
 *
 * This phase maps schedule fields → configurator option labels via LLM, applies
 * each selection in a real browser, then captures the generated PDF URL.
 *
 * Gated by HEADLESS_RESCUE_ENABLED=1 + OPENAI_API_KEY (LLM mapping).
 */

import { isHeadlessRescueConfigured } from "@/lib/env";
import {
  attachPeerTemplateNote,
  urlsFailedVerification,
  type BrandRescueSummary,
  type CrossFixtureRetryReason,
} from "@/lib/services/fixtureManufacturerCrossFixture.service";
import { configureAndCaptureSpec } from "@/lib/services/fixtureManufacturerConfigurator.service";
import {
  fetchDocumentWithCap,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import { applyManufacturerEnrichmentToLine } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { collectScheduleExtraFieldKeys } from "@/lib/services/fixtureScheduleManufacturerGaps";
import { openAiFixtureManufacturerSearchSchema } from "@/schemas/fixtureManufacturerEnrichment";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type {
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

function needsConfiguratorRescue(line: FixtureScheduleLineDraft): boolean {
  const e = line.manufacturerEnrichment;
  if (!e) return false;
  // If Phase D cross-check demoted the row (model not on saved URL), re-try
  // even with a spec URL set — Phase G can replace both URLs after searching
  // the OEM site for the correct product and configuring the variant.
  if (e.specSheetUrl?.trim() && !urlsFailedVerification(e)) return false;
  return Boolean(e.productPageUrl?.trim());
}

function syntheticSearchForSpecUrl(
  specSheetUrl: string,
  officialDomain: string | null,
  note: string
): OpenAiFixtureManufacturerSearch {
  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: officialDomain ?? null,
    productPageUrl: null,
    specSheetUrl: safeHttpsUrl(specSheetUrl),
    productImageUrl: null,
    confidence: 0.92,
    modelMatchOnPage: true,
    filledFields: {
      description: null,
      catalogNumber: null,
      model: null,
      lampType: null,
      wattage: null,
      load: null,
      wattsPerFoot: null,
      voltage: null,
      mounting: null,
      dimming: null,
      colorTemp: null,
      lumens: null,
      driver: null,
    },
    notes: `Configurator-captured spec (${note.slice(0, 160)})`,
    rejectionReason: null,
  });
}

export async function runConfiguratorRescue(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandRescueSummary | null;
}> {
  const { scratchpad, site, shouldAbort } = input;

  // Cheap early-out before we import Playwright.
  if (!input.fixtures.some((f) => needsConfiguratorRescue(f.line))) {
    return { fixtures: input.fixtures, summary: null };
  }
  if (!isHeadlessRescueConfigured()) {
    return { fixtures: input.fixtures, summary: null };
  }

  const officialDomain = site?.officialDomain ?? scratchpad.officialDomain;
  const allowedDomains =
    site?.allowedDomains ?? (officialDomain ? [officialDomain] : []);
  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys(
    input.fixtures.map((f) => f.line)
  );

  const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
  const attempted: CrossFixtureRetryReason[] = [];
  let upgraded = 0;

  for (const { index, line } of input.fixtures) {
    if (await shouldAbort?.()) {
      out.push({ index, line });
      continue;
    }
    if (!needsConfiguratorRescue(line)) {
      out.push({ index, line });
      continue;
    }

    const tag = line.tag.trim();
    const productPageUrl = line.manufacturerEnrichment!.productPageUrl!;

    const outcome = await configureAndCaptureSpec({
      url: productPageUrl,
      line,
      allowedDomains,
      officialDomain,
      shouldAbort,
    });

    if (!outcome.pdfUrl) {
      attempted.push({
        tag,
        strategy: "reflection",
        templateUsed: `configurator(${outcome.groupsDetected} groups, ${outcome.selectionsApplied} applied)`,
        candidatesTried: outcome.capturedUrls,
        outcome: outcome.capturedUrls.length === 0 ? "no_candidates" : "no_hit",
      });
      const e = line.manufacturerEnrichment;
      if (e) {
        const reasonText = `Configurator rescue: ${outcome.reason}`;
        const updated = {
          ...e,
          notes: [e.notes, reasonText].filter(Boolean).join(" — ").slice(0, 500),
        };
        out.push({ index, line: { ...line, manufacturerEnrichment: updated } });
      } else {
        out.push({ index, line });
      }
      continue;
    }

    // Verify the captured URL is actually a PDF and not another HTML page or
    // a 403 challenge.
    scratchpad.markAttempted(outcome.pdfUrl);
    const fetched = await fetchDocumentWithCap(outcome.pdfUrl);
    if (fetched.kind !== "pdf") {
      const reasonText = `Configurator captured ${outcome.pdfUrl}, but verification returned ${fetched.kind === "blocked" ? `blocked (${fetched.provider})` : fetched.kind}.`;
      attempted.push({
        tag,
        strategy: "reflection",
        templateUsed: `configurator(captured ${outcome.pdfUrl})`,
        candidatesTried: [...outcome.capturedUrls, outcome.pdfUrl],
        outcome: "no_hit",
      });
      const e = line.manufacturerEnrichment;
      if (e) {
        out.push({
          index,
          line: {
            ...line,
            manufacturerEnrichment: {
              ...e,
              notes: [e.notes, reasonText].filter(Boolean).join(" — ").slice(0, 500),
            },
          },
        });
      } else {
        out.push({ index, line });
      }
      continue;
    }

    const search = syntheticSearchForSpecUrl(
      fetched.finalUrl,
      officialDomain,
      `${outcome.selectionsApplied}/${outcome.groupsDetected} configurator groups applied`
    );
    try {
      const siteForProof =
        site && typeof site.confidence === "number"
          ? site
          : site
            ? {
                ...site,
                manufacturer: site.manufacturer ?? line.manufacturer?.trim() ?? "",
                confidence: 0.75,
              }
            : undefined;
      const proof = await captureManufacturerProof(line, search, siteForProof, {
        scheduleExtraFieldKeys,
      });
      const upgradedLine = applyManufacturerEnrichmentToLine(line, {
        ...proof,
        productPageUrl: outcome.productPageUrl ?? proof.productPageUrl ?? line.manufacturerEnrichment?.productPageUrl ?? null,
      });
      scratchpad.recordPeer(upgradedLine);
      const reason: CrossFixtureRetryReason = {
        tag,
        strategy: "reflection",
        templateUsed: `configurator → ${outcome.selectionsApplied}/${outcome.groupsDetected} groups applied`,
        candidatesTried: [...outcome.capturedUrls, fetched.finalUrl],
        hit: fetched.finalUrl,
        outcome: "saved_spec_sheet",
      };
      attempted.push(reason);
      upgraded++;
      out.push({
        index,
        line: {
          ...upgradedLine,
          manufacturerEnrichment: attachPeerTemplateNote(
            upgradedLine.manufacturerEnrichment,
            reason
          ),
        },
      });
    } catch {
      attempted.push({
        tag,
        strategy: "reflection",
        templateUsed: "configurator (proof capture failed)",
        candidatesTried: [...outcome.capturedUrls, fetched.finalUrl],
        outcome: "no_hit",
      });
      const e = line.manufacturerEnrichment;
      if (e) {
        const reasonText = `Configurator captured spec PDF at ${fetched.finalUrl}, but proof processing failed — URL saved for manual review.`;
        out.push({
          index,
          line: {
            ...line,
            manufacturerEnrichment: {
              ...e,
              specSheetUrl: fetched.finalUrl,
              productPageUrl: outcome.productPageUrl ?? e.productPageUrl ?? null,
              status: "low_confidence",
              notes: [e.notes, reasonText].filter(Boolean).join(" — ").slice(0, 500),
            },
          },
        });
      } else {
        out.push({ index, line });
      }
    }
  }

  return {
    fixtures: out,
    summary: { brandKey: scratchpad.brandKey, attempted, upgraded },
  };
}
