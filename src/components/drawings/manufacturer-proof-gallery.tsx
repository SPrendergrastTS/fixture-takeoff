"use client";

import * as React from "react";
import Link from "next/link";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Loader2Icon,
  ScanSearchIcon,
} from "lucide-react";

import { getProofPageCaptureHtmlAction } from "@/app/(app)/actions";
import {
  FixtureProductImageViewer,
  type AgentZoneRect,
} from "@/components/drawings/fixture-product-image-viewer";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { manufacturerOutboundLinksVisible } from "@/lib/services/fixtureManufacturerCompletion.service";
import { isLikelySpecDocumentUrl, normalizeManufacturerCatalogUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import { cn } from "@/lib/utils";

type ImageSlideProps = {
  fileId?: string;
  externalUrl?: string | null;
  refererUrl?: string | null;
  fallbackUrl?: string | null;
  agentZoneRect?: AgentZoneRect;
  drawingUploadId?: string;
  alt: string;
};

type ProofSlide = {
  key: string;
  label: string;
  detail: string;
  kind: "image" | "iframe";
  image?: ImageSlideProps;
  iframeFileId?: string;
};

function ProofPageCapturePreview({
  fileId,
  className,
}: {
  fileId: string;
  className?: string;
}) {
  const [iframeSrc, setIframeSrc] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setIframeSrc(null);

    void getProofPageCaptureHtmlAction(fileId)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setIframeSrc(res.dataUrl);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load capture.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fileId]);

  if (loading) {
    return (
      <div
        className={cn(
          "flex min-h-[10rem] items-center justify-center bg-muted/20 text-xs text-muted-foreground",
          className
        )}
      >
        <Loader2Icon className="mr-2 size-4 animate-spin" />
        Loading page capture…
      </div>
    );
  }

  if (error) {
    return (
      <p
        className={cn(
          "flex min-h-[10rem] items-center justify-center px-3 text-center text-xs text-destructive",
          className
        )}
      >
        {error}
      </p>
    );
  }

  if (!iframeSrc) return null;

  return (
    <iframe
      title="Manufacturer page capture"
      src={iframeSrc}
      className={cn("w-full bg-white", className)}
      sandbox=""
    />
  );
}

function SourceLink({
  href,
  label,
  host,
}: {
  href: string;
  label: string;
  host: string;
}) {
  return (
    <Link
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex min-w-0 items-start gap-2 rounded-md border bg-background px-2.5 py-2 text-xs hover:bg-muted/40"
    >
      <ExternalLinkIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        <span className="mt-0.5 block truncate text-muted-foreground">{host}</span>
      </span>
    </Link>
  );
}

