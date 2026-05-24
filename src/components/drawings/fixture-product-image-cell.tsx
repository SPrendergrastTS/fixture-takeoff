"use client";

import * as React from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
} from "lucide-react";

import { FixtureProductImageViewer } from "@/components/drawings/fixture-product-image-viewer";
import { scheduleImageFileIds } from "@/schemas/fixtureSchedule";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type GallerySlide = {
  fileId?: string;
  externalUrl?: string;
  /** When set, the slide is rendered on-demand from a PDF region instead of a stored image. */
  agentZoneRect?: {
    pageNumber: number;
    x: number;
    y: number;
    width: number;
    height: number;
  };
  source: "schedule" | "web" | "agent_zone" | "ordering_guide";
  label: string;
};

function buildGallerySlides(
  line: Pick<
    FixtureScheduleLineDraft,
    "scheduleImageStoredFileId" | "scheduleImageStoredFileIds" | "agentZoneRects"
  > & {
    manufacturerEnrichment?: FixtureManufacturerEnrichment | null;
  }
): GallerySlide[] {
  const enrichment = line.manufacturerEnrichment;
  const slides: GallerySlide[] = [];

  // Agent zone first — this is proof of what the Read phase actually saw.
  const zoneRects = line.agentZoneRects ?? [];
  for (let i = 0; i < zoneRects.length; i++) {
    const rect = zoneRects[i]!;
    slides.push({
      agentZoneRect: rect,
      source: "agent_zone",
      label:
        zoneRects.length === 1
          ? "Agent zone (page region the agent read)"
          : `Agent zone — page ${rect.pageNumber}`,
    });
  }

  const guideIds = enrichment?.proofGuideImageStoredFileIds ?? [];
  for (let i = 0; i < guideIds.length; i++) {
    const fileId = guideIds[i]?.trim();
    if (!fileId) continue;
    slides.push({
      fileId,
      source: "ordering_guide",
      label:
        guideIds.length > 1
          ? `Spec sheet ordering guide (page ${i + 1})`
          : "Spec sheet ordering guide",
    });
  }

  const proofId = enrichment?.proofImageStoredFileId?.trim();

  const scheduleIds = scheduleImageFileIds(line).filter((id) => id !== proofId);
  for (let i = 0; i < scheduleIds.length; i++) {
    const fileId = scheduleIds[i]!;
    slides.push({
      fileId,
      source: "schedule",
      label:
        i === 0
          ? "Symbol / diagram from schedule PDF"
          : scheduleIds.length === 2
            ? "Related schedule image"
            : `Related schedule image ${i}`,
    });
  }

  if (proofId) {
    slides.push({
      fileId: proofId,
      source: "web",
      label: "Manufacturer product image",
    });
  }

  const productUrl = enrichment?.productImageUrl?.trim();
  if (
    productUrl?.startsWith("https://") &&
    !slides.some((s) => s.externalUrl === productUrl || s.fileId === proofId)
  ) {
    slides.push({
      externalUrl: productUrl,
      source: "web",
      label: "Manufacturer site image (backup)",
    });
  }

  return slides;
}

