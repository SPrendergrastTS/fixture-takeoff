"use client";

import * as React from "react";

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  GlobeIcon,
  Loader2Icon,
} from "lucide-react";

import { ZoomPanImageViewport } from "@/components/drawings/zoom-pan-image-viewport";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { useCurrentReturnTo } from "@/hooks/use-current-return-to";
import { cn } from "@/lib/utils";
import {
  formatNumericDelta,
  matchExtractedOrderCodeValueToSpecOption,
  type ExtractToSpecOptionMatch,
} from "@/lib/services/spec-searcher/order-code-extract-matcher";
import {
  buildAssembledOrderCodeFromSelections,
  inferOrderCodeSelectionsFromExtractedValues,
  inferOrderCodeSelectionsFromModelNumber,
  oemEvidencePreviews,
  orderCodeBuilderSegments,
  resolveSpecSheetDisplayUrl,
  specSheetOpenUrl,
  type OemEvidencePreview as OemEvidencePreviewModel,
  type OrderCodeBuilderSegment,
} from "@/lib/services/spec-searcher/order-code-builder";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";
import type { PdfExtractedOrderCodeValues } from "@/lib/fixture-intake/order-code-extracted-values";

const UNSET_VALUE = "Select value";

function OemEvidenceThumbnail({
  previewSrc,
  alt,
  onEnlarge,
}: {
  previewSrc: string;
  alt: string;
  onEnlarge: () => void;
}) {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = React.useState<string | null>(null);
  const loadError = failedSrc === previewSrc;
  const isLoaded = loadedSrc === previewSrc;

  return (
    !loadError ? (
      <figure className="h-72 overflow-hidden rounded-md bg-background md:h-[22rem]">
        <button
          type="button"
          onClick={onEnlarge}
          className="relative block h-full w-full cursor-zoom-in text-left transition-colors hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Enlarge ${alt}`}
        >
          {!isLoaded ? (
            <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
            </span>
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewSrc}
            alt={alt}
            className={cn(
              "block h-full w-full bg-white object-contain object-center",
              !isLoaded ? "opacity-0" : null
            )}
            decoding="async"
            fetchPriority="high"
            loading="eager"
            onLoad={() => {
              setLoadedSrc(previewSrc);
            }}
            onError={() => {
              setFailedSrc(previewSrc);
            }}
          />
        </button>
      </figure>
    ) : null
  );
}

function OemEvidenceDialog({
  open,
  onOpenChange,
  evidence,
  alt,
  currentIndex,
  slideCount,
  onMove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  evidence: OemEvidencePreviewModel;
  alt: string;
  currentIndex: number;
  slideCount: number;
  onMove: (offset: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(96vw,1200px)] max-w-none gap-3 p-3 sm:max-w-none">
        <DialogHeader className="pr-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{evidence.dialogTitle}</span>
              {evidence.fullDocumentUrl ? (
                <a
                  href={evidence.fullDocumentUrl}
                  className="text-sm font-normal text-primary underline-offset-4 hover:underline"
                >
                  {evidence.fullDocumentLabel ?? "Open full document"}
                </a>
              ) : null}
            </DialogTitle>
            {slideCount > 1 ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Previous enlarged evidence"
                  onClick={() => onMove(-1)}
                >
                  <ChevronLeftIcon className="size-4" />
                </Button>
                <div className="min-w-10 text-center text-xs tabular-nums text-muted-foreground">
                  {currentIndex + 1} / {slideCount}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Next enlarged evidence"
                  onClick={() => onMove(1)}
                >
                  <ChevronRightIcon className="size-4" />
                </Button>
              </div>
            ) : null}
          </div>
        </DialogHeader>
        <div className="h-[min(75vh,900px)] overflow-hidden rounded-md bg-muted/20">
          <ZoomPanImageViewport
            key={evidence.enlargedSrc}
            src={evidence.enlargedSrc}
            alt={alt}
            className="h-full w-full"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OemEvidenceCarousel({
  evidences,
  fixtureTag,
  specSheetHref,
  specSheetDisplayUrl,
  productPageUrl,
}: {
  evidences: OemEvidencePreviewModel[];
  fixtureTag?: string | null;
  specSheetHref: string | null;
  specSheetDisplayUrl: string | null;
  productPageUrl: string | null;
}) {
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [enlargedOpen, setEnlargedOpen] = React.useState(false);
  const slideCount = evidences.length;
  const safeActiveIndex = slideCount > 0 ? Math.min(activeIndex, slideCount - 1) : 0;
  const activeEvidence = evidences[safeActiveIndex] ?? null;
  const activeAlt = activeEvidence ? evidenceAlt(activeEvidence) : "OEM evidence";
  const fixtureLabel = fixtureTag?.trim() || "Untitled fixture";

  if (!activeEvidence) return null;

  function moveEvidence(offset: number) {
    if (slideCount <= 1) return;
    setActiveIndex((current) => {
      const currentIndex = Math.min(current, slideCount - 1);
      return (currentIndex + offset + slideCount) % slideCount;
    });
  }

  return (
    <div className="space-y-1.5">
      <div className="flex h-7 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 self-center">
          <div className="flex h-7 min-w-0 items-center truncate text-lg font-semibold leading-none text-foreground">
            {fixtureLabel}
          </div>
          <div className="flex h-7 shrink-0 items-center gap-1 self-center">
            <OemEvidenceHeaderActionLink
              href={specSheetHref}
              label={`Open spec sheet for ${fixtureLabel}`}
              unavailableLabel={`Spec sheet not found for ${fixtureLabel}`}
              title={
                specSheetDisplayUrl
                  ? `Open spec sheet (${specSheetDisplayUrl})`
                  : "Open spec sheet"
              }
            >
              <FileTextIcon className="size-4 text-foreground" />
            </OemEvidenceHeaderActionLink>
            <OemEvidenceHeaderActionLink
              href={productPageUrl}
              label={`Open product page for ${fixtureLabel}`}
              unavailableLabel={`Product page not found for ${fixtureLabel}`}
              title={
                productPageUrl ? `Open product page (${productPageUrl})` : "Open product page"
              }
            >
              <GlobeIcon className="size-4 text-foreground" />
            </OemEvidenceHeaderActionLink>
          </div>
        </div>
        {slideCount > 1 ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Previous evidence"
              onClick={() => moveEvidence(-1)}
            >
              <ChevronLeftIcon className="size-3.5" />
            </Button>
            <div className="flex h-7 min-w-9 items-center justify-center text-center text-[11px] tabular-nums text-muted-foreground">
              {safeActiveIndex + 1} / {slideCount}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Next evidence"
              onClick={() => moveEvidence(1)}
            >
              <ChevronRightIcon className="size-3.5" />
            </Button>
          </div>
        ) : null}
      </div>
      <OemEvidenceThumbnail
        previewSrc={activeEvidence.previewSrc}
        alt={activeAlt}
        onEnlarge={() => setEnlargedOpen(true)}
      />
      <OemEvidenceDialog
        open={enlargedOpen}
        onOpenChange={setEnlargedOpen}
        evidence={activeEvidence}
        alt={activeAlt}
        currentIndex={safeActiveIndex}
        slideCount={slideCount}
        onMove={moveEvidence}
      />
    </div>
  );
}

function OemEvidenceHeaderActionLink({
  href,
  label,
  unavailableLabel,
  title,
  children,
}: {
  href: string | null;
  label: string;
  unavailableLabel: string;
  title: string;
  children: React.ReactNode;
}) {
  if (href) {
    return (
      <a
        href={href}
        aria-label={label}
        title={title}
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "size-7 shrink-0")}
      >
        {children}
      </a>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="size-7 shrink-0"
      disabled
      aria-label={unavailableLabel}
      title={unavailableLabel}
    >
      {children}
    </Button>
  );
}