function ProofOpenButton({
  label,
  detail,
  onClick,
}: {
  label: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-w-0 items-start gap-2 rounded-md border bg-background px-2.5 py-2 text-left text-xs hover:bg-muted/40"
    >
      <ScanSearchIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        <span className="mt-0.5 block truncate text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

function renderSlideContent(
  slide: ProofSlide,
  slideHeight: string,
  interactive: boolean
): React.ReactNode {
  if (slide.kind === "iframe" && slide.iframeFileId) {
    return <ProofPageCapturePreview fileId={slide.iframeFileId} className={slideHeight} />;
  }
  if (slide.kind === "image" && slide.image) {
    return (
      <FixtureProductImageViewer
        {...slide.image}
        interactive={interactive}
        showZoomHint={interactive}
        className="h-full w-full object-contain"
      />
    );
  }
  return null;
}

function hostFromUrl(url: string | null | undefined): string | null {
  const t = url?.trim();
  if (!t) return null;
  try {
    return new URL(t).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function ManufacturerProofGallery({
  line,
  enrichment,
  drawingUploadId,
  active = true,
  compact = false,
  layout = "default",
}: {
  line: Pick<
    FixtureScheduleLineDraft,
    "agentZoneRects" | "scheduleImageStoredFileId" | "scheduleImageStoredFileIds"
  >;
  enrichment?: FixtureManufacturerEnrichment | null;
  drawingUploadId?: string;
  active?: boolean;
  compact?: boolean;
  layout?: "default" | "dialog";
}) {
  const [index, setIndex] = React.useState(0);
  const [proofDialogOpen, setProofDialogOpen] = React.useState(false);

  const zoneRect = line.agentZoneRects?.[0];
  const proofPageId = enrichment?.proofPageStoredFileId?.trim();
  const proofImg = enrichment?.proofImageStoredFileId?.trim();
  const guideProofIds = enrichment?.proofGuideImageStoredFileIds ?? [];
  const productImageUrl = enrichment?.productImageUrl?.trim();
  const linksVisible = manufacturerOutboundLinksVisible(enrichment);
  const rawSpecSheet = linksVisible ? enrichment?.specSheetUrl?.trim() : null;
  const normalizedSpec = rawSpecSheet ? normalizeManufacturerCatalogUrl(rawSpecSheet) : null;
  const specSheet =
    normalizedSpec && isLikelySpecDocumentUrl(normalizedSpec) ? normalizedSpec : null;
  const productPage = linksVisible
    ? normalizeManufacturerCatalogUrl(enrichment?.productPageUrl?.trim()) ||
      (normalizedSpec && !specSheet ? normalizedSpec : null)
    : null;
  const proofPageUrl = enrichment?.proofPageUrl?.trim();

  const slideHeight =
    layout === "dialog"
      ? "min-h-[min(52vh,28rem)] h-full"
      : compact
        ? "min-h-[12rem] h-[min(40vh,18rem)]"
        : "min-h-[14rem] h-[min(50vh,24rem)]";

  const slides = React.useMemo(() => {
    if (!active) return [] as ProofSlide[];

    const ordered: ProofSlide[] = [];

    if (proofImg || productImageUrl?.startsWith("https://")) {
      ordered.push({
        key: "product",
        label: "Product photo",
        detail: enrichment?.officialManufacturerDomain
          ? `From ${enrichment.officialManufacturerDomain}`
          : "From manufacturer website",
        kind: "image",
        image: {
          fileId: proofImg,
          externalUrl:
            proofImg ? null : productImageUrl?.startsWith("https://") ? productImageUrl : null,
          refererUrl: productPage,
          fallbackUrl: productImageUrl?.startsWith("https://") ? productImageUrl : null,
          alt: "Product image from manufacturer site",
        },
      });
    }

    guideProofIds.forEach((fileId, i) => {
      const trimmed = fileId?.trim();
      if (!trimmed) return;
      ordered.push({
        key: `ordering-guide-${i}`,
        label: guideProofIds.length > 1 ? `Ordering guide p.${i + 1}` : "Ordering guide",
        detail: "Spec sheet model number configuration chart used to decode the order code",
        kind: "image",
        image: {
          fileId: trimmed,
          alt: "Spec sheet ordering guide",
        },
      });
    });

    if (proofPageId) {
      ordered.push({
        key: "capture",
        label: "Manufacturer page",
        detail: proofPageUrl
          ? `Saved capture from ${hostFromUrl(proofPageUrl) ?? "OEM site"}`
          : "Saved HTML snapshot from manufacturer verification",
        kind: "iframe",
        iframeFileId: proofPageId,
      });
    }

    if (zoneRect && drawingUploadId) {
      ordered.push({
        key: "schedule",
        label: "Schedule PDF",
        detail: "Region the extraction agent read from your drawing",
        kind: "image",
        image: {
          agentZoneRect: zoneRect,
          drawingUploadId,
          alt: "Schedule region used for extraction",
        },
      });
    }

    return ordered;
  }, [
    active,
    drawingUploadId,
    enrichment?.officialManufacturerDomain,
    productImageUrl,
    productPage,
    proofImg,
    guideProofIds,
    proofPageId,
    proofPageUrl,
    zoneRect,
  ]);

  React.useEffect(() => {
    setIndex(0);
  }, [slides.length, active]);

  React.useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [index, slides.length]);

  const current = slides[index];

  const sourceLinks = [
    specSheet
      ? {
          href: specSheet,
          label: "Spec sheet PDF",
          host: hostFromUrl(specSheet) ?? specSheet,
        }
      : null,
    productPage
      ? {
          href: productPage,
          label: "Product page",
          host: hostFromUrl(productPage) ?? productPage,
        }
      : null,
  ].filter(Boolean) as Array<{ href: string; label: string; host: string }>;

  const linkCount = sourceLinks.length + (slides.length > 0 ? 1 : 0);
  const linkGridCols =
    linkCount >= 3 ? "sm:grid-cols-3" : linkCount === 2 ? "sm:grid-cols-2" : "sm:grid-cols-1";

  if (slides.length === 0 && sourceLinks.length === 0) {
    return (
      <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
        No screenshot or page capture saved yet. Run manufacturer lookup to capture proof
        from the OEM site.
      </p>
    );
  }

  return (
    <div className={cn("space-y-3", layout === "dialog" && "flex h-full min-h-0 flex-col")}>
      {sourceLinks.length > 0 || slides.length > 0 ? (
        <div className={cn("grid shrink-0 gap-2", linkGridCols)}>
          {sourceLinks.map((link) => (
            <SourceLink key={link.href} href={link.href} label={link.label} host={link.host} />
          ))}
          {slides.length > 0 && current ? (
            <ProofOpenButton
              label="Proof"
              detail={`Zoom ${current.label.toLowerCase()}`}
              onClick={() => setProofDialogOpen(true)}
            />
          ) : null}
        </div>
      ) : null}

      {slides.length > 0 && current ? (
        <div
          className={cn(
            "overflow-hidden rounded-lg border bg-muted/20",
            layout === "dialog" && "flex min-h-0 flex-1 flex-col"
          )}
        >
          <div className="flex items-start justify-between gap-2 border-b bg-muted/40 px-2.5 py-1.5">
            <div className="min-w-0">
              <p className="text-[11px] font-medium">{current.label}</p>
              <p className="text-[10px] text-muted-foreground">{current.detail}</p>
            </div>
            {slides.length > 1 ? (
              <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                {index + 1} / {slides.length}
              </span>
            ) : null}
          </div>
          <div
            className={cn(
              "relative min-h-0 w-full bg-background",
              layout === "dialog"
                ? "flex min-h-[min(52vh,28rem)] flex-1 flex-col"
                : compact
                  ? "h-[min(40vh,18rem)]"
                  : "h-[min(50vh,24rem)]"
            )}
          >
            {renderSlideContent(current, slideHeight, false)}
          </div>
          {slides.length > 1 ? (
            <div className="flex items-center justify-between gap-2 border-t bg-muted/20 px-2 py-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={index <= 0}
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous proof slide"
              >
                <ChevronLeftIcon className="size-4" />
              </Button>
              <div className="flex items-center gap-1.5">
                {slides.map((slide, i) => (
                  <button
                    key={slide.key}
                    type="button"
                    aria-label={`Show ${slide.label}`}
                    aria-current={i === index ? "true" : undefined}
                    onClick={() => setIndex(i)}
                    className={cn(
                      "size-2 rounded-full transition-colors",
                      i === index ? "bg-primary" : "bg-muted-foreground/30 hover:bg-muted-foreground/50"
                    )}
                  />
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={index >= slides.length - 1}
                onClick={() => setIndex((i) => Math.min(slides.length - 1, i + 1))}
                aria-label="Next proof slide"
              >
                <ChevronRightIcon className="size-4" />
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {slides.length > 0 && current ? (
        <Dialog open={proofDialogOpen} onOpenChange={setProofDialogOpen}>
          <DialogContent className="flex h-[min(92dvh,52rem)] w-[min(72rem,96vw)] max-h-none max-w-none flex-col gap-3 overflow-hidden p-4 sm:p-6">
            <DialogHeader className="shrink-0">
              <DialogTitle>{current.label}</DialogTitle>
              <DialogDescription>{current.detail}</DialogDescription>
            </DialogHeader>
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted/20">
              {renderSlideContent(current, "h-full min-h-[min(70dvh,40rem)]", true)}
            </div>
            {slides.length > 1 ? (
              <div className="flex shrink-0 items-center justify-between gap-2 border-t pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={index <= 0}
                  onClick={() => setIndex((i) => Math.max(0, i - 1))}
                  aria-label="Previous proof slide"
                >
                  <ChevronLeftIcon className="size-4" />
                </Button>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {index + 1} / {slides.length}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={index >= slides.length - 1}
                  onClick={() => setIndex((i) => Math.min(slides.length - 1, i + 1))}
                  aria-label="Next proof slide"
                >
                  <ChevronRightIcon className="size-4" />
                </Button>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
