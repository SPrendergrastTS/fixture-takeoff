/**
 * Single entry point that runs the cross-fixture reasoning pipeline for a brand
 * batch AFTER the first per-fixture enrichment pass has completed.
 *
 * Pipeline:
 *   A. Peer-URL-template retry           (fixtureManufacturerCrossFixture.service)
 *   B. Brand sitemap / product index     (fixtureManufacturerBrandSitemap.service)
 *   C. LLM reflection over peers+fails   (fixtureManufacturerReflection.service)
 *   D. Chain-of-verification             (fixtureManufacturerVerify.service)
 *
 * Each phase is no-ops cleanly when not applicable (no peers, no sitemap, no
 * API key, no verified rows), so the orchestrator is safe to call on every
 * brand batch regardless of state.
 */

import {
  attachPeerTemplateNote,
  runPeerTemplateRescue,
  seedScratchpadFromResults,
  type BrandRescueSummary,
  type CrossFixtureRetryReason,
} from "@/lib/services/fixtureManufacturerCrossFixture.service";
import {
  runBrandSitemapRescue,
} from "@/lib/services/fixtureManufacturerBrandSitemap.service";
import {
  runBrandReflection,
} from "@/lib/services/fixtureManufacturerReflection.service";
import {
  runLlmBrowseRescue,
  runHeadlessBrowseRescue,
} from "@/lib/services/fixtureManufacturerSpecDiscovery.service";
import {
  runConfiguratorRescue,
} from "@/lib/services/fixtureManufacturerConfiguratorRescue.service";
import {
  runVerificationChecks,
} from "@/lib/services/fixtureManufacturerVerify.service";
import {
  BrandScratchpad,
  BrandScratchpadPool,
} from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import {
  reconcileManufacturerEnrichmentStatus,
} from "@/lib/services/fixtureManufacturerCompletion.service";
import { shouldRunRescuePhase } from "@/lib/services/procurementAgent/escalationLadder";
import { needsManufacturerDocumentCompletion } from "@/lib/services/fixtureManufacturerCompletion.service";
import { normalizeManufacturerKey } from "@/lib/services/fixtureManufacturerWeb.service";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";

export type BrandCrossFixtureSummary = {
  brandKey: string;
  phaseA: BrandRescueSummary | null;
  phaseB: BrandRescueSummary | null;
  phaseC: BrandRescueSummary | null;
  /** Phase E — LLM-search browses bot-protected product pages. */
  phaseE: BrandRescueSummary | null;
  /** Phase F — headless Chromium renders JS-rendered Downloads sections. */
  phaseF: BrandRescueSummary | null;
  /** Phase G — configurator-aware: maps schedule → page attrs, captures variant PDF. */
  phaseG: BrandRescueSummary | null;
  phaseD: { tag: string; demoted: boolean; reasons: string[] }[];
  totalUpgraded: number;
};

