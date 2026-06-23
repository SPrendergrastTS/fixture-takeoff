import {
  MANUFACTURER_ENRICH_MIN_CONFIDENCE,
  type FixtureManufacturerEnrichment,
} from "@/schemas/fixtureManufacturerEnrichment";
import { hasFilledFieldValues } from "@/lib/services/fixtureScheduleManufacturerGaps";
import {
  plainEnglishGapLine,
  pruneScheduleRedundantUnknownItems,
  pruneUnknownConfigurationItems,
  unknownConfigurationIssueLines,
} from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import { scheduleModelHasPlaceholder } from "@/lib/services/fixtureManufacturerWeb.service";
import { isRejectedNonSpecDocumentUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  enrichmentHasSpecSheetProof,
  resolvedSpecSheetUrl,
} from "@/lib/services/fixtureManufacturerCompletion.service";
import {
  buildOrderCodeGuideBreakdown,
  orderCodeGuideUnknownLines,
} from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";

export type ProofCaptureOutcome =
  | "ok"
  | "not_attempted"
  | "failed"
  | "blocked"
  | "skipped_host"
  | "skipped_no_url";

export type ManufacturerVerificationSnapshot = {
  status: FixtureManufacturerEnrichment["status"];
  confidence: number;
  hasPrimary: boolean;
  modelOk: boolean;
  hasProof: boolean;
  confOk: boolean;
  confRelaxed: boolean;
  scheduleModel: string;
  resolvedModel?: string | null;
  unknownConfigurationItems?: readonly string[];
  officialManufacturerDomain?: string | null;
  productPageUrl: string | null | undefined;
  specSheetUrl: string | null | undefined;
  proofCaptureOutcome?: ProofCaptureOutcome;
  proofCaptureTargetUrl?: string | null;
};

export function snapshotManufacturerVerification(
  enrichment: FixtureManufacturerEnrichment,
  scheduleModel: string
): ManufacturerVerificationSnapshot {
  const hasPrimary = Boolean(enrichment.primaryDocumentUrl);
  const hasProof = Boolean(
    enrichment.scheduleImageStoredFileId ||
      enrichment.scheduleImageStoredFileIds?.length ||
      enrichment.proofImageStoredFileId ||
      enrichment.proofPageStoredFileId ||
      enrichment.proofGuideImageStoredFileIds?.length ||
      enrichment.proofPageUrl
  );
  const modelOk = Boolean(enrichment.modelMatchOnPage);
  const confOk = enrichment.confidence >= MANUFACTURER_ENRICH_MIN_CONFIDENCE;
  const confRelaxed =
    enrichment.confidence >= 0.55 &&
    hasFilledFieldValues(
      enrichment.filledFields,
      enrichment.filledExtraFields,
      enrichment.oemAdditionalFields
    ) &&
    hasPrimary;

  return {
    status: enrichment.status,
    confidence: enrichment.confidence,
    hasPrimary,
    modelOk,
    hasProof,
    confOk,
    confRelaxed,
    scheduleModel,
    resolvedModel: enrichment.resolvedModel,
    unknownConfigurationItems: enrichment.unknownConfigurationItems,
    officialManufacturerDomain: enrichment.officialManufacturerDomain,
    productPageUrl: enrichment.productPageUrl,
    specSheetUrl: enrichment.specSheetUrl,
  };
}

/** Max length per issue string — must match fixtureManufacturerEnrichmentSchema. */
export const VERIFICATION_ISSUE_MAX_CHARS = 240;

export function sanitizeVerificationIssues(issues: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of issues) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    const capped =
      trimmed.length <= VERIFICATION_ISSUE_MAX_CHARS
        ? trimmed
        : `${trimmed.slice(0, VERIFICATION_ISSUE_MAX_CHARS - 1)}…`;
    seen.add(capped);
    out.push(capped);
    if (out.length >= 8) break;
  }
  return out;
}

