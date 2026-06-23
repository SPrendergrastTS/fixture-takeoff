/**
 * Shared rules for when a manufacturer row is "complete" and whether rescue
 * should keep running. Keeps proof capture, rescue phases, and verification
 * aligned instead of fighting each other.
 */

import { hasFilledFieldValues } from "@/lib/services/fixtureScheduleManufacturerGaps";
import {
  MANUFACTURER_ENRICH_MIN_CONFIDENCE,
  type FixtureManufacturerEnrichment,
} from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import {
  isLikelySpecDocumentUrl,
  isRejectedNonSpecDocumentUrl,
  normalizeManufacturerCatalogUrl,
  safeHttpsUrl,
  type CatalogMatchEvaluation,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { isHeadlessOemDiscovery, isUserProvidedManufacturerEnrichment, shouldPersistOemUrls } from "@/lib/services/fixtureManufacturerHeadlessDiscovery";
import {
  MODEL_CONFIG_INCOMPLETE_THRESHOLD,
} from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { pruneUnknownConfigurationItems } from "@/lib/services/fixtureManufacturerUnknownConfigIssues";

const TECHNICAL_NOTE_SEGMENT =
  /discovered via headless|cloudflare blocks|agent could not verify|could not verify oem url|site blocked automated|paste the correct link|agent removed unverified|agent dropped unreachable|oem site blocked|bot-protected|removed wrong link|removed manufacturer url/i;

function formatAcuitySearchLabel(raw: string): string {
  return raw
    .replace(/^Compare Quick View\s+/i, "")
    .replace(/\s*,\s*/g, " · ")
    .replace(/\s+/g, " ")
    .trim();
}

export function acuityCatalogLabelSegments(
  enrichment: { notes?: string | null } | null | undefined
): string[] {
  const raw = enrichment?.notes?.trim() ?? "";
  const acuityMatch = /Acuity search "[^"]+" → ([^—]+)/i.exec(raw);
  if (!acuityMatch?.[1]) return [];

  const label = formatAcuitySearchLabel(stripUrlsFromNote(acuityMatch[1]));
  if (!label) return [];

  return label.split(/\s*·\s*/).map((segment) => segment.trim()).filter(Boolean);
}

/** Map Acuity search card segments into spec fields when not already on the row. */
export function acuityCatalogFieldHints(
  enrichment: { notes?: string | null } | null | undefined
): Array<{ key: string; label: string; value: string }> {
  const segments = acuityCatalogLabelSegments(enrichment);
  if (segments.length <= 1) return [];

  const hints: Array<{ key: string; label: string; value: string }> = [];
  const used = new Set<string>();

  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i];

    if (/^(led|fluorescent|hid|incandescent|metal halide)$/i.test(segment) && !used.has("lampType")) {
      hints.push({ key: "lampType", label: "Lamp type", value: segment });
      used.add("lampType");
      continue;
    }

    if (
      /^(suspended|pendant|recessed|surface|wall|track|ceiling|stem|flush|downlight|uplight)$/i.test(
        segment
      ) &&
      !used.has("mounting")
    ) {
      hints.push({ key: "mounting", label: "Mounting", value: segment });
      used.add("mounting");
      continue;
    }

    if (/direct|indirect/i.test(segment) && !used.has("distribution")) {
      hints.push({ key: "distribution", label: "Distribution", value: segment });
      used.add("distribution");
    }
  }

  return hints;
}

function stripUrlsFromNote(text: string): string {
  return text
    .replace(/https?:\/\/[^\s)]+/gi, "")
    .replace(/\([^)]*https?[^)]*\)/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Human-readable enrichment notes for UI — no raw URLs or agent boilerplate. */