/** Run all cross-fixture phases for one brand's batch results in sequence. */
export async function runBrandCrossFixturePhases(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  organizationId?: string | null;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandCrossFixtureSummary;
}> {
  const { scratchpad, site, organizationId, shouldAbort } = input;

  // Hydrate scratchpad with first-pass winners + already-tried URLs so peer
  // template retries don't loop on duds.
  seedScratchpadFromResults(scratchpad, input.fixtures.map((f) => f.line));

  if (!input.fixtures.some((f) => needsManufacturerDocumentCompletion(f.line))) {
    return {
      fixtures: input.fixtures,
      summary: emptyCrossFixtureSummary(scratchpad.brandKey),
    };
  }

  /* ---- Phase A: peer URL template -------------------------------------- */
  const a = shouldRunRescuePhase(scratchpad, "A")
    ? await runPeerTemplateRescue({
        scratchpad,
        fixtures: input.fixtures,
        site,
        shouldAbort,
      })
    : { fixtures: input.fixtures, summary: null };
  scratchpad.markProcurementActionAttempted("peer_url_template");
  // Note: rescue helper handles its own note-attachment via attachPeerTemplateNote
  // when results are saved (called inline below for any upgrades).
  const afterA = decorateWithReason(a.fixtures, a.summary);

  /* ---- Phase B: brand sitemap / product index -------------------------- */
  const b = shouldRunRescuePhase(scratchpad, "B")
    ? await runBrandSitemapRescue({
        scratchpad,
        fixtures: afterA,
        site,
        shouldAbort,
      })
    : { fixtures: afterA, summary: null };
  scratchpad.markProcurementActionAttempted("sitemap_lookup");
  const afterB = b.fixtures;

  /* ---- Phase C: LLM reflection on failures vs peers -------------------- */
  const needsReflection = afterB.some((f) => needsManufacturerDocumentCompletion(f.line));
  const c = needsReflection
    ? await runBrandReflection({
        scratchpad,
        fixtures: afterB,
        site,
        organizationId,
        shouldAbort,
      })
    : { fixtures: afterB, summary: null };
  const afterC = c.fixtures;

  const needyAfterC = afterC.filter((f) => needsManufacturerDocumentCompletion(f.line));

  /* ---- Phase E: LLM-search-driven discovery for blocked pages ----------
   * Uses OpenAI's web_search tool to find spec PDFs via site-restricted
   * queries. Works when the PDF URL exists in search engine indexes.   */
  const e =
    needyAfterC.length > 0 && shouldRunRescuePhase(scratchpad, "E")
      ? await runLlmBrowseRescue({
          scratchpad,
          fixtures: needyAfterC,
          site,
          shouldAbort,
        })
      : { fixtures: afterC, summary: null };
  scratchpad.markProcurementActionAttempted("llm_indexed_pdf_search");
  const afterE = mergeFixtureResults(afterC, e.fixtures);

  /* ---- Phase G: configurator-aware spec capture ------------------------ */
  const needyAfterE = afterE.filter((f) => needsManufacturerDocumentCompletion(f.line));
  const g =
    needyAfterE.length > 0 && shouldRunRescuePhase(scratchpad, "G")
      ? await runConfiguratorRescue({
          scratchpad,
          fixtures: needyAfterE,
          site,
          shouldAbort,
        })
      : { fixtures: afterE, summary: null };
  scratchpad.markProcurementActionAttempted("configurator_pdf");
  const afterG = mergeFixtureResults(afterE, g.fixtures);

  /* ---- Phase F: headless Chromium rendering --------------------------- */
  const needyAfterG = afterG.filter((f) => needsManufacturerDocumentCompletion(f.line));
  const f =
    needyAfterG.length > 0 && shouldRunRescuePhase(scratchpad, "F")
      ? await runHeadlessBrowseRescue({
          scratchpad,
          fixtures: needyAfterG,
          site,
          shouldAbort,
        })
      : { fixtures: afterG, summary: null };
  scratchpad.markProcurementActionAttempted("headless_spec_browse");
  const afterF = mergeFixtureResults(afterG, f.fixtures);

  const reconciled = afterF.map(({ index, line }) => ({
    index,
    line: {
      ...line,
      manufacturerEnrichment: line.manufacturerEnrichment
        ? reconcileManufacturerEnrichmentStatus(line.manufacturerEnrichment)
        : line.manufacturerEnrichment,
    },
  }));

  /* ---- Phase D: chain-of-verification on verified rows ----------------- */
  const d = await runVerificationChecks({
    scratchpad,
    fixtures: reconciled,
    site,
    shouldAbort,
  });

  const totalUpgraded =
    (a.summary?.upgraded ?? 0) +
    (b.summary?.upgraded ?? 0) +
    (c.summary?.upgraded ?? 0) +
    (e.summary?.upgraded ?? 0) +
    (f.summary?.upgraded ?? 0) +
    (g.summary?.upgraded ?? 0);

  return {
    fixtures: d.fixtures,
    summary: {
      brandKey: scratchpad.brandKey,
      phaseA: a.summary,
      phaseB: b.summary,
      phaseC: c.summary,
      phaseE: e.summary,
      phaseF: f.summary,
      phaseG: g.summary,
      phaseD: d.demotions,
      totalUpgraded,
    },
  };
}

function mergeFixtureResults(
  all: { index: number; line: FixtureScheduleLineDraft }[],
  updated: { index: number; line: FixtureScheduleLineDraft }[]
): { index: number; line: FixtureScheduleLineDraft }[] {
  const byIndex = new Map(updated.map((f) => [f.index, f] as const));
  return all.map((f) => byIndex.get(f.index) ?? f);
}

function emptyCrossFixtureSummary(brandKey: string): BrandCrossFixtureSummary {
  return {
    brandKey,
    phaseA: null,
    phaseB: null,
    phaseC: null,
    phaseE: null,
    phaseF: null,
    phaseG: null,
    phaseD: [],
    totalUpgraded: 0,
  };
}

function decorateWithReason(
  fixtures: { index: number; line: FixtureScheduleLineDraft }[],
  summary: BrandRescueSummary | null
): { index: number; line: FixtureScheduleLineDraft }[] {
  if (!summary) return fixtures;
  const byTag = new Map(summary.attempted.map((r) => [r.tag, r] as const));
  return fixtures.map((f) => {
    const reason = byTag.get(f.line.tag);
    if (!reason) return f;
    const updated = attachPeerTemplateNote(f.line.manufacturerEnrichment, reason);
    if (updated === f.line.manufacturerEnrichment) return f;
    return {
      index: f.index,
      line: { ...f.line, manufacturerEnrichment: updated },
    };
  });
}

export type SingleFixtureRescueResult = {
  line: FixtureScheduleLineDraft;
  summary: BrandCrossFixtureSummary;
  /** Human-readable single-line explanation of what cross-fixture tried. */
  diagnostic: string;
};