/** Human-readable reasons a row is not Verified (for dialog + API payloads). */
export function buildManufacturerVerificationIssues(
  snapshot: ManufacturerVerificationSnapshot
): string[] {
  if (snapshot.status === "verified") return [];

  const issues: string[] = [];

  if (snapshot.specSheetUrl?.trim() && isRejectedNonSpecDocumentUrl(snapshot.specSheetUrl)) {
    issues.push(
      "Saved PDF is not an OEM spec sheet — it is a spectral data or photometric test report. Paste the cut sheet (SPEC_SHEET) from the product Downloads."
    );
  }

  if (snapshot.status === "incomplete") {
    if (!isRejectedNonSpecDocumentUrl(snapshot.specSheetUrl)) {
      issues.push(
        "Most of the order code was decoded from the spec sheet — a few items still need checking."
      );
    }
  }

  if (snapshot.status === "reseller_blocked") {
    return sanitizeVerificationIssues([
      "Links are on a distributor or reseller site — an official manufacturer URL is required.",
    ]);
  }

  if (snapshot.status === "not_found") {
    const domain = snapshot.officialManufacturerDomain?.trim();
    if (domain && !snapshot.hasPrimary) {
      if (snapshot.scheduleModel.trim()) {
        issues.push(
          `Model “${truncateModel(snapshot.scheduleModel, 36)}” was not found on ${domain}. Site was verified for other rows in this extraction.`
        );
      } else {
        issues.push(
          `Fixture was not found on ${domain}. Site was verified for other rows in this extraction.`
        );
      }
      issues.push("Add a product or spec sheet URL below, or correct the model number.");
      return sanitizeVerificationIssues(issues);
    }
    if (!snapshot.hasPrimary) {
      issues.push("No official manufacturer product page or spec sheet URL on file.");
    }
    issues.push("Official manufacturer website could not be resolved for this brand.");
    return sanitizeVerificationIssues(issues);
  }

  if (snapshot.status === "error") {
    const domain = snapshot.officialManufacturerDomain?.trim();
    if (domain && !snapshot.hasPrimary) {
      return sanitizeVerificationIssues([
        `Model lookup on ${domain} did not return a product page. Edit the model # or paste a product URL below.`,
      ]);
    }
    return sanitizeVerificationIssues([
      "Manufacturer lookup failed with an error. Retry after fixing hints below.",
    ]);
  }

  if (!snapshot.hasPrimary) {
    issues.push(
      "No spec sheet PDF on file — paste the OEM cut sheet link to verify the order code."
    );
  }

  if (snapshot.hasPrimary && !snapshot.hasProof) {
    if (snapshot.proofCaptureOutcome === "failed" && snapshot.proofCaptureTargetUrl) {
      issues.push(
        `Proof capture failed — could not download the page (${truncateUrl(snapshot.proofCaptureTargetUrl)}).`
      );
    } else if (snapshot.specSheetUrl && snapshot.productPageUrl) {
      issues.push(
        "Spec sheet PDF has not been read yet — URLs are saved but the agent must download and extract the PDF to verify specs and the order code."
      );
    } else if (snapshot.proofCaptureOutcome === "blocked") {
      issues.push(
        "The manufacturer's website blocked automatic access — try Retry lookup, or paste the spec sheet link you copied from your browser."
      );
    } else if (snapshot.proofCaptureOutcome === "skipped_host") {
      issues.push("Proof capture skipped — URL host is not on the allowed manufacturer domain list.");
    } else if (snapshot.specSheetUrl) {
      issues.push(
        "Proof was not stored — the spec sheet URL could not be used for proof (check that the link opens a PDF or page on the manufacturer site)."
      );
    } else {
      issues.push(
        "Proof was not stored — no page snapshot or product image was saved from the manufacturer site."
      );
    }
  }

  if (snapshot.hasPrimary && snapshot.scheduleModel.trim() && !snapshot.modelOk) {
    if (snapshot.specSheetUrl && snapshot.hasProof) {
      issues.push(
        "Full order code is assembled from the spec sheet configuration tables — confirm the flagged segments below against the OEM ordering guide."
      );
    } else {
      issues.push(
        `Exact catalog # “${truncateModel(snapshot.scheduleModel, 36)}” not found on the OEM page — verify the schedule order code (family-only matches are not enough).`
      );
    }
  }

  if (
    snapshot.hasPrimary &&
    !snapshot.confOk &&
    !snapshot.confRelaxed &&
    snapshot.confidence > 0
  ) {
    issues.push(
      `Lookup confidence is ${Math.round(snapshot.confidence * 100)}% (need at least ${Math.round(MANUFACTURER_ENRICH_MIN_CONFIDENCE * 100)}% unless more specs are filled from the site).`
    );
  } else if (
    snapshot.hasPrimary &&
    snapshot.modelOk &&
    snapshot.hasProof &&
    !snapshot.confOk &&
    !snapshot.confRelaxed
  ) {
    issues.push("Confidence threshold not met for verified status.");
  }

  if (issues.length === 0 && snapshot.status === "low_confidence") {
    issues.push("One or more verification checks did not pass.");
  }

  if (
    snapshot.resolvedModel?.trim() &&
    snapshot.scheduleModel.trim()
  ) {
    const resolved = snapshot.resolvedModel.trim();
    const schedule = snapshot.scheduleModel.trim();
    if (resolved.toUpperCase() !== schedule.toUpperCase() && snapshot.modelOk) {
      issues.push(
        `OEM catalog corrected from schedule: “${truncateModel(schedule, 28)}” → “${truncateModel(resolved, 28)}”.`
      );
    }
  }

  return sanitizeVerificationIssues(issues);
}