export function manufacturerEnrichmentNotesForDisplay(
  enrichment: {
    notes?: string | null;
    filledFields?: { productName?: string | null } | null;
  } | null | undefined
): string | null {
  if (!enrichment) return null;

  const raw = enrichment.notes?.trim() ?? "";
  const productName = enrichment.filledFields?.productName?.trim();

  const acuityMatch = /Acuity search "[^"]+" → ([^—]+)/i.exec(raw);
  if (acuityMatch?.[1]) {
    const label = formatAcuitySearchLabel(stripUrlsFromNote(acuityMatch[1]));
    if (label) return label;
  }

  if (isHeadlessOemDiscovery(enrichment) && productName) {
    return productName;
  }

  if (!raw) return productName ?? null;

  const segments = raw
    .split(/\s*—\s*/)
    .map((segment) => stripUrlsFromNote(segment.trim()))
    .filter(
      (segment) =>
        segment.length > 0 &&
        !TECHNICAL_NOTE_SEGMENT.test(segment) &&
        !/^user-provided/i.test(segment)
    );

  if (segments.length > 0) {
    const joined = segments.join(" — ").slice(0, 280);
    if (joined) return joined;
  }

  return productName ?? null;
}

/** Best spec PDF URL even when only proofPageUrl was kept after verification. */
export function resolvedSpecSheetUrl(
  enrichment: Pick<
    FixtureManufacturerEnrichment,
    "specSheetUrl" | "proofPageUrl" | "primaryDocumentUrl"
  > | null | undefined
): string | null {
  if (!enrichment) return null;
  for (const raw of [
    enrichment.specSheetUrl,
    enrichment.proofPageUrl,
    enrichment.primaryDocumentUrl,
  ]) {
    const url = safeHttpsUrl(raw?.trim() ?? "");
    if (!url) continue;
    if (isLikelySpecDocumentUrl(url)) {
      return normalizeManufacturerCatalogUrl(url) ?? url;
    }
  }
  return null;
}

/** True when the agent downloaded or read an OEM spec sheet (ordering guide evidence). */
export function enrichmentHasSpecSheetProof(
  enrichment: FixtureManufacturerEnrichment | null | undefined
): boolean {
  if (!enrichment) return false;
  if (enrichment.proofGuideImageStoredFileIds?.length) return true;
  const specUrl = resolvedSpecSheetUrl(enrichment);
  const rejectedStored =
    isRejectedNonSpecDocumentUrl(enrichment.specSheetUrl) ||
    isRejectedNonSpecDocumentUrl(enrichment.proofPageUrl);
  if (rejectedStored && !specUrl) return false;
  if (!specUrl) return false;
  if (enrichment.proofPageStoredFileId?.trim()) return true;
  if ((enrichment.modelConfigurationCompleteness ?? 0) > 0) return true;
  return (enrichment.unknownConfigurationItems ?? []).some((item) =>
    /ordering guide|spec sheet/i.test(item)
  );
}

/** Restore specSheetUrl / primaryDocumentUrl from proof capture when URLs were stripped. */
export function restoreSpecUrlsFromProof(enrichment: FixtureManufacturerEnrichment): void {
  const spec = resolvedSpecSheetUrl(enrichment);
  if (!spec) return;
  if (!enrichment.specSheetUrl?.trim()) {
    enrichment.specSheetUrl = spec;
  }
  if (!enrichment.primaryDocumentUrl?.trim()) {
    enrichment.primaryDocumentUrl = spec;
  }
}

/**
 * True when saved URLs were demoted by Phase D (model not on document, wrong domain, etc.).
 * Rescue phases use this to re-try even when a spec URL is already stored.
 */
export function urlsFailedVerification(
  enrichment: { status?: string; verificationIssues?: string[]; notes?: string | null } | null | undefined
): boolean {
  if (!enrichment) return false;
  if (enrichment.status === "verified") return false;
  if (enrichment.status === "incomplete") return false;
  if (isHeadlessOemDiscovery(enrichment)) return false;
  if (isUserProvidedManufacturerEnrichment(enrichment.notes)) return false;
  const issues = [
    ...(enrichment.verificationIssues ?? []),
    enrichment.notes ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return /cross-check failed|schedule model.*not found|404|broken link|did not resolve|host.*not on the brand|not on the brand's official domain|not found on saved manufacturer|could not verify oem url|dropped unreachable|removed broken|blocked automated fetch|bot-protected/.test(
    issues
  );
}