export function FixtureProductImageCell({
  tag,
  line,
  enrichment,
  scheduleImageStoredFileId,
  drawingUploadId,
  iconSize = "sm",
}: {
  tag?: string;
  line?: Pick<
    FixtureScheduleLineDraft,
    | "scheduleImageStoredFileId"
    | "scheduleImageStoredFileIds"
    | "agentZoneRects"
  > & {
    manufacturerEnrichment?: FixtureManufacturerEnrichment | null;
  };
  /** @deprecated Prefer `line` — kept for callers that only pass enrichment. */
  scheduleImageStoredFileId?: string | null;
  enrichment?: FixtureManufacturerEnrichment;
  /** Required when `line.agentZoneRects` is set — used to render the zone crop on demand. */
  drawingUploadId?: string;
  /** sm = table row (16px icon); md = dialog title scale (20px icon). */
  iconSize?: "sm" | "md";
}) {
  const [open, setOpen] = React.useState(false);
  const [index, setIndex] = React.useState(0);

  const mergedLine = React.useMemo(
    () =>
      line ?? {
        scheduleImageStoredFileId: scheduleImageStoredFileId ?? null,
        scheduleImageStoredFileIds: undefined,
        manufacturerEnrichment: enrichment,
      },
    [line, scheduleImageStoredFileId, enrichment]
  );

  const slides = React.useMemo(() => buildGallerySlides(mergedLine), [mergedLine]);
  const hasImage = slides.length > 0;
  const current = slides[index];
  const iconClass = iconSize === "md" ? "size-5" : "size-4";
  const buttonSize = "icon" as const;

  React.useEffect(() => {
    if (!open) setIndex(0);
  }, [open, tag]);

  React.useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [index, slides.length]);

  if (!hasImage) {
    return (
      <span
        className="inline-flex size-8 items-center justify-center text-muted-foreground/40"
        aria-hidden
      >
        <ImageIcon className={iconClass} />
      </span>
    );
  }

  const dialogTitle = tag ? `Product image — ${tag}` : "Product image";
  const multi = slides.length > 1;

  return (
    <TooltipProvider delay={300}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size={buttonSize}
              className="relative shrink-0 text-foreground hover:bg-muted"
              onClick={() => setOpen(true)}
              aria-label={
                multi ? `${dialogTitle} (${slides.length} images)` : dialogTitle
              }
            />
          }
        >
          <ImageIcon className={iconClass} />
          {multi ? (
            <span className="absolute -top-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-medium text-primary-foreground">
              {slides.length}
            </span>
          ) : null}
        </TooltipTrigger>
        <TooltipContent>
          {multi ? `View ${slides.length} proof images` : "View proof image"}
        </TooltipContent>
      </Tooltip>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid h-[min(94dvh,60rem)] w-[min(80rem,96vw)] max-h-none max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden">
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>
              {current?.source === "schedule"
                ? "From uploaded schedule PDF"
                : current?.source === "agent_zone"
                  ? "Agent zone — cropped from the schedule (proof of what the agent saw)"
                  : current?.source === "ordering_guide"
                    ? "Spec sheet ordering guide — proof of how the agent decoded the catalog #"
                    : "From manufacturer web enrichment"}
              {current?.source === "web" && enrichment?.officialManufacturerDomain
                ? ` · ${enrichment.officialManufacturerDomain}`
                : null}
              {multi && current ? ` · ${current.label}` : null}
            </DialogDescription>
          </DialogHeader>
          <div className="relative min-h-0 h-full w-full overflow-hidden rounded-lg border bg-muted/30">
            {open && current ? (
              <FixtureProductImageViewer
                key={
                  current.fileId ??
                  current.externalUrl ??
                  (current.agentZoneRect
                    ? `zone-${current.agentZoneRect.pageNumber}-${current.agentZoneRect.x}-${current.agentZoneRect.y}`
                    : "slide")
                }
                fileId={current.fileId}
                externalUrl={current.externalUrl}
                agentZoneRect={current.agentZoneRect}
                drawingUploadId={drawingUploadId}
                refererUrl={
                  current.source === "web" ? enrichment?.productPageUrl : null
                }
                fallbackUrl={
                  current.source === "web" ? enrichment?.productImageUrl : null
                }
                alt={`${dialogTitle} — ${current.label}`}
                className="h-full w-full object-contain"
              />
            ) : null}
          </div>
          {multi ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={index <= 0}
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous image"
              >
                <ChevronLeftIcon className="size-4" />
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums">
                {index + 1} of {slides.length}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={index >= slides.length - 1}
                onClick={() => setIndex((i) => Math.min(slides.length - 1, i + 1))}
                aria-label="Next image"
              >
                <ChevronRightIcon className="size-4" />
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