export function verificationIssuesForEnrichment(
  enrichment: FixtureManufacturerEnrichment,
  scheduleModel: string
): string[] {
  const snap = snapshotManufacturerVerification(enrichment, scheduleModel);
  const base =
    enrichment.verificationIssues?.length &&
    enrichment.status !== "verified" &&
    enrichment.status !== "incomplete"
      ? enrichment.verificationIssues
      : buildManufacturerVerificationIssues({
          ...snap,
          resolvedModel: enrichment.resolvedModel,
          unknownConfigurationItems: enrichment.unknownConfigurationItems,
        });
  const unknowns = unknownConfigurationIssueLines(
    pruneUnknownConfigurationItems(scheduleModel, enrichment),
    scheduleModel
  );
  return sanitizeVerificationIssues([...base, ...unknowns]);
}

const CONFIG_DEPENDENT_FIELD_LABELS: Record<string, string> = {
  wattage: "Wattage",
  load: "Load",
  wattsPerFoot: "Watts per foot",
  voltage: "Voltage",
  lumens: "Lumens",
  colorTemp: "Color temperature",
  dimming: "Dimming",
  mounting: "Mounting",
  driver: "Driver",
  lampType: "Lamp type",
};

export type ManufacturerVerificationGapSummary = {
  title: string;
  intro: string;
  gaps: string[];
  actions: string[];
  /** Side-by-side when OEM resolved catalog differs from schedule. */
  modelComparison?: { schedule: string; resolved: string };
};