/**
 * Show clickable OEM outbound links only when the agent verified the URL
 * (proof captured or verified status). Unverified agent guesses are hidden
 * even when stored — they are often 404 or bot-wall false positives.
 */
export function manufacturerOutboundLinksVisible(
  enrichment: FixtureManufacturerEnrichment | null | undefined
): boolean {
  if (!enrichment) return false;

  if (enrichmentHasSpecSheetProof(enrichment)) return true;

  const hasUrl = Boolean(
    resolvedSpecSheetUrl(enrichment) ||
      enrichment.primaryDocumentUrl?.trim() ||
      enrichment.productPageUrl?.trim() ||
      enrichment.specSheetUrl?.trim()
  );
  if (!hasUrl) return false;

  if (isHeadlessOemDiscovery(enrichment)) return true;
  if (isUserProvidedManufacturerEnrichment(enrichment.notes)) return true;
  if (urlsFailedVerification(enrichment)) return false;

  if (enrichment.status === "verified") return true;
  if (enrichment.status === "incomplete") return true;

  const hasProof = Boolean(
    enrichment.proofPageStoredFileId ||
      enrichment.proofImageStoredFileId ||
      enrichment.proofGuideImageStoredFileIds?.length ||
      enrichment.proofPageUrl?.trim()
  );
  if (hasProof) return true;

  return false;
}

/** Drop agent-guessed OEM URLs that never passed proof capture or headless navigation. */
export function stripUnverifiedOemUrls(
  enrichment: FixtureManufacturerEnrichment,
  options?: {
    proofCaptureOutcome?: string | null;
    appendNote?: string;
  }
): boolean {
  if (
    shouldPersistOemUrls({
      notes: enrichment.notes,
      proofCaptureOutcome: options?.proofCaptureOutcome,
      proofPageStoredFileId: enrichment.proofPageStoredFileId,
      proofPageUrl: enrichment.proofPageUrl,
      proofImageStoredFileId: enrichment.proofImageStoredFileId,
      proofGuideImageStoredFileIds: enrichment.proofGuideImageStoredFileIds,
      modelMatchOnPage: enrichment.modelMatchOnPage,
      status: enrichment.status,
      modelConfigurationCompleteness: enrichment.modelConfigurationCompleteness,
    })
  ) {
    restoreSpecUrlsFromProof(enrichment);
    return false;
  }

  if (enrichmentHasSpecSheetProof(enrichment)) {
    restoreSpecUrlsFromProof(enrichment);
    return false;
  }

  const hadUrl = Boolean(
    enrichment.productPageUrl?.trim() ||
      enrichment.specSheetUrl?.trim() ||
      enrichment.primaryDocumentUrl?.trim()
  );
  if (!hadUrl) return false;

  enrichment.productPageUrl = null;
  enrichment.specSheetUrl = null;
  enrichment.primaryDocumentUrl = null;
  enrichment.productImageUrl = null;
  enrichment.modelMatchOnPage = false;

  if (options?.appendNote) {
    enrichment.notes = [enrichment.notes, options.appendNote]
      .filter(Boolean)
      .join(" — ");
  }
  return true;
}

