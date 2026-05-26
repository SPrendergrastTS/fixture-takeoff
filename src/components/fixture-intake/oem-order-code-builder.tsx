"use client";

import * as React from "react";

import { Loader2Icon } from "lucide-react";

import { ZoomPanImageViewport } from "@/components/drawings/zoom-pan-image-viewport";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  buildOrderCodeFromSelections,
  oemEvidencePreview,
  orderCodeBuilderSegments,
} from "@/lib/services/spec-searcher/order-code-builder";
import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";

const UNSET_VALUE = "__unset__";

function OemEvidencePreview({
  previewSrc,
  enlargedSrc,
  caption,
  dialogTitle,
  fullDocumentUrl,
  fullDocumentLabel,
  alt,
}: {
  previewSrc: string;
  enlargedSrc: string;
  caption: string;
  dialogTitle: string;
  fullDocumentUrl?: string;
  fullDocumentLabel?: string;
  alt: string;
}) {
  const [enlargedOpen, setEnlargedOpen] = React.useState(false);
  const [loadError, setLoadError] = React.useState(false);
  const [previewLoading, setPreviewLoading] = React.useState(true);

  React.useEffect(() => {
    setPreviewLoading(true);
    setLoadError(false);
  }, [previewSrc]);

  return (
    <>
      <figure className="overflow-hidden rounded-md border bg-background">
        {loadError ? (
          <div className="flex min-h-24 flex-col justify-center gap-1 px-3 py-4 text-xs text-muted-foreground">
            <p className="text-foreground/90">Could not load OEM evidence preview.</p>
            <p>Rerun spec search or open the OEM source link directly.</p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setEnlargedOpen(true)}
            className="relative block w-full cursor-zoom-in text-left transition-colors hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Enlarge ${alt}`}
          >
            {previewLoading ? (
              <div
                className="flex min-h-24 flex-col items-center justify-center gap-2 bg-muted/20 px-3 py-6"
                aria-busy="true"
              >
                <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
                <p className="text-[11px] text-muted-foreground">Loading OEM evidence…</p>
              </div>
            ) : null}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt={alt}
              className={cn(
                "max-h-56 w-full object-contain object-left-top bg-white",
                previewLoading ? "absolute h-px w-px opacity-0" : "block"
              )}
              loading="lazy"
              onLoad={() => setPreviewLoading(false)}
              onError={() => {
                setPreviewLoading(false);
                setLoadError(true);
              }}
            />
          </button>
        )}
        <figcaption className="border-t px-2 py-1 text-[11px] text-muted-foreground">
          {caption}
          {!loadError ? (
            <>
              {" · "}
              <span className="text-foreground/70">Click to enlarge</span>
            </>
          ) : null}
          {fullDocumentUrl ? (
            <>
              {" · "}
              <a
                href={fullDocumentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline-offset-4 hover:underline"
              >
                {fullDocumentLabel ?? "Open full document"}
              </a>
            </>
          ) : null}
        </figcaption>
      </figure>

      <Dialog open={enlargedOpen} onOpenChange={setEnlargedOpen}>
        <DialogContent className="max-w-[min(96vw,1200px)] gap-3 p-3">
          <DialogHeader className="pr-8">
            <DialogTitle className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{dialogTitle}</span>
              {fullDocumentUrl ? (
                <a
                  href={fullDocumentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-normal text-primary underline-offset-4 hover:underline"
                >
                  {fullDocumentLabel ?? "Open full document"}
                </a>
              ) : null}
            </DialogTitle>
          </DialogHeader>
          <div className="h-[min(75vh,900px)] overflow-hidden rounded-md border bg-muted/20">
            <ZoomPanImageViewport src={enlargedSrc} alt={alt} className="h-full w-full" />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function OemOrderCodeBuilder({
  result,
  selections,
  onSelectionChange,
}: {
  result: ResolvedFixture;
  selections: Record<string, string>;
  onSelectionChange: (segment: string, value: string | null) => void;
}) {
  const segments = React.useMemo(
    () => orderCodeBuilderSegments(result, selections),
    [result, selections]
  );
  const assembled = React.useMemo(
    () => buildOrderCodeFromSelections(segments, selections),
    [segments, selections]
  );
  const evidence = React.useMemo(() => oemEvidencePreview(result), [result]);

  if (segments.length === 0) return null;

  return (
    <div className="mt-3 space-y-3 rounded-md border border-amber-500/25 bg-amber-50/40 p-3 dark:bg-amber-950/15">
      <div>
        <p className="text-xs font-medium text-foreground">OEM model number guide</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {evidence?.kind === "product_page"
            ? "No spec sheet was found — review the product page for catalog code options."
            : "Choose options from the spec sheet ordering guide to complete the catalog code."}
        </p>
      </div>

      {evidence ? (
        <OemEvidencePreview
          previewSrc={evidence.previewSrc}
          enlargedSrc={evidence.enlargedSrc}
          caption={evidence.caption}
          dialogTitle={evidence.dialogTitle}
          fullDocumentUrl={evidence.fullDocumentUrl}
          fullDocumentLabel={evidence.fullDocumentLabel}
          alt={
            evidence.kind === "product_page"
              ? "OEM product page evidence"
              : "Spec sheet ordering guide"
          }
        />
      ) : null}

      <div className="space-y-3">
        {segments.map((segment) => (
          <div key={segment.name} className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor={`order-code-${result.fixtureId}-${segment.name}`} className="text-xs">
                {segment.name}
              </Label>
              {segment.status ? <SegmentStatusBadge status={segment.status} /> : null}
            </div>
            {segment.options.length > 0 ? (
              <Select
                value={segment.selected ?? UNSET_VALUE}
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
                  className="w-full font-mono text-xs"
                >
                  <SelectValue placeholder={`Select ${segment.name.toLowerCase()}`} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNSET_VALUE} className="font-sans text-xs">
                    Select…
                  </SelectItem>
                  {segment.options.map((option) => (
                    <SelectItem key={option} value={option} className="font-mono text-xs">
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                No options parsed from the spec sheet for this segment.
              </p>
            )}
            {segment.reason ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground">{segment.reason}</p>
            ) : null}
          </div>
        ))}
      </div>

      <div className="rounded-md border bg-background/80 p-2">
        <p className="text-[11px] font-medium text-muted-foreground">Assembled order code</p>
        <p className="mt-1 break-words font-mono text-xs text-foreground">{assembled || "—"}</p>
      </div>
    </div>
  );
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
      ? "border-emerald-500/30 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30"
      : status === "inferred_from_valid_option"
        ? "border-sky-500/30 bg-sky-50 text-sky-900 dark:bg-sky-950/30"
        : status === "conflict"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-amber-500/30 bg-amber-50 text-amber-900 dark:bg-amber-950/30";

  return (
    <Badge variant="outline" className={cn("text-[10px] font-normal", className)}>
      {label}
    </Badge>
  );
}