/** Specific open items for HITL / dialog — not generic "retry" copy. */
export function buildManufacturerVerificationGapSummary(
  enrichment: FixtureManufacturerEnrichment,
  scheduleModel: string,
  hints?: { productPageUrl?: string | null; specSheetUrl?: string | null }
): ManufacturerVerificationGapSummary {
  const productUrl =
    hints?.productPageUrl?.trim() || enrichment.productPageUrl?.trim() || null;
  const specUrl =
    hints?.specSheetUrl?.trim() ||
    resolvedSpecSheetUrl(enrichment) ||
    enrichment.specSheetUrl?.trim() ||
    null;
  const hasSpecProof = enrichmentHasSpecSheetProof(enrichment);

  const snap = snapshotManufacturerVerification(enrichment, scheduleModel);
  const snapForIssues: ManufacturerVerificationSnapshot = {
    ...snap,
    hasPrimary: Boolean(enrichment.primaryDocumentUrl?.trim() || productUrl || specUrl),
    productPageUrl: productUrl,
    specSheetUrl: specUrl,
    resolvedModel: enrichment.resolvedModel,
    unknownConfigurationItems: enrichment.unknownConfigurationItems,
  };

  const gaps: string[] = [];

  const resolvedModel = enrichment.resolvedModel?.trim() || null;
  const scheduleTrimmed = scheduleModel.trim();
  let modelComparison: ManufacturerVerificationGapSummary["modelComparison"];
  if (
    resolvedModel &&
    scheduleTrimmed &&
    resolvedModel.toUpperCase() !== scheduleTrimmed.toUpperCase()
  ) {
    modelComparison = { schedule: scheduleTrimmed, resolved: resolvedModel };
  }

  for (const item of unknownConfigurationIssueLines(
    pruneUnknownConfigurationItems(scheduleModel, enrichment),
    scheduleModel
  )) {
    if (!gaps.some((g) => g.toLowerCase() === item.toLowerCase())) {
      gaps.push(item);
    }
  }

  const guideBreakdown = buildOrderCodeGuideBreakdown(scheduleTrimmed, enrichment);
  if (
    guideBreakdown &&
    (guideBreakdown.fromPersistedProof || (guideBreakdown.completeness ?? 0) > 0)
  ) {
    for (const line of orderCodeGuideUnknownLines(guideBreakdown)) {
      if (!gaps.some((g) => g.toLowerCase() === line.toLowerCase())) {
        gaps.push(line);
      }
    }
  }

  const baseIssues =
    enrichment.verificationIssues?.length &&
    enrichment.status !== "verified" &&
    enrichment.status !== "incomplete"
      ? pruneScheduleRedundantUnknownItems(scheduleModel, enrichment.verificationIssues)
      : buildManufacturerVerificationIssues(snapForIssues);

  for (const issue of baseIssues) {
    if (/^Lookup confidence is \d+%/.test(issue)) continue;
    if (issue === "One or more verification checks did not pass.") continue;
    if (/product page URL|paste a product URL below/i.test(issue)) continue;
    if (
      /Most of the order code was decoded|Order code partially configured/i.test(issue) &&
      gaps.length > 0
    ) {
      continue;
    }
    const plain = plainEnglishGapLine(issue);
    if (!gaps.some((g) => g.toLowerCase() === plain.toLowerCase())) {
      gaps.push(plain);
    }
  }

  for (const [key, val] of Object.entries(enrichment.filledFields ?? {})) {
    if (typeof val !== "string" || !val.trim()) continue;
    if (!/varies|dependent on configuration|configuration/i.test(val)) continue;
    const label = CONFIG_DEPENDENT_FIELD_LABELS[key] ?? key;
    const line = plainEnglishGapLine(
      `${label} is configuration-dependent — confirm the value in the spec sheet ordering guide.`
    );
    if (!gaps.some((g) => g.toLowerCase().includes(label.toLowerCase()))) {
      gaps.push(line);
    }
  }

  if (!productUrl) {
    /* Product page is optional — spec sheet PDF is the primary source. */
  }
  if (!specUrl) {
    if (!hasSpecProof) {
      gaps.unshift("Missing spec sheet PDF URL.");
    }
  }

  const configPct = Math.round((enrichment.modelConfigurationCompleteness ?? 0) * 100);
  const unknownCount = enrichment.unknownConfigurationItems?.length ?? 0;
  if (scheduleTrimmed && specUrl && (configPct > 0 || unknownCount > 0)) {
    if (unknownCount > 0) {
      gaps.unshift(
        `Order code ${configPct}% confirmed on spec sheet — ${unknownCount} segment(s) still need checking in the ordering guide.`
      );
    } else if (configPct > 0) {
      gaps.unshift(`Order code ${configPct}% confirmed against the spec sheet ordering guide.`);
    }
  }

  const filteredGaps = gaps.filter((g) => {
    if (modelComparison && /reformatted to match the manufacturer/i.test(g)) {
      return false;
    }
    return true;
  });

  const needsUserInput =
    (!specUrl && !hasSpecProof) ||
    (Boolean(specUrl) && !snap.hasProof) ||
    scheduleModelHasPlaceholder(scheduleTrimmed) ||
    (enrichment.status === "not_found" && !hasSpecProof) ||
    enrichment.status === "error";

  const actions: string[] = [];
  if (specUrl && !snap.hasProof) {
    actions.push(
      "Click Retry lookup — the agent will open the spec PDF in a browser and extract specs (about 15–30 seconds)."
    );
  } else if (needsUserInput && filteredGaps.length > 0 && enrichment.status !== "verified") {
    actions.push(plainEnglishGapLine("Fix anything incorrect below, then click Retry lookup."));
  }

  const pct = Math.round(enrichment.confidence * 100);
  const need = Math.round(MANUFACTURER_ENRICH_MIN_CONFIDENCE * 100);
  const configPctDisplay = Math.round((enrichment.modelConfigurationCompleteness ?? 0) * 100);

  let title: string;
  if (enrichment.status === "verified") {
    title = filteredGaps.length > 0 ? "Verified — review flagged items" : "Verified";
  } else if (enrichment.status === "incomplete") {
    title =
      configPctDisplay > 0 ? `Almost done — ${configPctDisplay}% confirmed` : "Needs a few details";
  } else if (enrichment.status === "not_found") {
    title = hasSpecProof
      ? configPctDisplay > 0
        ? `Almost done — ${configPctDisplay}% confirmed`
        : "Confirm order code on spec sheet"
      : "Spec sheet not found";
  } else if (enrichment.status === "error") {
    title = "Lookup error";
  } else if (!specUrl) {
    title = "Need spec sheet PDF";
  } else {
    title = `Low confidence (${pct}%)`;
  }

  let intro: string;
  if (enrichment.status === "verified" && filteredGaps.length === 0) {
    intro =
      configPctDisplay >= 100
        ? "Order code fully configured from the schedule and confirmed against the OEM spec sheet."
        : "Verified — OEM links, proof, and specs passed verification checks.";
  } else if (enrichment.status === "verified" && filteredGaps.length > 0) {
    intro = "Verified — a few optional items to double-check:";
  } else if (enrichment.status === "incomplete" && filteredGaps.length > 0) {
    intro =
      configPctDisplay > 0
        ? `We decoded ${configPctDisplay}% of the order code from the spec sheet. Still need you to confirm:`
        : "We read the spec sheet but a few order-code details still need confirming:";
  } else if (!specUrl && enrichment.status !== "verified") {
    intro = hasSpecProof
      ? "We read the OEM spec sheet — confirm each order-code segment below against the ordering guide, then retry if needed."
      : "Find the OEM spec sheet PDF, read the ordering guide, and check each segment of the order code against the schedule.";
  } else if (filteredGaps.length > 0) {
    intro = `Still open (${pct}% confidence, ${need}% needed for verified):`;
  } else {
    intro = `Lookup confidence is ${pct}% (need ${need}% for verified).`;
  }

  return {
    title,
    intro,
    gaps: sanitizeVerificationIssues(filteredGaps.map(plainEnglishGapLine)),
    actions: actions.map(plainEnglishGapLine),
    modelComparison,
  };
}