/** URLs to pre-fill the HITL retry form — trusted discoveries only, not AI guesses. */
export function hitlManufacturerUrlHints(
  enrichment: FixtureManufacturerEnrichment | null | undefined
): { productPageUrl: string; specSheetUrl: string } {
  if (!enrichment) return { productPageUrl: "", specSheetUrl: "" };

  if (urlsFailedVerification(enrichment)) {
    if (isUserProvidedManufacturerEnrichment(enrichment.notes)) {
      return {
        productPageUrl: enrichment.productPageUrl?.trim() ?? "",
        specSheetUrl: enrichment.specSheetUrl?.trim() ?? "",
      };
    }
    return { productPageUrl: "", specSheetUrl: "" };
  }

  const persist = shouldPersistOemUrls({
    notes: enrichment.notes,
    proofPageStoredFileId: enrichment.proofPageStoredFileId,
    proofPageUrl: enrichment.proofPageUrl,
    proofImageStoredFileId: enrichment.proofImageStoredFileId,
    proofGuideImageStoredFileIds: enrichment.proofGuideImageStoredFileIds,
    modelMatchOnPage: enrichment.modelMatchOnPage,
    status: enrichment.status,
    modelConfigurationCompleteness: enrichment.modelConfigurationCompleteness,
  });
  if (!persist && !enrichmentHasSpecSheetProof(enrichment)) {
    return { productPageUrl: "", specSheetUrl: "" };
  }

  return {
    productPageUrl: enrichment.productPageUrl?.trim() ?? "",
    specSheetUrl: resolvedSpecSheetUrl(enrichment) ?? "",
  };
}

/** True when the row still needs OEM document discovery or verification. */
export function needsManufacturerDocumentCompletion(line: FixtureScheduleLineDraft): boolean {
  const e = line.manufacturerEnrichment;
  if (!e) return true;
  if (urlsFailedVerification(e)) return true;

  const hasSpec = Boolean(e.specSheetUrl?.trim());
  const hasGuideProof = Boolean(e.proofGuideImageStoredFileIds?.length);
  const hasProduct = Boolean(e.productPageUrl?.trim());

  if (e.status === "verified") return false;
  if (e.status === "incomplete" && hasSpec) return false;
  if (hasSpec && hasGuideProof && e.status !== "low_confidence" && e.status !== "not_found") {
    return false;
  }

  if (!hasSpec) return true;
  return !hasProduct && e.status !== "incomplete";
}

/** Best-effort parent product URL when only a spec PDF URL is known. */
export function deriveProductPageHintFromSpecUrl(specUrl: string): string | null {
  const trimmed = specUrl.trim();
  if (!trimmed) return null;

  const withoutFile = trimmed.replace(/\/[^/]+\.pdf(?:\?.*)?$/i, "");
  if (withoutFile === trimmed) return null;

  const stripped = withoutFile
    .replace(/\/(?:downloads?|literature|attachments?)\/(?:specs?|datasheets?|cut-sheets?|product-data)(?:\/[^/]+)?$/i, "")
    .replace(/\/(?:datasheets?|spec-sheets?|cut-sheets?|attachment\/datasheet)$/i, "")
    .replace(/\/+$/, "");

  if (stripped.length >= 12 && stripped !== withoutFile) return stripped;
  if (withoutFile.length >= 12 && withoutFile !== trimmed) return withoutFile.replace(/\/+$/, "");
  return null;
}

export function complementManufacturerUrls(
  enrichment: FixtureManufacturerEnrichment
): FixtureManufacturerEnrichment {
  const product = enrichment.productPageUrl?.trim();
  const spec = enrichment.specSheetUrl?.trim();
  if (product && spec) return enrichment;

  if (!product && spec) {
    const derived = deriveProductPageHintFromSpecUrl(spec);
    if (derived) {
      return { ...enrichment, productPageUrl: safeHttpsUrl(derived) };
    }
  }

  return enrichment;
}

