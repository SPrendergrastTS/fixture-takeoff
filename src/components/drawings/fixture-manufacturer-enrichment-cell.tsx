"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  BanIcon,
  ChevronLeftIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  RefreshCwIcon,
  SearchXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";

import {
  reprocessManufacturerEnrichmentPhaseAction,
} from "@/app/(app)/actions";
import { ManufacturerOrderCodeGuide, shouldShowOrderCodeGuide } from "@/components/drawings/manufacturer-order-code-guide";
import { ThinkingProgressPanel } from "@/components/drawings/thinking-progress-panel";
import { FixtureManufacturerDocLinkCell } from "@/components/drawings/fixture-manufacturer-doc-link-cell";
import { FixtureProductImageCell } from "@/components/drawings/fixture-product-image-cell";
import { pruneUnknownConfigurationItems } from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import {
  buildManufacturerVerificationGapSummary,
  verificationIssuesForEnrichment,
} from "@/lib/services/fixtureManufacturerVerificationIssues";
import { buildOrderCodeGuideBreakdown, orderCodeHasGuidePlaceholders } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import {
  hitlManufacturerUrlHints,
  manufacturerOutboundLinksVisible,
  urlsFailedVerification,
} from "@/lib/services/fixtureManufacturerCompletion.service";
import {
  isHeadlessOemDiscovery,
  isUserProvidedManufacturerEnrichment,
} from "@/lib/services/fixtureManufacturerHeadlessDiscovery";
import {
  fixtureDialogDataEntries,
  OEM_REVIEW_FIELD_CLASS,
  OEM_REVIEW_FIELD_TITLE,
} from "@/lib/services/fixtureScheduleFieldProvenance.service";
import {
  isLikelySpecDocumentUrl,
  lookupKnownManufacturerDomain,
  normalizeManufacturerCatalogUrl,
  resolveOfficialManufacturerDomainHint,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  FixtureManufacturerEnrichment,
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import type {
  FixtureManufacturerReprocessHints,
  FixtureManufacturerReprocessHintsForm,
  ManufacturerReprocessPhase,
} from "@/schemas/fixtureManufacturerReprocess";
import {
  advanceManufacturerReprocessStep,
  failManufacturerReprocessStep,
  initManufacturerReprocessThinkingSteps,
  manufacturerReprocessUsesProvidedUrls,
} from "@/schemas/fixtureManufacturerReprocess";
import type { ExtractionThinkingStep } from "@/schemas/fixtureSchedule";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import { cn } from "@/lib/utils";

function statusLabel(status: FixtureManufacturerEnrichment["status"]): string {
  switch (status) {
    case "verified":
      return "Verified";
    case "incomplete":
      return "Incomplete";
    case "low_confidence":
      return "Low confidence";
    case "reseller_blocked":
      return "Reseller blocked";
    case "not_found":
      return "Not found";
    case "error":
      return "Error";
    default:
      return status;
  }
}

function showEnrichmentOutboundLinks(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  return manufacturerOutboundLinksVisible(enrichment);
}

function openReviewItemCount(
  enrichment: FixtureManufacturerEnrichment,
  scheduleModel: string
): number {
  return pruneUnknownConfigurationItems(
    scheduleModel || enrichment.scheduleModel || "",
    enrichment
  ).length;
}

function enrichmentDialogLabel(
  enrichment: FixtureManufacturerEnrichment | undefined,
  scheduleModel = ""
): string {
  if (!enrichment) return "Not looked up";
  if (
    enrichment.status === "verified" &&
    openReviewItemCount(enrichment, scheduleModel) > 0
  ) {
    return "Verified · review needed";
  }
  if (enrichment.status === "incomplete") {
    const pct = Math.round((enrichment.modelConfigurationCompleteness ?? 0) * 100);
    return pct > 0 ? `Almost done · ${pct}% confirmed` : "Needs a few details";
  }
  return statusLabel(enrichment.status);
}

function statusConfig(status: FixtureManufacturerEnrichment["status"]): {
  Icon: React.ComponentType<{ className?: string }>;
  buttonClass: string;
  iconClass: string;
} {
  switch (status) {
    case "verified":
      return {
        Icon: CircleCheckIcon,
        buttonClass:
          "text-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-600 dark:text-emerald-500",
        iconClass: "text-emerald-600 dark:text-emerald-500",
      };
    case "incomplete":
      return {
        Icon: CircleHelpIcon,
        buttonClass:
          "text-sky-600 hover:bg-sky-500/10 hover:text-sky-600 dark:text-sky-500",
        iconClass: "text-sky-600 dark:text-sky-500",
      };
    case "low_confidence":
      return {
        Icon: CircleHelpIcon,
        buttonClass:
          "text-amber-600 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-500",
        iconClass: "text-amber-600 dark:text-amber-500",
      };
    case "reseller_blocked":
      return {
        Icon: BanIcon,
        buttonClass:
          "text-amber-600 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-500",
        iconClass: "text-amber-600 dark:text-amber-500",
      };
    case "not_found":
      return {
        Icon: SearchXIcon,
        buttonClass: "text-destructive hover:bg-destructive/10 hover:text-destructive",
        iconClass: "text-destructive",
      };
    case "error":
      return {
        Icon: TriangleAlertIcon,
        buttonClass: "text-destructive hover:bg-destructive/10 hover:text-destructive",
        iconClass: "text-destructive",
      };
    default:
      return {
        Icon: AlertCircleIcon,
        buttonClass: "text-muted-foreground",
        iconClass: "text-muted-foreground",
      };
  }
}

function needsSiteDomainHint(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  if (!enrichment) return true;
  if (enrichment.status === "not_found") return true;
  const notes = enrichment.notes?.toLowerCase() ?? "";
  return notes.includes("could not resolve official manufacturer");
}

function needsUrlHints(enrichment: FixtureManufacturerEnrichment | undefined): boolean {
  if (!enrichment) return false;
  return (
    enrichment.status === "error" ||
    enrichment.status === "low_confidence" ||
    enrichment.status === "reseller_blocked" ||
    (enrichment.status === "not_found" && !needsSiteDomainHint(enrichment))
  );
}

function hintStr(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function hintsDiffer(
  a: FixtureManufacturerReprocessHintsForm,
  b: FixtureManufacturerReprocessHintsForm
): boolean {
  return (
    hintStr(a.manufacturer).toLowerCase() !== hintStr(b.manufacturer).toLowerCase() ||
    hintStr(a.model) !== hintStr(b.model) ||
    hintStr(a.officialManufacturerDomain).toLowerCase() !==
      hintStr(b.officialManufacturerDomain).toLowerCase() ||
    hintStr(a.productPageUrl) !== hintStr(b.productPageUrl) ||
    hintStr(a.specSheetUrl) !== hintStr(b.specSheetUrl)
  );
}

function isBotProtectedEnrichment(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  if (!enrichment) return false;
  const notes = enrichment.notes?.toLowerCase() ?? "";
  const issues = (enrichment.verificationIssues ?? []).join(" ").toLowerCase();
  return /bot-protected|cloudflare|datadome|imperva|akamai|blocked automated fetch/.test(
    `${notes} ${issues}`
  );
}

function isSpecNotFindableEnrichment(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  if (!enrichment) return false;
  if (enrichment.specSheetUrl?.trim()) return false;
  if (!enrichment.productPageUrl?.trim()) return false;
  const notes = enrichment.notes?.toLowerCase() ?? "";
  return /llm web search returned no spec sheet|llm search found .* candidate.* no verified pdf|no peer url pattern detected|cross-fixture rescue:.*no pdf resolved/.test(
    notes
  );
}

function isUrlVerificationFailed(
  enrichment: FixtureManufacturerEnrichment | undefined
): boolean {
  if (!enrichment) return false;
  if (enrichment.status === "verified") return false;
  const issues = (enrichment.verificationIssues ?? []).join(" ").toLowerCase();
  return /cross-check failed|schedule model.*not found|not on the brand|not found on saved manufacturer/.test(
    issues
  );
}

type HitlUrlHints = { productPageUrl?: string | null; specSheetUrl?: string | null };

function hitlUrlHintFilled(value: string | null | undefined): boolean {
  return Boolean(value?.trim());
}

function hitlTrustedSpecUrl(
  enrichment: FixtureManufacturerEnrichment | undefined,
  hints?: HitlUrlHints
): boolean {
  if (hitlUrlHintFilled(hints?.specSheetUrl)) return true;
  const spec = enrichment?.specSheetUrl?.trim();
  if (!spec) return false;
  if (!enrichment) return false;
  if (urlsFailedVerification(enrichment) && !isHeadlessOemDiscovery(enrichment)) {
    return isUserProvidedManufacturerEnrichment(enrichment.notes);
  }
  return true;
}

function hitlRetryGuidance(
  enrichment: FixtureManufacturerEnrichment | undefined,
  hints: HitlUrlHints | undefined,
  scheduleModel: string
): {
  title: string;
  intro: string;
  bullets: string[];
  modelComparison?: { schedule: string; resolved: string };
} {
  if (!enrichment) {
    return {
      title: "Add details to run lookup",
      intro: "Manufacturer lookup did not run for this row.",
      bullets: [
        "Confirm manufacturer name and model # from the schedule.",
        "Optional: paste the official product or spec sheet URL on the manufacturer site.",
      ],
    };
  }

  const gapSummary = buildManufacturerVerificationGapSummary(
    enrichment,
    scheduleModel,
    hints
  );
  if (gapSummary.gaps.length > 0 || gapSummary.actions.length > 0 || gapSummary.modelComparison) {
    return {
      title: gapSummary.title,
      intro: gapSummary.intro,
      bullets: [...gapSummary.gaps, ...gapSummary.actions],
      modelComparison: gapSummary.modelComparison,
    };
  }

  if (enrichment.status === "verified") {
    return {
      title: "Verified",
      intro: gapSummary.intro,
      bullets: [
        "Order code and OEM specs passed verification.",
        "Re-run lookup only if you corrected URLs or want refreshed specs.",
      ],
    };
  }

  if (isUrlVerificationFailed(enrichment)) {
    return {
      title: "These links may be the wrong product",
      intro:
        "The model number on this row doesn't appear on the saved product page or spec sheet. The links are probably for a different fixture.",
      bullets: [
        "Open the product page URL and check it matches this row.",
        "Search the manufacturer's website for the model number or product name.",
        "Paste the correct product page or spec sheet link below.",
        "Click Retry lookup.",
      ],
    };
  }

  if (isBotProtectedEnrichment(enrichment) || isSpecNotFindableEnrichment(enrichment)) {
    const cf = isBotProtectedEnrichment(enrichment);
    const rejectedUrls =
      Boolean(enrichment) &&
      urlsFailedVerification(enrichment) &&
      !isHeadlessOemDiscovery(enrichment) &&
      !isUserProvidedManufacturerEnrichment(enrichment.notes);
    const hasSpec = hitlTrustedSpecUrl(enrichment, hints);

    if (cf && rejectedUrls) {
      return {
        title: "We couldn't open those links automatically",
        intro:
          "Peerless / Acuity's website blocked our automatic check, so those URLs were cleared. Please paste the links again from your browser.",
        bullets: [
          "On the manufacturer's site, find this fixture by model number or name.",
          "Copy the product page URL from your browser's address bar.",
          "On that page, open Downloads and copy the spec sheet (PDF) link.",
          "Paste both links below and click Retry lookup.",
        ],
      };
    }

    if (cf && hasSpec) {
      return {
        title: "Links saved — click Retry to finish",
        intro:
          "The manufacturer's website blocks quick automatic downloads, but your product page and spec sheet links look good. Click Retry lookup and we'll open them in a real browser to read the spec and fill in the details.",
        bullets: [
          "Check that both URLs below are for the right fixture.",
          "Fix either link if something looks wrong.",
          "Click Retry lookup — this may take 15–30 seconds while we read the spec sheet.",
        ],
      };
    }

    return {
      title: cf
        ? "We need the spec sheet link from you"
        : "We couldn't find the spec sheet automatically",
      intro: cf
        ? "We found the product page, but the manufacturer's site uses bot protection — we can't read the Downloads section on our own. Please copy the spec sheet PDF link from your browser."
        : "The product page exists, but the spec sheet PDF isn't linked in a way search can find. Please copy the PDF link from the Downloads section on the product page.",
      bullets: [
        "Open the product page in a new browser tab.",
        "Find Downloads or Documentation.",
        "Right-click the spec / data sheet PDF → Copy link address.",
        "Paste that URL in Spec sheet URL below, then click Retry lookup.",
      ],
    };
  }

  if (needsSiteDomainHint(enrichment)) {
    return {
      title: "Add manufacturer website",
      intro: "We could not find the official site for this brand.",
      bullets: [
        "Enter the correct manufacturer name and model # if the schedule has typos.",
        "Add the official manufacturer domain (e.g. acuitybrands.com for Peerless).",
        "Or paste a product or spec sheet URL on that manufacturer’s site.",
      ],
    };
  }

  if (enrichment.status === "reseller_blocked") {
    return {
      title: "Add an official manufacturer link",
      intro: "Previous links were on a distributor or reseller site.",
      bullets: [
        "Paste the product page or spec sheet URL from the manufacturer’s own website.",
        "Fix model # or manufacturer only if the schedule value is wrong.",
      ],
    };
  }

  if (needsUrlHints(enrichment)) {
    return {
      title: "Need spec sheet PDF",
      intro:
        "Find the OEM cut sheet PDF on the manufacturer site. We read the ordering guide and check each segment of the order code.",
      bullets: [
        "Search acuitybrands.com for the series code (e.g. OPM4) if auto-lookup fails.",
        "Paste the spec sheet PDF link below, then click Retry lookup.",
        "We confirm the model # segment-by-segment against the ordering guide — product page is optional.",
      ],
    };
  }

  return {
    title: "Correct schedule values",
    intro: "Update a field below, then retry.",
    bullets: ["Fix manufacturer or model # if the schedule has typos."],
  };
}

type ManufacturerBannerTone = "amber" | "sky" | "destructive" | "muted" | "emerald";

function manufacturerStatusBannerTone(
  enrichment: FixtureManufacturerEnrichment | undefined,
  scheduleModel = ""
): ManufacturerBannerTone {
  if (!enrichment) return "muted";
  switch (enrichment.status) {
    case "error":
    case "not_found":
      return "destructive";
    case "verified":
      return openReviewItemCount(enrichment, scheduleModel) > 0 ? "amber" : "emerald";
    case "incomplete":
      return "sky";
    case "reseller_blocked":
    case "low_confidence":
      return "amber";
    default:
      return "amber";
  }
}

function manufacturerStatusBannerTitle(
  enrichment: FixtureManufacturerEnrichment | undefined,
  scheduleModel = ""
): string {
  if (!enrichment) return "Manufacturer lookup";
  switch (enrichment.status) {
    case "not_found":
      return "Not found";
    case "error":
      return "Error";
    case "low_confidence":
      return "Low confidence";
    case "incomplete": {
      const pct = Math.round((enrichment.modelConfigurationCompleteness ?? 0) * 100);
      return pct > 0 ? `Almost done · ${pct}% confirmed` : "Needs a few details";
    }
    case "reseller_blocked":
      return "Reseller blocked";
    case "verified":
      return openReviewItemCount(enrichment, scheduleModel) > 0
        ? "Verified · review needed"
        : "Verified";
    default:
      return statusLabel(enrichment.status);
  }
}

const MANUFACTURER_BANNER_STYLES: Record<
  ManufacturerBannerTone,
  { box: string; title: string; action: string }
> = {
  amber: {
    box: "rounded-md border border-amber-500/35 bg-amber-500/5 px-3 py-2.5 text-xs",
    title: "font-medium text-amber-900 dark:text-amber-100",
    action:
      "mt-3 h-7 border-amber-500/40 bg-background/60 text-xs text-amber-950 hover:bg-amber-500/10 dark:text-amber-100",
  },
  sky: {
    box: "rounded-md border border-sky-500/30 bg-sky-500/5 px-3 py-2.5 text-xs",
    title: "font-medium text-sky-950 dark:text-sky-100",
    action:
      "mt-3 h-7 border-sky-500/40 bg-background/60 text-xs text-sky-950 hover:bg-sky-500/10 dark:text-sky-100",
  },
  emerald: {
    box: "rounded-md border border-emerald-500/35 bg-emerald-500/5 px-3 py-2.5 text-xs",
    title: "font-medium text-emerald-900 dark:text-emerald-100",
    action:
      "mt-3 h-7 border-emerald-500/40 bg-background/60 text-xs text-emerald-950 hover:bg-emerald-500/10 dark:text-emerald-100",
  },
  destructive: {
    box: "rounded-md border border-destructive/35 bg-destructive/5 px-3 py-2.5 text-xs",
    title: "font-medium text-destructive dark:text-red-200",
    action:
      "mt-3 h-7 border-destructive/40 bg-background/60 text-xs text-destructive hover:bg-destructive/10 dark:text-red-200",
  },
  muted: {
    box: "rounded-md border bg-muted/30 px-3 py-2.5 text-xs",
    title: "font-medium text-foreground",
    action: "mt-3 h-7 text-xs",
  },
};

function hitlGuidanceBannerTone(
  enrichment: FixtureManufacturerEnrichment | undefined,
  scheduleModel = ""
): ManufacturerBannerTone {
  return manufacturerStatusBannerTone(enrichment, scheduleModel);
}

function showResolvedCatalogBanner(
  enrichment: FixtureManufacturerEnrichment | undefined,
  scheduleModel: string,
  finalizedModel?: string | null
): boolean {
  const resolved = finalizedModel?.trim() || enrichment?.resolvedModel?.trim();
  if (!resolved) return false;
  if (orderCodeHasGuidePlaceholders(resolved)) return true;
  if (enrichment?.modelResolutionNotes?.trim()) return true;
  return resolved.toUpperCase() !== scheduleModel.trim().toUpperCase();
}

function resolvedCatalogDiffersFromSchedule(
  resolved: string,
  scheduleModel: string
): boolean {
  return resolved.toUpperCase() !== scheduleModel.trim().toUpperCase();
}

export function FixtureManufacturerEnrichmentCell({
  line,
  enrichment,
  tag,
  extractionRunId,
  drawingUploadId,
  disabled,
  onLineUpdated,
}: {
  line: FixtureScheduleLineDraft;
  enrichment?: FixtureManufacturerEnrichment;
  tag?: string;
  extractionRunId?: string;
  drawingUploadId?: string;
  disabled?: boolean;
  onLineUpdated?: (line: FixtureScheduleLineDraft) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [hitlOpen, setHitlOpen] = React.useState(false);
  const [reprocessing, setReprocessing] = React.useState(false);
  const [reprocessSteps, setReprocessSteps] = React.useState<
    ExtractionThinkingStep[] | null
  >(null);
  const [localEnrichment, setLocalEnrichment] = React.useState(enrichment);
  const [hints, setHints] = React.useState<FixtureManufacturerReprocessHintsForm>({});
  const [baselineHints, setBaselineHints] =
    React.useState<FixtureManufacturerReprocessHintsForm>({});

  React.useEffect(() => {
    if (!open) setHitlOpen(false);
  }, [open]);

  React.useEffect(() => {
    setLocalEnrichment(enrichment);
  }, [enrichment]);

  React.useEffect(() => {
    if (!open) return;
    const urlHints = hitlManufacturerUrlHints(localEnrichment);
    const initial: FixtureManufacturerReprocessHintsForm = {
      manufacturer: line.manufacturer ?? "",
      model: scheduleModelNumber(line) ?? "",
      officialManufacturerDomain:
        lookupKnownManufacturerDomain(line.manufacturer ?? "") ??
        resolveOfficialManufacturerDomainHint(localEnrichment),
      productPageUrl: urlHints.productPageUrl,
      specSheetUrl: urlHints.specSheetUrl,
    };
    setHints(initial);
    setBaselineHints(initial);
  }, [open, line, localEnrichment]);

  const hasNewHintInfo = React.useMemo(
    () => hintsDiffer(hints, baselineHints),
    [hints, baselineHints]
  );
  const scheduleModel = scheduleModelNumber(line) ?? "";
  const retryGuidance = React.useMemo(
    () => hitlRetryGuidance(localEnrichment, hints, scheduleModel),
    [localEnrichment, hints, scheduleModel]
  );
  const hitlGuidanceBanner = React.useMemo(() => {
    const tone = hitlGuidanceBannerTone(localEnrichment, scheduleModel);
    return MANUFACTURER_BANNER_STYLES[tone];
  }, [localEnrichment, scheduleModel]);
  const verificationStatusBanner = React.useMemo(() => {
    const tone = manufacturerStatusBannerTone(localEnrichment, scheduleModel);
    return {
      ...MANUFACTURER_BANNER_STYLES[tone],
      heading: manufacturerStatusBannerTitle(localEnrichment, scheduleModel),
    };
  }, [localEnrichment, scheduleModel]);
  const displayTag = tag ?? line.tag;
  const resolvedCatalogBanner = MANUFACTURER_BANNER_STYLES.sky;
  const orderCodeGuide = React.useMemo(
    () => buildOrderCodeGuideBreakdown(scheduleModel, localEnrichment),
    [scheduleModel, localEnrichment]
  );
  const showOrderCodeGuide = shouldShowOrderCodeGuide(orderCodeGuide);
  const resolvedModel = localEnrichment?.resolvedModel?.trim() ?? "";
  const displayResolvedModel =
    orderCodeGuide?.finalizedModel?.trim() ||
    (orderCodeHasGuidePlaceholders(resolvedModel) ? resolvedModel : "") ||
    resolvedModel;
  const showResolvedCatalog = showResolvedCatalogBanner(
    localEnrichment,
    scheduleModel,
    displayResolvedModel
  );

  const toolbarIdentityLabel = React.useMemo(() => {
    const manufacturer = line.manufacturer?.trim();
    const productName =
      scheduleProductName(line) ||
      localEnrichment?.filledFields?.productName?.trim() ||
      "";
    const identity = [manufacturer, productName].filter(Boolean).join(", ");
    if (displayTag && identity) return `${displayTag} - ${identity}`;
    if (displayTag) return displayTag;
    return identity || null;
  }, [displayTag, line, localEnrichment]);
  const verificationIssues = React.useMemo(() => {
    if (!localEnrichment) return [];
    if (localEnrichment.status === "verified") return [];
    return verificationIssuesForEnrichment(localEnrichment, scheduleModel);
  }, [localEnrichment, scheduleModel]);
  const linkEnrichment = React.useMemo((): FixtureManufacturerEnrichment | null => {
    const product =
      hints.productPageUrl?.trim() || localEnrichment?.productPageUrl?.trim() || null;
    const spec =
      hints.specSheetUrl?.trim() || localEnrichment?.specSheetUrl?.trim() || null;
    if (!localEnrichment && !product && !spec) return null;
    return {
      ...(localEnrichment ?? {
        status: "not_found" as const,
        confidence: 0,
        searchedAt: new Date().toISOString(),
      }),
      productPageUrl: product,
      specSheetUrl: spec,
    };
  }, [localEnrichment, hints.productPageUrl, hints.specSheetUrl]);

  // Human-assisted reprocess panel is shown on every row that has a row update
  // hook — including verified ones (the user may want to re-run after agent
  // improvements, or paste a spec sheet URL we couldn't discover).
  const hitlEnabled = Boolean(extractionRunId && onLineUpdated && !disabled);
  const showHitl = hitlEnabled && open;
  const isCoreVerified = Boolean(
    localEnrichment?.status === "verified" &&
      Math.round((localEnrichment.confidence || 0) * 100) >= 100
  );

  if (!localEnrichment && !hitlEnabled) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  const primary = showEnrichmentOutboundLinks(localEnrichment)
    ? localEnrichment?.primaryDocumentUrl
    : null;
  const rawSpec = localEnrichment?.specSheetUrl?.trim();
  const normalizedSpec = rawSpec ? normalizeManufacturerCatalogUrl(rawSpec) : null;
  const spec =
    showEnrichmentOutboundLinks(localEnrichment) &&
    normalizedSpec &&
    isLikelySpecDocumentUrl(normalizedSpec)
      ? normalizedSpec
      : null;
  const product = showEnrichmentOutboundLinks(localEnrichment)
    ? normalizeManufacturerCatalogUrl(localEnrichment?.productPageUrl?.trim()) ||
      (normalizedSpec && !spec ? normalizedSpec : null)
    : null;
  const proofPageCaptureId = localEnrichment?.proofPageStoredFileId;
  const proofDocumentUrl =
    localEnrichment?.proofPageUrl &&
    !proofPageCaptureId
      ? localEnrichment.proofPageUrl
      : null;
  const hasProofArtifacts = Boolean(
    proofPageCaptureId ||
      proofDocumentUrl ||
      localEnrichment?.proofImageStoredFileId ||
      line.agentZoneRects?.length
  );
  const confidencePct =
    localEnrichment && localEnrichment.confidence > 0
      ? `${Math.round(localEnrichment.confidence * 100)}%`
      : null;
  const label = enrichmentDialogLabel(localEnrichment, scheduleModel);
  const tooltip = confidencePct ? `${label} (${confidencePct})` : label;
  const { Icon, buttonClass, iconClass } = localEnrichment
    ? statusConfig(localEnrichment.status)
    : {
        Icon: CircleHelpIcon,
        buttonClass: "text-muted-foreground hover:bg-muted hover:text-foreground",
        iconClass: "text-muted-foreground",
      };

  const fixtureDataEntries = React.useMemo(
    () => fixtureDialogDataEntries(line, localEnrichment),
    [line, localEnrichment]
  );

  async function onReprocess() {
    if (!extractionRunId || !onLineUpdated) return;

    const hintsPayload: FixtureManufacturerReprocessHints = {
      manufacturer: hints.manufacturer || null,
      model: hints.model || null,
      catalogNumber: null,
      officialManufacturerDomain: hints.officialManufacturerDomain || null,
      productPageUrl: hints.productPageUrl ?? null,
      specSheetUrl: hints.specSheetUrl ?? null,
    };

    const usesProvidedUrls = manufacturerReprocessUsesProvidedUrls(hintsPayload);
    let steps = initManufacturerReprocessThinkingSteps(hintsPayload);
    setReprocessSteps(steps);
    setHitlOpen(true);
    setReprocessing(true);

    let workingLine = line;
    let site: OfficialManufacturerSite | undefined;
    let search: OpenAiFixtureManufacturerSearch | undefined;

    const failAt = (stepId: string, message: string) => {
      setReprocessSteps((prev) =>
        prev ? failManufacturerReprocessStep(prev, stepId, message) : prev
      );
      toast.error(message);
    };

    const runPhase = async (
      phase: ManufacturerReprocessPhase,
      activeStepId: string,
      nextStepId: string | null
    ) => {
      const res = await reprocessManufacturerEnrichmentPhaseAction({
        extractionRunId,
        phase,
        line: workingLine,
        hints: hintsPayload,
        site,
        search,
      });
      if (!res.ok) {
        failAt(activeStepId, res.error);
        return false;
      }
      workingLine = res.line;
      if (res.site !== undefined) site = res.site;
      if (res.search !== undefined) search = res.search;
      steps = advanceManufacturerReprocessStep(steps, activeStepId, nextStepId);
      setReprocessSteps([...steps]);
      return true;
    };

    try {
      if (!(await runPhase("prepare", "apply_hints", "resolve_site"))) return;

      if (!(await runPhase("resolve_site", "resolve_site", usesProvidedUrls ? "verify_urls" : "search_model"))) {
        return;
      }

      if (usesProvidedUrls) {
        if (!(await runPhase("capture_urls", "verify_urls", "capture_proof"))) return;
        steps = advanceManufacturerReprocessStep(steps, "capture_proof", "update_row");
        setReprocessSteps([...steps]);
      } else if (!site) {
        steps = advanceManufacturerReprocessStep(steps, "search_model", "update_row");
        setReprocessSteps([...steps]);
      } else {
        if (!(await runPhase("search", "search_model", "capture_proof"))) return;
        if (search) {
          if (!(await runPhase("capture_proof", "capture_proof", "fill_specs"))) return;
          steps = advanceManufacturerReprocessStep(steps, "fill_specs", "update_row");
          setReprocessSteps([...steps]);
        } else {
          steps = advanceManufacturerReprocessStep(steps, "capture_proof", "update_row");
          setReprocessSteps([...steps]);
        }
      }

      if (!(await runPhase("finalize", "update_row", null))) return;
      steps = advanceManufacturerReprocessStep(steps, "update_row", null);
      setReprocessSteps([...steps]);

      setLocalEnrichment(workingLine.manufacturerEnrichment);
      setBaselineHints({ ...hints });
      onLineUpdated(workingLine);
      if (workingLine.manufacturerEnrichment?.status === "verified") {
        toast.success(`Verified manufacturer data for ${displayTag}`);
      } else {
        toast.message(`Lookup updated for ${displayTag}`, {
          description: statusLabel(
            workingLine.manufacturerEnrichment?.status ?? "not_found"
          ),
        });
      }
    } finally {
      setReprocessing(false);
      window.setTimeout(() => setReprocessSteps(null), 2400);
    }
  }

  const manufacturerTitleToolbar = (
    <>
      <span className="min-w-0 truncate">
        {toolbarIdentityLabel ??
          `Manufacturer web${displayTag ? ` — ${displayTag}` : ""}`}
      </span>
      <div
        className="flex shrink-0 items-center gap-0.5"
        role="toolbar"
        aria-label="Manufacturer links"
      >
        <FixtureManufacturerDocLinkCell
          kind="product"
          tag={displayTag}
          enrichment={linkEnrichment}
          iconSize="md"
        />
        <FixtureManufacturerDocLinkCell
          kind="spec"
          tag={displayTag}
          enrichment={linkEnrichment}
          iconSize="md"
        />
        <FixtureProductImageCell
          tag={displayTag}
          line={{ ...line, manufacturerEnrichment: linkEnrichment }}
          enrichment={linkEnrichment ?? undefined}
          drawingUploadId={drawingUploadId}
          iconSize="md"
        />
      </div>
    </>
  );

  const manufacturerDialogHeader = (
    <DialogHeader className="shrink-0 pr-0">
      <div className="flex items-center gap-2">
        <DialogTitle className="flex min-w-0 flex-1 items-center gap-2">
          {manufacturerTitleToolbar}
        </DialogTitle>
        {hitlOpen ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label="Back to fixture details"
            disabled={reprocessing}
            onClick={() => setHitlOpen(false)}
          >
            <ChevronLeftIcon className="size-4" />
          </Button>
        ) : (
          <DialogClose
            render={<Button variant="ghost" size="icon-sm" className="shrink-0" />}
          >
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DialogClose>
        )}
      </div>
    </DialogHeader>
  );

  return (
    <div className="flex justify-center">
    <TooltipProvider delay={300}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn("size-8 shrink-0", buttonClass)}
              onClick={() => setOpen(true)}
              aria-label={`${tooltip}${displayTag ? ` — ${displayTag}` : ""}`}
            />
          }
        >
          <Icon className="size-4" />
        </TooltipTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && reprocessing) return;
          setOpen(next);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex w-[min(44rem,96vw)] max-h-[min(94dvh,calc(100dvh-2rem))] max-w-none flex-col gap-4 overflow-y-auto p-6"
        >
          {hitlOpen ? (
            <>
              {manufacturerDialogHeader}
              <div className="flex flex-col gap-3 pr-1">
                <div className={hitlGuidanceBanner.box} role="status">
                  <p className={hitlGuidanceBanner.title}>{retryGuidance.title}</p>
                  <p className="mt-1 text-muted-foreground">{retryGuidance.intro}</p>
                  {retryGuidance.modelComparison && !showOrderCodeGuide ? (
                    <div className="mt-2 flex flex-col gap-2">
                      <div className="min-w-0 rounded border border-border/60 bg-background/40 px-2 py-1.5">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Schedule
                        </p>
                        <p className="mt-0.5 break-all font-mono text-[11px] leading-snug text-foreground">
                          {retryGuidance.modelComparison.schedule}
                        </p>
                      </div>
                      <div className="min-w-0 rounded border border-border/60 bg-background/40 px-2 py-1.5">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Resolved (OEM)
                        </p>
                        <p className="mt-0.5 break-all font-mono text-[11px] leading-snug text-foreground">
                          {retryGuidance.modelComparison.resolved}
                        </p>
                      </div>
                    </div>
                  ) : localEnrichment?.modelConfigurationCompleteness != null &&
                    scheduleModel.trim() ? (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      Order code{" "}
                      {Math.round(localEnrichment.modelConfigurationCompleteness * 100)}% confirmed
                      {localEnrichment.unknownConfigurationItems?.length
                        ? ` — ${localEnrichment.unknownConfigurationItems.length} segment(s) still open on the spec sheet`
                        : " — spec sheet PDF needed to finish"}
                    </p>
                  ) : null}
                  {retryGuidance.bullets.length > 0 ? (
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                      {retryGuidance.bullets.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                {showOrderCodeGuide ? (
                  <ManufacturerOrderCodeGuide breakdown={orderCodeGuide} compact />
                ) : null}
                <div className="grid gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`hitl-mfr-${displayTag}`}>Manufacturer</Label>
                    <Input
                      id={`hitl-mfr-${displayTag}`}
                      className="h-8 text-xs"
                      value={hints.manufacturer ?? ""}
                      onChange={(e) =>
                        setHints((h) => ({ ...h, manufacturer: e.target.value }))
                      }
                      disabled={reprocessing}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`hitl-model-${displayTag}`}>Model # (from schedule)</Label>
                    <Input
                      id={`hitl-model-${displayTag}`}
                      className="h-8 text-xs"
                      value={hints.model ?? ""}
                      onChange={(e) => setHints((h) => ({ ...h, model: e.target.value }))}
                      disabled={reprocessing}
                    />
                  </div>
                  {needsSiteDomainHint(localEnrichment) ? (
                    <div className="space-y-1.5">
                      <Label htmlFor={`hitl-domain-${displayTag}`}>
                        Official manufacturer domain
                      </Label>
                      <Input
                        id={`hitl-domain-${displayTag}`}
                        className="h-8 text-xs"
                        placeholder="e.g. acuitybrands.com"
                        value={hints.officialManufacturerDomain ?? ""}
                        onChange={(e) =>
                          setHints((h) => ({
                            ...h,
                            officialManufacturerDomain: e.target.value,
                          }))
                        }
                        disabled={reprocessing}
                      />
                    </div>
                  ) : null}
                  <div className="space-y-1.5">
                    <Label htmlFor={`hitl-spec-${displayTag}`}>Spec sheet URL</Label>
                    <Input
                      id={`hitl-spec-${displayTag}`}
                      className="h-8 text-xs"
                      type="url"
                      placeholder="https://… (PDF or extensionless datasheet)"
                      value={hints.specSheetUrl ?? ""}
                      onChange={(e) =>
                        setHints((h) => ({ ...h, specSheetUrl: e.target.value }))
                      }
                      disabled={reprocessing}
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Primary source for verifying the order code. Paste here if the agent
                      could not auto-discover one.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`hitl-product-${displayTag}`}>
                      Product page URL{" "}
                      <span className="font-normal text-muted-foreground">(optional)</span>
                    </Label>
                    <Input
                      id={`hitl-product-${displayTag}`}
                      className="h-8 text-xs"
                      type="url"
                      placeholder="https://…"
                      value={hints.productPageUrl ?? ""}
                      onChange={(e) =>
                        setHints((h) => ({ ...h, productPageUrl: e.target.value }))
                      }
                      disabled={reprocessing}
                    />
                  </div>
                </div>
                <div className="space-y-3">
                  {reprocessSteps ? (
                    <ThinkingProgressPanel
                      steps={reprocessSteps}
                      ariaLabel="Manufacturer lookup progress"
                      completeMessage="Lookup complete"
                    />
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    disabled={reprocessing}
                    onClick={() => void onReprocess()}
                  >
                    {reprocessing
                      ? "Running lookup…"
                      : hasNewHintInfo
                        ? "Retry with updated info"
                        : "Retry lookup"}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
          {manufacturerDialogHeader}

          <div className="flex flex-col gap-3 pr-1">
              {verificationIssues.length > 0 ? (
                <div className={verificationStatusBanner.box} role="status">
                  <p className={verificationStatusBanner.title}>
                    {verificationStatusBanner.heading}
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                    {verificationIssues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                  {showHitl && !hitlOpen && !reprocessing ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={verificationStatusBanner.action}
                      onClick={() => setHitlOpen(true)}
                    >
                      {isBotProtectedEnrichment(localEnrichment) ||
                      needsUrlHints(localEnrichment)
                        ? "Paste spec sheet URL"
                        : "Fix manufacturer lookup"}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {showOrderCodeGuide ? (
                <ManufacturerOrderCodeGuide breakdown={orderCodeGuide} />
              ) : null}

              {showResolvedCatalog && !showOrderCodeGuide ? (
                <div className={resolvedCatalogBanner.box} role="status">
                  <p className={resolvedCatalogBanner.title}>OEM catalog # (resolved)</p>
                  <p className="mt-1 font-mono text-foreground">{displayResolvedModel}</p>
                  {scheduleModel &&
                  resolvedCatalogDiffersFromSchedule(displayResolvedModel, scheduleModel) ? (
                    <div className="mt-1 text-muted-foreground">
                      <p>Schedule had:</p>
                      <p className="mt-0.5 font-mono text-foreground">{scheduleModel}</p>
                    </div>
                  ) : null}
                  {localEnrichment?.modelResolutionNotes ? (
                    <p className="mt-2 text-muted-foreground">
                      {localEnrichment.modelResolutionNotes}
                    </p>
                  ) : resolvedCatalogDiffersFromSchedule(displayResolvedModel, scheduleModel) ? (
                    <p className="mt-2 text-muted-foreground">
                      Confirm the resolved order code matches your schedule — update the row
                      if the schedule text was wrong.
                    </p>
                  ) : null}
                  {showHitl && isCoreVerified && !hitlOpen && !reprocessing ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={resolvedCatalogBanner.action}
                      onClick={() => setHitlOpen(true)}
                    >
                      <RefreshCwIcon className="size-3.5" />
                      Re-run manufacturer lookup
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {!localEnrichment ? (
                <div className={MANUFACTURER_BANNER_STYLES.muted.box} role="status">
                  <p className={MANUFACTURER_BANNER_STYLES.muted.title}>Lookup not run</p>
                  <p className="mt-1 text-muted-foreground">
                    Automatic manufacturer lookup did not run or was skipped for this row.
                  </p>
                </div>
              ) : null}

              {localEnrichment &&
              !spec &&
              product &&
              localEnrichment.status === "verified" &&
              !showResolvedCatalog ? (
                <div className={resolvedCatalogBanner.box} role="status">
                  <p className={resolvedCatalogBanner.title}>No spec sheet PDF on file</p>
                  <p className="mt-1 text-muted-foreground">
                    Specs were taken from the product page. Paste a spec sheet URL or re-run
                    lookup to discover one from the manufacturer site.
                  </p>
                  {showHitl && !hitlOpen && !reprocessing ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={resolvedCatalogBanner.action}
                      onClick={() => setHitlOpen(true)}
                    >
                      Paste spec sheet URL
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {localEnrichment &&
              !primary &&
              !hasProofArtifacts &&
              fixtureDataEntries.length === 0 &&
              verificationIssues.length === 0 &&
              !showResolvedCatalog ? (
                <div className={MANUFACTURER_BANNER_STYLES.destructive.box} role="status">
                  <p className={MANUFACTURER_BANNER_STYLES.destructive.title}>
                    No manufacturer links
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    No product page or spec sheet was found for this fixture.
                  </p>
                  {showHitl && !hitlOpen && !reprocessing ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={MANUFACTURER_BANNER_STYLES.destructive.action}
                      onClick={() => setHitlOpen(true)}
                    >
                      Fix manufacturer lookup
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {showHitl &&
              isCoreVerified &&
              !hitlOpen &&
              !reprocessing &&
              !showResolvedCatalog &&
              !(!spec && product && localEnrichment?.status === "verified") ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 w-fit justify-start gap-1.5 px-2 text-xs text-muted-foreground"
                  onClick={() => setHitlOpen(true)}
                >
                  <RefreshCwIcon className="size-3.5" />
                  Re-run manufacturer lookup
                </Button>
              ) : null}

              {fixtureDataEntries.length > 0 ? (
                <div className="rounded-md border">
                  <p className="border-b px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Fixture data
                  </p>
                  <dl className="divide-y text-xs">
                    {fixtureDataEntries.map((entry) => (
                      <div
                        key={entry.key}
                        className="grid grid-cols-[6rem_1fr] gap-2 px-3 py-1.5"
                      >
                        <dt className="text-muted-foreground">{entry.label}</dt>
                        <dd
                          className={cn(
                            "font-medium",
                            entry.fromOem && OEM_REVIEW_FIELD_CLASS
                          )}
                          title={entry.fromOem ? OEM_REVIEW_FIELD_TITLE : undefined}
                        >
                          {entry.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : null}
          </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
    </div>
  );
}