function evidenceAlt(evidence: OemEvidencePreviewModel): string {
  return evidence.kind === "product_page"
    ? "OEM product page evidence"
    : `${evidence.sourceLabel ?? "Spec sheet"} evidence`;
}

export function OemOrderCodeBuilder({
  result,
  sourceText,
  pdfExtractedValues,
  selections,
  onSelectionChange,
  fixtureTag,
}: {
  result: ResolvedFixture;
  sourceText?: string | null;
  pdfExtractedValues?: PdfExtractedOrderCodeValues;
  selections: Record<string, string>;
  onSelectionChange: (segment: string, value: string | null) => void;
  fixtureTag?: string | null;
}) {
  const returnTo = useCurrentReturnTo();
  const manualSelections = React.useMemo(
    () => normalizeOrderCodeSelections(selections),
    [selections]
  );
  const baseSegments = React.useMemo(
    () => orderCodeBuilderSegments(result, manualSelections, { sourceText }),
    [result, manualSelections, sourceText]
  );
  const modelNumberSelections = React.useMemo(
    () => inferOrderCodeSelectionsFromModelNumber(result, baseSegments),
    [result, baseSegments]
  );
  const extractedBaseSelections = React.useMemo(
    () => ({
      ...modelNumberSelections,
      ...manualSelections,
    }),
    [modelNumberSelections, manualSelections]
  );
  const extractedBaseSegments = React.useMemo(
    () => orderCodeBuilderSegments(result, extractedBaseSelections, { sourceText }),
    [result, extractedBaseSelections, sourceText]
  );
  const effectiveSelections = React.useMemo(
    () => ({
      ...modelNumberSelections,
      ...inferOrderCodeSelectionsFromExtractedValues(
        extractedBaseSegments,
        pdfExtractedValues,
        sourceText
      ),
      ...manualSelections,
    }),
    [
      extractedBaseSegments,
      manualSelections,
      modelNumberSelections,
      pdfExtractedValues,
      sourceText,
    ]
  );
  const segments = React.useMemo(
    () => orderCodeBuilderSegments(result, effectiveSelections, { sourceText }),
    [result, effectiveSelections, sourceText]
  );
  const assembled = React.useMemo(
    () => buildAssembledOrderCodeFromSelections(result, segments, effectiveSelections),
    [result, segments, effectiveSelections]
  );
  const visibleSegments = React.useMemo(
    () => segments.filter(shouldDisplayOrderCodeSegment),
    [segments]
  );
  const evidences = React.useMemo(
    () => oemEvidencePreviews(result, { returnTo, sourceText, segments: visibleSegments }),
    [result, returnTo, sourceText, visibleSegments]
  );
  const specSheetDisplayUrl = resolveSpecSheetDisplayUrl(result.specSheetUrl);
  const specSheetHref = specSheetOpenUrl(result.specSheetUrl, {
    title: "Spec sheet",
    returnTo,
  });
  const productPageUrl = result.productPageUrl?.trim() || null;
  if (visibleSegments.length === 0) return null;

  return (
    <div className="grid gap-3 bg-background">
      {evidences.length > 0 ? (
        <div className="min-w-0">
          <OemEvidenceCarousel
            evidences={evidences}
            fixtureTag={fixtureTag ?? result.tag}
            specSheetHref={specSheetHref}
            specSheetDisplayUrl={specSheetDisplayUrl}
            productPageUrl={productPageUrl}
          />
        </div>
      ) : null}

      <div className="min-w-0 space-y-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-foreground">Assembled model number</p>
          <p className="break-words font-mono text-sm font-semibold leading-5 text-foreground">
            {formatAssembledOrderCode(assembled) || "-"}
          </p>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {visibleSegments.map((segment) => {
            const selectedValue = normalizedOrderCodeValue(segment.selected);
            const hasSelection = Boolean(selectedValue);
            const isGap = segment.required && !hasSelection;
            const hasSpecSheetOptions =
              segment.optionsSource === "spec_sheet" && segment.options.length > 0;
            const selectedIsSpecOption =
              selectedValue != null &&
              segment.options.some((option) => sameOption(option, selectedValue));
            const useReadOnlyValue =
              hasSpecSheetOptions &&
              segment.options.length === 1 &&
              selectedValue != null &&
              selectedIsSpecOption;
            const useDropdown =
              hasSpecSheetOptions &&
              segment.options.length > 1 &&
              (!selectedValue || selectedIsSpecOption);
            const pdfExtract = pdfExtractedValues?.[segment.name];
            const pdfExtractMatch = pdfExtract
              ? matchExtractToSpecOption(segment.name, pdfExtract.value, segment.options, sourceText)
              : null;
            const note = visibleSegmentNote(segment, useDropdown, selectedValue);
            const nearMatchNote = visibleNearMatchNote(pdfExtractMatch, selectedValue);
            const displayStatus = visibleSegmentStatus(segment, selectedValue);
            const selectValue = selectedValue ?? UNSET_VALUE;
            const selectDisplay = selectedValue ?? "Select value";

            return (
              <Field
                key={segment.name}
                data-invalid={isGap ? true : undefined}
                className="gap-1.5 rounded-md bg-background p-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel
                    htmlFor={`order-code-${result.fixtureId}-${segment.name}`}
                    className="min-w-0 truncate text-xs font-medium"
                  >
                    {segment.name}
                  </FieldLabel>
                  {displayStatus ? <SegmentStatusBadge status={displayStatus} /> : null}
                </div>

                {useReadOnlyValue ? (
                  <Input
                    id={`order-code-${result.fixtureId}-${segment.name}`}
                    aria-label={`${segment.name} value`}
                    value={selectedValue ?? ""}
                    readOnly
                    aria-invalid={false}
                    className="h-8 bg-transparent font-mono text-xs dark:bg-transparent"
                  />
                ) : useDropdown ? (
                  <Select
                    value={selectValue}
                    onValueChange={(value) => {
                      onSelectionChange(
                        segment.name,
                        value === UNSET_VALUE || value === null ? null : value
                      );
                    }}
                  >
                    <SelectTrigger
                      id={`order-code-${result.fixtureId}-${segment.name}`}
                      size="sm"
                      aria-invalid={isGap || undefined}
                      className="w-full bg-transparent font-mono text-xs dark:bg-transparent"
                    >
                      <span
                        data-slot="select-value"
                        className={cn(
                          "flex flex-1 items-center text-left",
                          selectedValue
                            ? null
                            : isGap
                              ? "text-destructive"
                              : "text-muted-foreground"
                        )}
                      >
                        {selectDisplay}
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNSET_VALUE} className="font-sans text-xs">
                        Select...
                      </SelectItem>
                      {segment.options.map((option) => (
                        <SelectItem key={option} value={option} className="font-mono text-xs">
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`order-code-${result.fixtureId}-${segment.name}`}
                    aria-label={`${segment.name} value`}
                    value={selectedValue ?? ""}
                    placeholder="Enter value"
                    aria-invalid={isGap || undefined}
                    className={cn(
                      "h-8 bg-transparent font-mono text-xs dark:bg-transparent",
                      isGap ? "text-destructive placeholder:text-destructive/70" : null
                    )}
                    onChange={(event) => {
                      const value = event.target.value.trim();
                      onSelectionChange(segment.name, value || null);
                    }}
                  />
                )}

                {note ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">{note}</p>
                ) : null}
                {pdfExtract ? (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    PDF extract: <span className="font-medium">{pdfExtract.label}</span> -{" "}
                    <span className="break-words">{pdfExtract.value}</span>
                  </p>
                ) : null}
                {nearMatchNote ? (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {nearMatchNote}
                  </p>
                ) : null}
              </Field>
            );
          })}
        </div>

      </div>
    </div>
  );
}