/** Preserve URLs and extracted fields when a rescue pass only supplies one document type. */
export function mergePriorManufacturerEnrichment(
  base: FixtureManufacturerEnrichment,
  prior: FixtureManufacturerEnrichment | null | undefined
): void {
  if (!prior) return;

  const priorUrlsTrusted =
    prior.status === "verified" ||
    prior.status === "incomplete" ||
    (prior.modelMatchOnPage === true && !urlsFailedVerification(prior));

  if (priorUrlsTrusted) {
    base.productPageUrl = base.productPageUrl ?? safeHttpsUrl(prior.productPageUrl);
    base.specSheetUrl = base.specSheetUrl ?? safeHttpsUrl(prior.specSheetUrl);
    base.productImageUrl = base.productImageUrl ?? safeHttpsUrl(prior.productImageUrl);
  }

  base.proofImageStoredFileId = base.proofImageStoredFileId ?? prior.proofImageStoredFileId ?? null;
  base.proofPageStoredFileId = base.proofPageStoredFileId ?? prior.proofPageStoredFileId ?? null;
  base.proofPageUrl = base.proofPageUrl ?? prior.proofPageUrl ?? null;
  base.proofGuideImageStoredFileIds =
    base.proofGuideImageStoredFileIds?.length
      ? base.proofGuideImageStoredFileIds
      : prior.proofGuideImageStoredFileIds;
  base.modelConfigurationCompleteness =
    base.modelConfigurationCompleteness ?? prior.modelConfigurationCompleteness;
  base.confirmedConfigurationSegments =
    base.confirmedConfigurationSegments?.length
      ? base.confirmedConfigurationSegments
      : prior.confirmedConfigurationSegments;
  base.unconfirmedConfigurationSegments =
    base.unconfirmedConfigurationSegments?.length
      ? base.unconfirmedConfigurationSegments
      : prior.unconfirmedConfigurationSegments;
  base.orderingGuideColumns =
    base.orderingGuideColumns?.length ? base.orderingGuideColumns : prior.orderingGuideColumns;

  if (!hasFilledFieldValues(base.filledFields, base.filledExtraFields, base.oemAdditionalFields)) {
    base.filledFields = prior.filledFields ?? base.filledFields;
    base.filledExtraFields = prior.filledExtraFields ?? base.filledExtraFields;
    base.oemAdditionalFields = prior.oemAdditionalFields ?? base.oemAdditionalFields;
  }

  base.resolvedModel = base.resolvedModel ?? prior.resolvedModel;
  base.unknownConfigurationItems =
    base.unknownConfigurationItems?.length
      ? base.unknownConfigurationItems
      : prior.unknownConfigurationItems;
}

export function manufacturerProofSnapshot(enrichment: FixtureManufacturerEnrichment): {
  hasProof: boolean;
  hasPrimary: boolean;
  catalogOk: boolean;
  hasSpecPrimary: boolean;
  confOk: boolean;
} {
  const hasProof = Boolean(
    enrichment.scheduleImageStoredFileId ||
      enrichment.scheduleImageStoredFileIds?.length ||
      enrichment.proofImageStoredFileId ||
      enrichment.proofPageStoredFileId ||
      enrichment.proofGuideImageStoredFileIds?.length ||
      enrichment.proofPageUrl
  );
  const resolvedSpec = resolvedSpecSheetUrl(enrichment);
  const hasPrimary = Boolean(enrichment.primaryDocumentUrl?.trim() || resolvedSpec);
  const catalogOk = !enrichment.scheduleModel?.trim() || Boolean(enrichment.modelMatchOnPage);
  const hasSpecPrimary = Boolean(resolvedSpec);
  const confOk = enrichment.confidence >= MANUFACTURER_ENRICH_MIN_CONFIDENCE;

  return { hasProof, hasPrimary, catalogOk, hasSpecPrimary, confOk };
}

/**
 * Single verified gate used by proof capture and post-rescue reconciliation.
 * Spec-backed near matches with OEM-filled fields count as verified when the
 * order code is fully configured; partial configuration (50%+) is `incomplete`.
 */
