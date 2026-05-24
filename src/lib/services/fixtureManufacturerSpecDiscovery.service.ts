/**
 * Unified spec discovery rescue — LLM-indexed browse and headless Downloads
 * escalation with proof capture.
 */

import {
  attachPeerTemplateNote,
  urlsFailedVerification,
  type BrandRescueSummary,
  type CrossFixtureRetryReason,
} from "@/lib/services/fixtureManufacturerCrossFixture.service";
import {
  browseProductPageHeadless,
  createHeadlessBrowserSession,
  isHeadlessRescueEnabled,
} from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import { resolveSpecSheetViaLlmBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";
import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import { applyManufacturerEnrichmentToLine } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { collectScheduleExtraFieldKeys } from "@/lib/services/fixtureScheduleManufacturerGaps";
import {
  fetchDocumentWithCap,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { isOpenAiConfigured } from "@/lib/env";
import { openAiFixtureManufacturerSearchSchema } from "@/schemas/fixtureManufacturerEnrichment";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type {
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

function needsLlmBrowseRescue(line: FixtureScheduleLineDraft): boolean {
  const e = line.manufacturerEnrichment;
  if (!e) return false;
  if (e.specSheetUrl?.trim()) return false;
  return Boolean(e.productPageUrl?.trim());
}

function needsHeadlessRescue(line: FixtureScheduleLineDraft): boolean {
  const e = line.manufacturerEnrichment;
  if (!e) return false;
  if (e.specSheetUrl?.trim() && !urlsFailedVerification(e)) return false;
  return Boolean(e.productPageUrl?.trim());
}

function syntheticSearchForSpecUrl(
  specSheetUrl: string,
  officialDomain: string | null,
  note: string,
  confidence: number
): OpenAiFixtureManufacturerSearch {
  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: officialDomain ?? null,
    productPageUrl: null,
    specSheetUrl: safeHttpsUrl(specSheetUrl),
    productImageUrl: null,
    confidence,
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
    notes: note.slice(0, 240),
    rejectionReason: null,
  });
}

export async function runLlmBrowseRescue(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandRescueSummary | null;
}> {
  const { scratchpad, site, shouldAbort } = input;
  if (!isOpenAiConfigured()) return { fixtures: input.fixtures, summary: null };

  const allowedDomains = site?.allowedDomains ?? (site?.officialDomain ? [site.officialDomain] : []);
  const officialDomain = site?.officialDomain ?? scratchpad.officialDomain;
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
    if (!needsLlmBrowseRescue(line)) {
      out.push({ index, line });
      continue;
    }

    const tag = line.tag.trim();
    const productPageUrl = line.manufacturerEnrichment!.productPageUrl!;

    const resolution = await resolveSpecSheetViaLlmBrowse({
      url: productPageUrl,
      manufacturer: line.manufacturer?.trim() ?? "",
      model: scheduleModelNumber(line),
      productName: scheduleProductName(line),
      allowedDomains,
    });

    const triedUrls = resolution.attempts.map((a) => a.url);

    if (resolution.fetchOutcome !== "pdf" || !resolution.pdfFinalUrl) {
      let reasonText: string;
      if (resolution.allDownloads.length === 0) {
        reasonText =
          "LLM web search returned no spec sheet URLs for this model. Try pasting the spec PDF URL manually from the OEM's product page Downloads section.";
      } else if (resolution.attempts.length === 0) {
        reasonText = `LLM search returned ${resolution.allDownloads.length} candidate(s) but none on the manufacturer's allowed domain.`;
      } else {
        const verdicts = resolution.attempts
          .map((a) => `${a.kind}=${a.outcome}${a.blockedBy ? `(${a.blockedBy})` : ""}`)
          .join(", ");
        reasonText = `LLM search found ${resolution.allDownloads.length} candidate(s), tried ${resolution.attempts.length}: ${verdicts}. No verified PDF.`;
      }
      attempted.push({
        tag,
        strategy: "reflection",
        templateUsed: `llm_search(${resolution.allDownloads.length} candidates, ${resolution.attempts.length} verified)`,
        candidatesTried: triedUrls,
        outcome: triedUrls.length === 0 ? "no_candidates" : "no_hit",
      });
      const e = line.manufacturerEnrichment;
      if (e) {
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

    scratchpad.markAttempted(resolution.pdfFinalUrl);
    const search = syntheticSearchForSpecUrl(
      resolution.pdfFinalUrl,
      officialDomain,
      `LLM-browse: ${resolution.picked?.label ?? "Discovered via LLM-browse of product page"}`,
      0.85
    );
    try {
      const proof = await captureManufacturerProof(line, search, site, {
        scheduleExtraFieldKeys,
      });
      const upgradedLine = applyManufacturerEnrichmentToLine(line, proof);
      scratchpad.recordPeer(upgradedLine);
      const reason: CrossFixtureRetryReason = {
        tag,
        strategy: "reflection",
        templateUsed: `llm_browse → ${resolution.picked?.kind ?? "spec"} ("${resolution.picked?.label ?? ""}")`,
        candidatesTried: triedUrls,
        hit: resolution.pdfFinalUrl,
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
        templateUsed: "llm_browse (proof capture failed)",
        candidatesTried: triedUrls,
        outcome: "no_hit",
      });
      out.push({ index, line });
    }
  }

  return {
    fixtures: out,
    summary: { brandKey: scratchpad.brandKey, attempted, upgraded },
  };
}

export async function runHeadlessBrowseRescue(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandRescueSummary | null;
}> {
  const { scratchpad, site, shouldAbort } = input;

  if (!input.fixtures.some((f) => needsHeadlessRescue(f.line))) {
    return { fixtures: input.fixtures, summary: null };
  }

  if (!isHeadlessRescueEnabled()) {
    return { fixtures: input.fixtures, summary: null };
  }

  const officialDomain = site?.officialDomain ?? scratchpad.officialDomain;
  const allowedDomains = site?.allowedDomains ?? (officialDomain ? [officialDomain] : []);
  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys(
    input.fixtures.map((f) => f.line)
  );

  const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
  const attempted: CrossFixtureRetryReason[] = [];
  let upgraded = 0;

  const headlessSession = await createHeadlessBrowserSession();
  const browse = headlessSession
    ? (url: string) =>
        headlessSession.browseProductPage({
          url,
          allowedDomains,
          shouldAbort,
        })
    : (url: string) =>
        browseProductPageHeadless({ url, allowedDomains, shouldAbort });

  try {
    for (const { index, line } of input.fixtures) {
      if (await shouldAbort?.()) {
        out.push({ index, line });
        continue;
      }
      if (!needsHeadlessRescue(line)) {
        out.push({ index, line });
        continue;
      }

      const tag = line.tag.trim();
      const productPageUrl = line.manufacturerEnrichment!.productPageUrl!;

      const browseResult = await browse(productPageUrl);

    const triedUrls = browseResult.candidates.map((c) => c.url);

    if (!browseResult.pdfUrl) {
      attempted.push({
        tag,
        strategy: "reflection",
        templateUsed: `headless_browse(${browseResult.candidates.length} candidates)`,
        candidatesTried: triedUrls,
        outcome: triedUrls.length === 0 ? "no_candidates" : "no_hit",
      });
      const e = line.manufacturerEnrichment;
      if (e) {
        const reasonText = `Headless browser rendered the page; ${browseResult.reason}`;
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

    scratchpad.markAttempted(browseResult.pdfUrl);
    const fetched = await fetchDocumentWithCap(browseResult.pdfUrl);
    if (fetched.kind !== "pdf") {
      const reasonText =
        fetched.kind === "blocked"
          ? `Headless captured ${browseResult.pdfUrl}, but the URL is itself bot-protected (${fetched.provider}).`
          : `Headless captured ${browseResult.pdfUrl}, but verification returned ${fetched.kind}.`;
      attempted.push({
        tag,
        strategy: "reflection",
        templateUsed: `headless_browse(captured ${browseResult.pdfUrl})`,
        candidatesTried: [...triedUrls, browseResult.pdfUrl],
        outcome: "no_hit",
      });
      const e = line.manufacturerEnrichment;
      if (e) {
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

    const search = syntheticSearchForSpecUrl(
      fetched.finalUrl,
      officialDomain,
      `Headless-browser capture (${browseResult.candidates[0]?.label ?? "Data sheet"})`,
      0.9
    );
    try {
      const proof = await captureManufacturerProof(line, search, site, {
        scheduleExtraFieldKeys,
      });
      const upgradedLine = applyManufacturerEnrichmentToLine(line, proof);
      scratchpad.recordPeer(upgradedLine);
      const reason: CrossFixtureRetryReason = {
        tag,
        strategy: "reflection",
        templateUsed: `headless_browse → captured "${browseResult.candidates[0]?.label ?? "Data sheet"}"`,
        candidatesTried: [...triedUrls, fetched.finalUrl],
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
        templateUsed: "headless_browse (proof capture failed)",
        candidatesTried: [...triedUrls, fetched.finalUrl],
        outcome: "no_hit",
      });
      out.push({ index, line });
    }
    }
  } finally {
    await headlessSession?.dispose();
  }

  return {
    fixtures: out,
    summary: { brandKey: scratchpad.brandKey, attempted, upgraded },
  };
}