/**
 * Cross-fixture rescue entry point for single-fixture flows (Retry lookup,
 * standalone reprocess). Seeds the scratchpad with peers from the SAME brand
 * already in the run's preview, then runs Phases A→D for just the target line.
 *
 * Returns the (possibly upgraded) line along with a structured summary AND a
 * one-line diagnostic suitable for surfacing in `manufacturerEnrichment.notes`
 * so the user always sees *why* a retry didn't find anything.
 */
export async function runCrossFixtureRescueForSingleFixture(input: {
  line: FixtureScheduleLineDraft;
  peerLines: ReadonlyArray<FixtureScheduleLineDraft>;
  site: OfficialManufacturerSite | undefined;
  organizationId?: string | null;
}): Promise<SingleFixtureRescueResult> {
  const { line, peerLines, site, organizationId } = input;
  const manufacturer = line.manufacturer?.trim();
  if (!manufacturer) {
    return {
      line,
      summary: emptySummary(""),
      diagnostic: "Cross-fixture: skipped (no manufacturer on row).",
    };
  }

  const brandKey = normalizeManufacturerKey(manufacturer);
  const sameBrand = peerLines.filter(
    (l) =>
      l.tag.trim().toUpperCase() !== line.tag.trim().toUpperCase() &&
      l.manufacturer?.trim() &&
      normalizeManufacturerKey(l.manufacturer.trim()) === brandKey
  );

  const pool = new BrandScratchpadPool();
  const scratchpad = pool.getOrCreate({
    manufacturer,
    officialDomain: site?.officialDomain ?? null,
  });
  // Seed with peer enrichments BEFORE running phases so peer templates exist.
  for (const peer of sameBrand) {
    scratchpad.recordPeer(peer);
    const e = peer.manufacturerEnrichment;
    scratchpad.markAttempted(e?.productPageUrl ?? undefined);
    scratchpad.markAttempted(e?.specSheetUrl ?? undefined);
  }

  const fixtures = [{ index: 0, line }];
  const { fixtures: out, summary } = await runBrandCrossFixturePhases({
    scratchpad,
    fixtures,
    site,
    organizationId,
  });

  const upgradedLine = out[0]?.line ?? line;
  const diagnostic = describeRescueOutcome(summary, sameBrand.length);
  return { line: upgradedLine, summary, diagnostic };
}

function emptySummary(brandKey: string): BrandCrossFixtureSummary {
  return {
    brandKey,
    phaseA: null,
    phaseB: null,
    phaseC: null,
    phaseE: null,
    phaseF: null,
    phaseG: null,
    phaseD: [],
    totalUpgraded: 0,
  };
}

function strategyLabel(strategy: string, templateUsed?: string): string {
  if (templateUsed?.startsWith("configurator")) return "headless Chromium configurator";
  if (templateUsed?.startsWith("headless_browse")) return "headless Chromium";
  if (templateUsed?.startsWith("llm_browse") || templateUsed?.startsWith("llm_search")) {
    return "LLM web search";
  }
  if (strategy === "peer_template") return "peer URL template";
  if (strategy === "sitemap") return "brand sitemap";
  return "GPT reflection";
}

function describeRescueOutcome(
  summary: BrandCrossFixtureSummary,
  peerCount: number
): string {
  if (summary.totalUpgraded > 0) {
    const phase =
      summary.phaseA?.upgraded
        ? "peer URL template"
        : summary.phaseB?.upgraded
          ? "brand sitemap"
          : summary.phaseE?.upgraded
            ? "LLM web search"
            : summary.phaseF?.upgraded
              ? "headless Chromium"
              : summary.phaseG?.upgraded
                ? "headless Chromium configurator"
                : "GPT reflection";
    return `Cross-fixture rescue: upgraded via ${phase} (${peerCount} sibling fixtures considered).`;
  }
  // Count REAL attempts (≥1 candidate URL actually fetched) vs no-ops.
  const partsTried: string[] = [];
  const reasonsByLabel = new Map<string, CrossFixtureRetryReason[]>();
  for (const r of [
    ...(summary.phaseA?.attempted ?? []),
    ...(summary.phaseB?.attempted ?? []),
    ...(summary.phaseC?.attempted ?? []),
    ...(summary.phaseE?.attempted ?? []),
    ...(summary.phaseF?.attempted ?? []),
    ...(summary.phaseG?.attempted ?? []),
  ]) {
    if (r.candidatesTried.length === 0) continue;
    const label = strategyLabel(r.strategy, r.templateUsed);
    const arr = reasonsByLabel.get(label) ?? [];
    arr.push(r);
    reasonsByLabel.set(label, arr);
  }
  for (const [label, reasons] of reasonsByLabel) {
    const tries = reasons.reduce((n, r) => n + r.candidatesTried.length, 0);
    partsTried.push(`${label} (${tries} URL${tries === 1 ? "" : "s"})`);
  }
  if (partsTried.length === 0) {
    return `Cross-fixture rescue: ${peerCount} sibling fixtures in run, no peer URL pattern detected or sitemap candidates found.`;
  }
  return `Cross-fixture rescue: tried ${partsTried.join(", ")} — no PDF resolved. Paste the spec sheet URL manually below.`;
}