/** What proof artifacts exist for a row (dialog). */
export function verificationProofSummaryForEnrichment(
  enrichment: FixtureManufacturerEnrichment,
  scheduleModel: string
): string[] {
  const lines: string[] = [];
  const snap = snapshotManufacturerVerification(enrichment, scheduleModel);

  if (enrichment.filledFields?.productName?.trim()) {
    lines.push(`Model name from OEM site: ${enrichment.filledFields.productName.trim()}.`);
  }

  if (enrichment.proofGuideImageStoredFileIds?.length) {
    lines.push(
      `Spec sheet ordering-guide screenshot${enrichment.proofGuideImageStoredFileIds.length > 1 ? "s" : ""} saved (${enrichment.proofGuideImageStoredFileIds.length}).`
    );
  }

  if (enrichment.proofPageStoredFileId) {
    lines.push("Saved HTML snapshot of the manufacturer page (see capture below).");
  } else if (enrichment.proofPageUrl?.toLowerCase().endsWith(".pdf")) {
    lines.push("Spec sheet PDF used as the proof document.");
  } else if (enrichment.proofPageUrl) {
    lines.push("Manufacturer page URL recorded as proof.");
  }

  if (enrichment.proofImageStoredFileId) {
    lines.push("Product image captured from the manufacturer site.");
  }

  if (enrichment.specSheetUrl) {
    lines.push("Official spec sheet URL on file.");
  }
  if (
    enrichment.productPageUrl &&
    enrichment.productPageUrl !== enrichment.specSheetUrl
  ) {
    lines.push("Official product page URL on file.");
  }

  if (enrichment.resolvedModel?.trim()) {
    lines.push(`Resolved OEM catalog #: ${enrichment.resolvedModel.trim()}.`);
  }
  if (snap.modelOk && scheduleModel.trim()) {
    lines.push("Schedule model # matches manufacturer documentation.");
  }

  if (lines.length === 0 && enrichment.status === "verified") {
    lines.push("Passed verification checks (official links, model match, and proof).");
  }

  return lines;
}

function truncateUrl(url: string, max = 56): string {
  if (url.length <= max) return url;
  return `${url.slice(0, max - 1)}…`;
}

function truncateModel(model: string, max = 48): string {
  const t = model.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}
