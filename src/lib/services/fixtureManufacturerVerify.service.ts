/**
 * Phase D — chain-of-verification on already-"verified" rows.
 *
 * For each verified fixture in the brand batch, run 2–3 deterministic
 * checks that should hold IF the saved manufacturer enrichment really matches
 * the schedule's tag/model/product. Any check that fails demotes the row to
 * `low_confidence` and adds a verification issue surfaced in the UI.
 *
 * Checks (all deterministic, no extra fetch — uses proof-page text already
 * captured during the initial enrichment when available, falls back to the
 * URL string alone):
 *
 *   1. **Model on document** — the schedule's model (or a meaningful variant)
 *      must appear in either the product URL path, the spec sheet URL path,
 *      or the saved proof text.
 *   2. **Product name token overlap** — at least one ≥4-char token from the
 *      schedule's product name must appear in the URL/proof text.
 *   3. **Brand domain match** — the productPageUrl and specSheetUrl must
 *      resolve to the brand's official allowedDomains list. (Catches the
 *      "wrong fixture's URL was reused" case.)
 *
 * Pure data + I/O-free aside from reading the optional proof-page stored file.
 */

import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type {
  FixtureManufacturerEnrichment,
  OfficialManufacturerSite,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  catalogDocumentGroundsFixture,
} from "@/lib/services/fixtureManufacturerCatalogGrounding.service";
import {
  hostnameFromUrl,
  inferModelMatchFromText,
  isAllowedManufacturerHost,
  isExactCatalogOnManufacturerDocument,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { loadStoredFileForDownload } from "@/lib/services/stored-file.service";
import { fixtureManufacturerEnrichmentSchema } from "@/schemas/fixtureManufacturerEnrichment";
import { MODEL_CONFIG_INCOMPLETE_THRESHOLD } from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";

export type VerifyDemotion = {
  tag: string;
  demoted: boolean;
  reasons: string[];
};

const PRODUCT_TOKEN_MIN_LEN = 4;
const MAX_PROOF_BYTES_FOR_CHECK = 200_000;

type CheckContext = {
  tag: string;
  model: string;
  resolvedModel: string | null;
  modelMatchOnPage: boolean;
  productName: string;
  productPageUrl: string;
  specSheetUrl: string;
  allowedDomains: readonly string[];
  proofText: string;
};

function productNameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= PRODUCT_TOKEN_MIN_LEN);
}

function checkModelOnDocument(ctx: CheckContext): { ok: boolean; reason?: string } {
  if (!ctx.model && !ctx.resolvedModel) return { ok: true };
  if (
    catalogDocumentGroundsFixture({
      scheduleModel: ctx.model,
      resolvedModel: ctx.resolvedModel,
      urls: [ctx.productPageUrl, ctx.specSheetUrl],
      textSources: [ctx.proofText],
    })
  ) {
    return { ok: true };
  }
  if (
    ctx.model &&
    isExactCatalogOnManufacturerDocument(
      ctx.model,
      ctx.productPageUrl,
      ctx.specSheetUrl,
      ctx.proofText
    )
  ) {
    return { ok: true };
  }
  if (
    ctx.model &&
    inferModelMatchFromText(ctx.model, ctx.productPageUrl, ctx.specSheetUrl, ctx.proofText)
  ) {
    return { ok: true };
  }
  const label = ctx.resolvedModel?.trim() || ctx.model;
  return {
    ok: false,
    reason: `Schedule model "${label}" not found on saved manufacturer URL or proof text.`,
  };
}

function checkProductNameOverlap(ctx: CheckContext): { ok: boolean; reason?: string } {
  if (!ctx.productName) return { ok: true };
  if (ctx.modelMatchOnPage && ctx.specSheetUrl.trim()) return { ok: true };
  const tokens = productNameTokens(ctx.productName);
  if (tokens.length === 0) return { ok: true };

  const hay = `${ctx.productPageUrl} ${ctx.specSheetUrl} ${ctx.proofText}`.toLowerCase();
  const hits = tokens.filter((t) => hay.includes(t));
  if (hits.length === 0) {
    return {
      ok: false,
      reason: `Schedule product name "${ctx.productName}" has no token overlap with manufacturer URL or proof.`,
    };
  }
  return { ok: true };
}

function checkBrandDomain(ctx: CheckContext): { ok: boolean; reason?: string } {
  if (ctx.allowedDomains.length === 0) return { ok: true };
  for (const url of [ctx.productPageUrl, ctx.specSheetUrl]) {
    if (!url.trim()) continue;
    const host = hostnameFromUrl(url);
    if (!host) {
      return { ok: false, reason: `Saved URL is malformed: ${url.slice(0, 80)}.` };
    }
    if (!isAllowedManufacturerHost(host, ctx.allowedDomains)) {
      return {
        ok: false,
        reason: `Saved URL host "${host}" is not on the brand's official domain.`,
      };
    }
  }
  return { ok: true };
}

async function loadProofText(enrichment: FixtureManufacturerEnrichment): Promise<string> {
  const id = enrichment.proofPageStoredFileId?.trim();
  if (!id) return "";
  try {
    const file = await loadStoredFileForDownload(id);
    if (!file?.bytes) return "";
    const bytes = file.bytes.subarray(0, MAX_PROOF_BYTES_FOR_CHECK);
    return bytes.toString("utf8");
  } catch {
    return "";
  }
}