function sameOption(a: string, b: string | null | undefined): boolean {
  return a.trim().toUpperCase() === b?.trim().toUpperCase();
}

function normalizeOrderCodeSelections(
  selections: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [segment, value] of Object.entries(selections)) {
    const normalized = normalizedOrderCodeValue(value);
    if (normalized) out[segment] = normalized;
  }
  return out;
}

function normalizedOrderCodeValue(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === UNSET_VALUE) return null;
  return trimmed;
}

function matchExtractToSpecOption(
  segmentName: string,
  extractedValue: string | undefined,
  options: string[],
  sourceText?: string | null
): ExtractToSpecOptionMatch | null {
  return matchExtractedOrderCodeValueToSpecOption(segmentName, extractedValue, options, {
    sourceText,
  });
}

function shouldDisplayOrderCodeSegment(segment: OrderCodeBuilderSegment): boolean {
  if (segment.required) return true;
  if (segment.status === "conflict") return true;
  return Boolean(normalizedOrderCodeValue(segment.selected));
}

function visibleSegmentNote(
  segment: OrderCodeBuilderSegment,
  useDropdown: boolean,
  selectedValue: string | null
): string | null {
  if (segment.status === "conflict") {
    return segment.reason ?? "Review the conflicting source values.";
  }
  if (
    selectedValue &&
    segment.optionsSource === "spec_sheet" &&
    !segment.options.some((option) => sameOption(option, selectedValue))
  ) {
    return "Value is outside the filtered spec-sheet options.";
  }
  if (!useDropdown && !selectedValue) return "No spec-sheet option list parsed for this segment.";
  return null;
}