export function resolveManufacturerVerificationStatus(input: {
  enrichment: FixtureManufacturerEnrichment;
  scheduleModel: string;
  catalogEval?: CatalogMatchEvaluation;
}): FixtureManufacturerEnrichment["status"] {
  const enriched = complementManufacturerUrls(input.enrichment);
  restoreSpecUrlsFromProof(enriched);
  const snap = manufacturerProofSnapshot(enriched);
  const hasFilled = hasFilledFieldValues(
    enriched.filledFields,
    enriched.filledExtraFields,
    enriched.oemAdditionalFields
  );
  const nearSpecVerified =
    (input.catalogEval?.tier === "near" || input.catalogEval?.tier === "configurable") &&
    snap.hasSpecPrimary &&
    snap.catalogOk &&
    snap.hasProof &&
    hasFilled;
  const configurableSpecVerified =
    input.catalogEval?.tier === "configurable" &&
    snap.hasSpecPrimary &&
    snap.catalogOk &&
    snap.hasProof &&
    hasFilled;
  const specBackedComplete =
    snap.hasSpecPrimary &&
    snap.catalogOk &&
    snap.hasProof &&
    hasFilled &&
    enriched.confidence >= 0.72;

  const productPageVerified =
    snap.hasPrimary &&
    Boolean(enriched.productPageUrl?.trim()) &&
    !snap.hasSpecPrimary &&
    snap.catalogOk &&
    snap.hasProof &&
    hasFilled &&
    enriched.confidence >= 0.72;

  const completeness = enriched.modelConfigurationCompleteness;
  const hasConfigGaps =
    (enriched.unknownConfigurationItems?.length ?? 0) > 0 ||
    (input.catalogEval?.gapTokens?.length ?? 0) > 0;
  const configIncomplete =
    typeof completeness === "number" &&
    completeness >= MODEL_CONFIG_INCOMPLETE_THRESHOLD &&
    (completeness < 1 || hasConfigGaps);

  const wouldVerify =
    snap.hasPrimary &&
    snap.catalogOk &&
    snap.hasProof &&
    (snap.confOk ||
      nearSpecVerified ||
      configurableSpecVerified ||
      specBackedComplete ||
      productPageVerified);

  if (wouldVerify && !configIncomplete) {
    return "verified";
  }

  if (snap.hasPrimary && snap.hasProof && configIncomplete && snap.catalogOk) {
    return "incomplete";
  }

  if (snap.hasSpecPrimary && snap.hasProof && hasConfigGaps) {
    return "incomplete";
  }

  if (!snap.hasPrimary && enrichmentHasSpecSheetProof(enriched)) {
    return configIncomplete || hasConfigGaps ? "incomplete" : "low_confidence";
  }

  if (!snap.hasPrimary) {
    return hasFilled ? "low_confidence" : "not_found";
  }

  return "low_confidence";
}

/** Reconcile status after rescue without re-fetching OEM pages. */
export function reconcileManufacturerEnrichmentStatus(
  enrichment: FixtureManufacturerEnrichment
): FixtureManufacturerEnrichment {
  const complemented = complementManufacturerUrls(enrichment);
  restoreSpecUrlsFromProof(complemented);
  const primary =
    resolvedSpecSheetUrl(complemented) ||
    complemented.productPageUrl?.trim() ||
    complemented.primaryDocumentUrl?.trim() ||
    null;

  const next: FixtureManufacturerEnrichment = {
    ...complemented,
    primaryDocumentUrl: primary,
  };

  const status = resolveManufacturerVerificationStatus({
    enrichment: next,
    scheduleModel: next.scheduleModel ?? "",
  });

  const confidence =
    status === "verified" && next.confidence < MANUFACTURER_ENRICH_MIN_CONFIDENCE
      ? MANUFACTURER_ENRICH_MIN_CONFIDENCE
      : next.confidence;

  const prunedUnknowns = pruneUnknownConfigurationItems(next.scheduleModel ?? "", {
    ...next,
    status,
  });

  return {
    ...next,
    status,
    confidence,
    unknownConfigurationItems: prunedUnknowns.length ? prunedUnknowns : undefined,
  };
}