function shouldSkipConfigurableDemotion(
  enrichment: FixtureManufacturerEnrichment
): boolean {
  const completeness = enrichment.modelConfigurationCompleteness;
  if (
    typeof completeness === "number" &&
    completeness >= MODEL_CONFIG_INCOMPLETE_THRESHOLD
  ) {
    return true;
  }
  if (enrichment.proofGuideImageStoredFileIds?.length) return true;
  return false;
}

function runChecks(ctx: CheckContext, skipModelChecks: boolean): string[] {
  const failures: string[] = [];
  const checks = skipModelChecks
    ? [checkBrandDomain]
    : [checkBrandDomain, checkModelOnDocument, checkProductNameOverlap];
  for (const check of checks) {
    const r = check(ctx);
    if (!r.ok && r.reason) failures.push(r.reason);
  }
  return failures;
}

function demoteEnrichment(
  enrichment: FixtureManufacturerEnrichment,
  reasons: string[]
): FixtureManufacturerEnrichment {
  const issues = [
    ...(enrichment.verificationIssues ?? []),
    ...reasons.map((r) => `Cross-check failed: ${r}`),
  ].slice(0, 8);
  const next: FixtureManufacturerEnrichment = {
    ...enrichment,
    status: "low_confidence",
    confidence: Math.min(enrichment.confidence, 0.6),
    verificationIssues: issues,
    notes: enrichment.notes
      ? `${enrichment.notes} — Cross-check demoted to low_confidence.`.slice(0, 500)
      : "Cross-check demoted to low_confidence — see verification issues.",
  };
  const parsed = fixtureManufacturerEnrichmentSchema.safeParse(next);
  return parsed.success ? parsed.data : enrichment;
}

export async function runVerificationChecks(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  demotions: VerifyDemotion[];
}> {
  const { scratchpad, site, shouldAbort } = input;
  void scratchpad;
  const allowedDomains = site?.allowedDomains ?? (site?.officialDomain ? [site.officialDomain] : []);

  const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
  const demotions: VerifyDemotion[] = [];

  for (const { index, line } of input.fixtures) {
    if (await shouldAbort?.()) {
      out.push({ index, line });
      continue;
    }
    const e = line.manufacturerEnrichment;
    if (!e || e.status !== "verified") {
      out.push({ index, line });
      continue;
    }

    const proofText = await loadProofText(e);
    const ctx: CheckContext = {
      tag: line.tag.trim(),
      model: scheduleModelNumber(line) ?? "",
      resolvedModel: e.resolvedModel?.trim() ?? null,
      modelMatchOnPage: Boolean(e.modelMatchOnPage),
      productName: scheduleProductName(line) ?? "",
      productPageUrl: e.productPageUrl?.trim() ?? "",
      specSheetUrl: e.specSheetUrl?.trim() ?? "",
      allowedDomains,
      proofText,
    };

    const skipModelChecks = shouldSkipConfigurableDemotion(e);
    const failures = runChecks(ctx, skipModelChecks);
    if (failures.length === 0) {
      demotions.push({ tag: ctx.tag, demoted: false, reasons: [] });
      out.push({ index, line });
      continue;
    }

    demotions.push({ tag: ctx.tag, demoted: true, reasons: failures });
    out.push({
      index,
      line: { ...line, manufacturerEnrichment: demoteEnrichment(e, failures) },
    });
  }

  return { fixtures: out, demotions };
}

/** Exposed for tests — pure synchronous variant that doesn't load proof file. */
export function runVerificationChecksSync(input: {
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  proofTextByTag?: Record<string, string>;
}): {
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  demotions: VerifyDemotion[];
} {
  const allowedDomains = input.site?.allowedDomains ?? (input.site?.officialDomain ? [input.site.officialDomain] : []);
  const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
  const demotions: VerifyDemotion[] = [];
  for (const { index, line } of input.fixtures) {
    const e = line.manufacturerEnrichment;
    if (!e || e.status !== "verified") {
      out.push({ index, line });
      continue;
    }
    const ctx: CheckContext = {
      tag: line.tag.trim(),
      model: scheduleModelNumber(line) ?? "",
      resolvedModel: e.resolvedModel?.trim() ?? null,
      modelMatchOnPage: Boolean(e.modelMatchOnPage),
      productName: scheduleProductName(line) ?? "",
      productPageUrl: e.productPageUrl?.trim() ?? "",
      specSheetUrl: e.specSheetUrl?.trim() ?? "",
      allowedDomains,
      proofText: input.proofTextByTag?.[line.tag.trim().toUpperCase()] ?? "",
    };
    const skipModelChecks = shouldSkipConfigurableDemotion(e);
    const failures = runChecks(ctx, skipModelChecks);
    if (failures.length === 0) {
      demotions.push({ tag: ctx.tag, demoted: false, reasons: [] });
      out.push({ index, line });
    } else {
      demotions.push({ tag: ctx.tag, demoted: true, reasons: failures });
      out.push({
        index,
        line: { ...line, manufacturerEnrichment: demoteEnrichment(e, failures) },
      });
    }
  }
  return { fixtures: out, demotions };
}
