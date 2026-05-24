/**
 * Cross-fixture reasoning: applied AFTER the first per-brand enrichment pass.
 *
 * Phase A — peer-URL-template retry: for each fixture in the brand that didn't
 *   find a spec sheet or product page, infer a URL template from successful
 *   peers in the same brand, materialize candidate URLs by substituting the
 *   failed fixture's slug, then verify each candidate via direct fetch +
 *   PDF/HTML content sniffing.
 *
 * The orchestrator wires Phases B/C/D into the same scratchpad-driven loop.
 */

import {
  BrandScratchpad,
  type BrandPeer,
} from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  modelFamilyFromSchedule,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  buildCandidateSlugs,
  formatUrlTemplate,
  materializeUrlTemplate,
  type UrlTemplate,
} from "@/lib/services/fixtureManufacturerUrlTemplate.service";
import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import { fetchedDocumentGroundsLine } from "@/lib/services/fixtureManufacturerCatalogGroundingFetch.service";
import { needsManufacturerDocumentCompletion } from "@/lib/services/fixtureManufacturerCompletion.service";
import { applyManufacturerEnrichmentToLine } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import {
  collectScheduleExtraFieldKeys,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import { openAiFixtureManufacturerSearchSchema } from "@/schemas/fixtureManufacturerEnrichment";
import {
  type FixtureManufacturerEnrichment,
  type OfficialManufacturerSite,
  type OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

const MAX_CANDIDATES_PER_FIXTURE = 6;
const PEER_TEMPLATE_RETRY_VERSION = 1;

export type CrossFixtureRetryReason = {
  tag: string;
  strategy: "peer_template" | "sitemap" | "reflection";
  templateUsed?: string;
  candidatesTried: string[];
  hit?: string;
  outcome:
    | "no_peer_template"
    | "no_candidates"
    | "no_hit"
    | "saved_spec_sheet"
    | "saved_product_page";
};

export type CrossFixtureResult = {
  line: FixtureScheduleLineDraft;
  reason: CrossFixtureRetryReason;
};

/** True when the row could meaningfully benefit from cross-fixture rescue. */
export function needsCrossFixtureRescue(line: FixtureScheduleLineDraft): boolean {
  return needsManufacturerDocumentCompletion(line);
}

export { urlsFailedVerification } from "@/lib/services/fixtureManufacturerCompletion.service";

/** Pick a sibling fixture with the same catalog family (e.g. OPM4) and OEM URLs. */
export function findSameModelFamilyPeer(
  line: FixtureScheduleLineDraft,
  peers: readonly BrandPeer[]
): BrandPeer | null {
  const tag = line.tag.trim();
  const family = modelFamilyFromSchedule(scheduleModelNumber(line));
  if (!family) return null;

  const matches = peers.filter(
    (peer) =>
      peer.tag !== tag &&
      modelFamilyFromSchedule(peer.model) === family &&
      Boolean(peer.productPageUrl?.trim() || peer.specSheetUrl?.trim())
  );
  if (matches.length === 0) return null;

  return (
    matches.find((peer) => peer.status === "verified" && peer.specSheetUrl?.trim()) ??
    matches.find((peer) => peer.specSheetUrl?.trim()) ??
    matches.find((peer) => peer.productPageUrl?.trim()) ??
    null
  );
}

/** Reuse OEM URLs from a same-family sibling (one verified peer is enough). */
export async function rescueFromSameModelFamilyPeer(input: {
  line: FixtureScheduleLineDraft;
  scratchpad: BrandScratchpad;
  site: OfficialManufacturerSite | undefined;
  scheduleExtraFieldKeys: readonly string[];
}): Promise<CrossFixtureResult | null> {
  const { line, scratchpad, site, scheduleExtraFieldKeys } = input;
  const tag = line.tag.trim();
  const peer = findSameModelFamilyPeer(line, scratchpad.getPeers());
  if (!peer) return null;

  const family = modelFamilyFromSchedule(scheduleModelNumber(line)) ?? "family";
  const productPageUrl = peer.productPageUrl?.trim() || null;
  const specSheetUrl = peer.specSheetUrl?.trim() || null;
  const candidatesTried = [productPageUrl, specSheetUrl].filter(Boolean) as string[];

  const search = syntheticSearchForUrl({
    productPageUrl,
    specSheetUrl,
    officialDomain: site?.officialDomain ?? scratchpad.officialDomain,
  });
  search.notes = `Same catalog family (${family}) as sibling ${peer.tag} — reused OEM links.`;

  try {
    const proof = await captureManufacturerProof(line, search, site, {
      scheduleExtraFieldKeys,
    });
    const upgraded = applyManufacturerEnrichmentToLine(line, proof);
    scratchpad.recordPeer(upgraded);

    if (!needsCrossFixtureRescue(upgraded)) {
      return {
        line: upgraded,
        reason: {
          tag,
          strategy: "peer_template",
          templateUsed: `same_family(${family})←${peer.tag}`,
          candidatesTried,
          hit: specSheetUrl ?? productPageUrl ?? undefined,
          outcome: specSheetUrl ? "saved_spec_sheet" : "saved_product_page",
        },
      };
    }

    return {
      line: upgraded,
      reason: {
        tag,
        strategy: "peer_template",
        templateUsed: `same_family(${family})←${peer.tag}`,
        candidatesTried,
        outcome: "no_hit",
      },
    };
  } catch {
    return {
      line,
      reason: {
        tag,
        strategy: "peer_template",
        templateUsed: `same_family(${family})←${peer.tag}`,
        candidatesTried,
        outcome: "no_hit",
      },
    };
  }
}

/** Try peer-template-based URL retry for one fixture. */
export async function rescueFromPeerTemplate(input: {
  line: FixtureScheduleLineDraft;
  scratchpad: BrandScratchpad;
  site: OfficialManufacturerSite | undefined;
  scheduleExtraFieldKeys: readonly string[];
}): Promise<CrossFixtureResult> {
  const { line, scratchpad, site, scheduleExtraFieldKeys } = input;
  const tag = line.tag.trim();

  const allowedDomains = site?.allowedDomains ?? [];

  // Prefer spec template; fall back to product template (since the proof
  // capture's HTML branch will run discovery again on the product page).
  const specTemplate = scratchpad.getSpecSheetTemplate();
  const productTemplate = scratchpad.getProductPageTemplate();

  const candidates: { url: string; kind: "spec" | "product"; template: UrlTemplate }[] = [];
  const seen = new Set<string>();

  const addFromTemplate = (template: UrlTemplate | null, kind: "spec" | "product") => {
    if (!template) return;
    const fixture = {
      productName: scheduleProductName(line),
      model: scheduleModelNumber(line),
      manufacturer: line.manufacturer,
    };
    for (const url of materializeUrlTemplate(template, fixture)) {
      if (seen.has(url)) continue;
      if (scratchpad.wasAttempted(url)) continue;
      const host = hostnameFromUrl(url);
      if (!host) continue;
      if (allowedDomains.length > 0 && !isAllowedManufacturerHost(host, allowedDomains)) {
        continue;
      }
      seen.add(url);
      candidates.push({ url, kind, template });
      if (candidates.length >= MAX_CANDIDATES_PER_FIXTURE) return;
    }
  };

  addFromTemplate(specTemplate, "spec");
  addFromTemplate(productTemplate, "product");

  const noPeer: CrossFixtureRetryReason = {
    tag,
    strategy: "peer_template",
    candidatesTried: [],
    outcome: "no_peer_template",
  };

  if (!specTemplate && !productTemplate) {
    return { line, reason: noPeer };
  }

  if (candidates.length === 0) {
    return {
      line,
      reason: { ...noPeer, outcome: "no_candidates" },
    };
  }

  const triedUrls: string[] = [];
  const templateLabel = formatUrlTemplate(specTemplate ?? productTemplate!);

  // Quick HEAD/GET each candidate; first one that resolves to a PDF (spec) or
  // an HTML page on the brand site (product) wins. We piggyback on the existing
  // captureManufacturerProof to do full proof capture once a candidate sticks.
  for (const candidate of candidates) {
    triedUrls.push(candidate.url);
    scratchpad.markAttempted(candidate.url);

    const fetched = await fetchDocumentWithCap(candidate.url);
    if (fetched.kind === "error" || fetched.kind === "blocked") continue;

    if (fetched.kind === "pdf" || fetched.kind === "html") {
      const grounded = await fetchedDocumentGroundsLine({
        line,
        resolvedModel: line.manufacturerEnrichment?.resolvedModel,
        fetched,
      });
      if (!grounded) continue;
    }

    if (fetched.kind === "pdf") {
      // Spec sheet hit — build a synthetic search and run full proof capture
      // with this URL pinned so we get extracted specs, image, etc.
      const search = syntheticSearchForUrl({
        productPageUrl: line.manufacturerEnrichment?.productPageUrl ?? null,
        specSheetUrl: fetched.finalUrl,
        officialDomain: site?.officialDomain ?? scratchpad.officialDomain,
      });
      try {
        const proof = await captureManufacturerProof(line, search, site, {
          scheduleExtraFieldKeys,
        });
        const upgraded = applyManufacturerEnrichmentToLine(line, proof);
        scratchpad.recordPeer(upgraded);
        return {
          line: upgraded,
          reason: {
            tag,
            strategy: "peer_template",
            templateUsed: templateLabel,
            candidatesTried: triedUrls,
            hit: fetched.finalUrl,
            outcome: "saved_spec_sheet",
          },
        };
      } catch {
        /* try next candidate */
      }
    } else {
      // HTML — re-run proof when we still need a spec sheet, even if product URL exists.
      const current = line.manufacturerEnrichment;
      const hasSpec = Boolean(current?.specSheetUrl?.trim());
      if (current?.productPageUrl?.trim() && hasSpec) continue;
      const search = syntheticSearchForUrl({
        productPageUrl: fetched.finalUrl,
        specSheetUrl: current?.specSheetUrl ?? null,
        officialDomain: site?.officialDomain ?? scratchpad.officialDomain,
      });
      try {
        const proof = await captureManufacturerProof(line, search, site, {
          scheduleExtraFieldKeys,
        });
        const upgraded = applyManufacturerEnrichmentToLine(line, proof);
        scratchpad.recordPeer(upgraded);
        const savedSpec = Boolean(upgraded.manufacturerEnrichment?.specSheetUrl?.trim());
        return {
          line: upgraded,
          reason: {
            tag,
            strategy: "peer_template",
            templateUsed: templateLabel,
            candidatesTried: triedUrls,
            hit: fetched.finalUrl,
            outcome: savedSpec ? "saved_spec_sheet" : "saved_product_page",
          },
        };
      } catch {
        /* try next candidate */
      }
    }
  }

  return {
    line,
    reason: {
      tag,
      strategy: "peer_template",
      templateUsed: templateLabel,
      candidatesTried: triedUrls,
      outcome: "no_hit",
    },
  };
}

function syntheticSearchForUrl(input: {
  productPageUrl: string | null;
  specSheetUrl: string | null;
  officialDomain: string | null;
}): OpenAiFixtureManufacturerSearch {
  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: input.officialDomain ?? null,
    productPageUrl: safeHttpsUrl(input.productPageUrl),
    specSheetUrl: safeHttpsUrl(input.specSheetUrl),
    productImageUrl: null,
    confidence: 0.9,
    modelMatchOnPage: false,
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
    notes: `Cross-fixture peer-template retry (v${PEER_TEMPLATE_RETRY_VERSION}).`,
    rejectionReason: null,
  });
}