function visibleNearMatchNote(
  match: ExtractToSpecOptionMatch | null,
  selectedValue: string | null
): string | null {
  if (!match) return null;
  if (!selectedValue || !sameOption(selectedValue, match.value)) return null;
  if (match.kind === "label") {
    return match.label ? `Matched spec-sheet finish label: ${match.label}.` : null;
  }
  if (match.kind !== "near_numeric") return null;
  const unit = match.unit ? ` ${match.unit}` : "";
  return `Accepted nearest spec-sheet option; PDF extract differs by ${formatNumericDelta(
    match.delta ?? 0
  )}${unit}.`;
}

function visibleSegmentStatus(
  segment: OrderCodeBuilderSegment,
  selectedValue: string | null
): ResolvedFixture["specSheetSegments"][number]["status"] | undefined {
  const selectedIsValid =
    selectedValue &&
    (segment.options.length === 0 ||
      segment.options.some((option) => sameOption(option, selectedValue)));
  if (selectedIsValid && (!segment.status || segment.status === "unresolved")) {
    return "inferred_from_valid_option";
  }
  return segment.status;
}

function formatAssembledOrderCode(value: string): string {
  return value.replace(/__([A-Z0-9_]+)_UNKNOWN__/g, (_, segment: string) => {
    const label = segment
      .toLowerCase()
      .replace(/_/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
    return `[${label}]`;
  });
}

function SegmentStatusBadge({
  status,
}: {
  status: ResolvedFixture["specSheetSegments"][number]["status"];
}) {
  const label =
    status === "confirmed"
      ? "Confirmed"
      : status === "inferred_from_valid_option"
        ? "Inferred"
        : status === "conflict"
          ? "Conflict"
          : "Gap";

  const className =
    status === "confirmed"
      ? "text-muted-foreground"
      : status === "inferred_from_valid_option"
        ? "text-muted-foreground"
        : status === "conflict"
          ? "bg-destructive/10 text-destructive"
          : "text-destructive";

  return (
    <Badge variant="ghost" className={cn("text-xs font-normal", className)}>
      {label}
    </Badge>
  );
}