/** Hydrate the scratchpad with peers from already-completed first-pass results. */
export function seedScratchpadFromResults(
  scratchpad: BrandScratchpad,
  lines: FixtureScheduleLineDraft[]
): void {
  for (const line of lines) {
    scratchpad.recordPeer(line);
    const e = line.manufacturerEnrichment;
    scratchpad.markAttempted(e?.productPageUrl ?? undefined);
    scratchpad.markAttempted(e?.specSheetUrl ?? undefined);
  }
}

export type BrandRescueSummary = {
  brandKey: string;
  attempted: CrossFixtureRetryReason[];
  upgraded: number;
};

/** Run Phase A rescue for every needy fixture in a brand batch. */
export async function runPeerTemplateRescue(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandRescueSummary;
}> {
  const { scratchpad, site, shouldAbort } = input;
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

    if (!needsCrossFixtureRescue(line)) {
      out.push({ index, line });
      continue;
    }

    const familyResult = await rescueFromSameModelFamilyPeer({
      line,
      scratchpad,
      site,
      scheduleExtraFieldKeys,
    });
    if (familyResult) {
      attempted.push(familyResult.reason);
      if (
        familyResult.reason.outcome === "saved_spec_sheet" ||
        familyResult.reason.outcome === "saved_product_page"
      ) {
        upgraded++;
      }
      if (!needsCrossFixtureRescue(familyResult.line)) {
        out.push({ index, line: familyResult.line });
        continue;
      }
    }

    const result = await rescueFromPeerTemplate({
      line,
      scratchpad,
      site,
      scheduleExtraFieldKeys,
    });
    attempted.push(result.reason);
    if (
      result.reason.outcome === "saved_spec_sheet" ||
      result.reason.outcome === "saved_product_page"
    ) {
      upgraded++;
    }
    out.push({ index, line: result.line });
  }

  return {
    fixtures: out,
    summary: {
      brandKey: scratchpad.brandKey,
      attempted,
      upgraded,
    },
  };
}

/** Attach a one-line peer-template note to enrichment.notes for trace surface. */
export function attachPeerTemplateNote(
  enrichment: FixtureManufacturerEnrichment | undefined,
  reason: CrossFixtureRetryReason
): FixtureManufacturerEnrichment | undefined {
  if (!enrichment) return enrichment;
  if (reason.outcome !== "saved_spec_sheet" && reason.outcome !== "saved_product_page") {
    return enrichment;
  }
  const tail = `Peer-template ${reason.outcome === "saved_spec_sheet" ? "spec sheet" : "product page"}: ${reason.templateUsed} → ${reason.hit}`;
  const notes = [enrichment.notes, tail].filter(Boolean).join(" — ");
  return { ...enrichment, notes: notes.slice(0, 500) };
}

/** Shape used by the legacy peer-array helpers in tests. */
export function peerCountForUrl(peers: readonly BrandPeer[], kind: "product" | "spec"): number {
  return peers.filter((p) =>
    kind === "product" ? p.productPageUrl?.trim() : p.specSheetUrl?.trim()
  ).length;
}
