"use client";

import * as React from "react";
import { Loader2Icon } from "lucide-react";

import {
  getAgentZoneImageDataUrlAction,
  getExternalProductImageDataUrlAction,
  getStoredFileDataUrlAction,
} from "@/app/(app)/actions";
import { ZoomPanImageViewport } from "@/components/drawings/zoom-pan-image-viewport";
import { ErrorState } from "@/components/ui/error-state";

function isAbortError(e: unknown): boolean {
  return (
    (e instanceof DOMException && e.name === "AbortError") ||
    (e instanceof Error && e.name === "AbortError")
  );
}

export type AgentZoneRect = {
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export function FixtureProductImageViewer({
  fileId,
  externalUrl,
  agentZoneRect,
  drawingUploadId,
  fallbackUrl,
  refererUrl,
  alt,
  className,
  interactive = false,
  showZoomHint = false,
}: {
  fileId?: string;
  externalUrl?: string | null;
  agentZoneRect?: AgentZoneRect;
  drawingUploadId?: string;
  fallbackUrl?: string | null;
  refererUrl?: string | null;
  alt: string;
  className?: string;
  /** When true, enables scroll/drag zoom in a dedicated viewer (e.g. proof dialog). */
  interactive?: boolean;
  showZoomHint?: boolean;
}) {
  const [imgSrc, setImgSrc] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setImgSrc(null);

    void (async () => {
      try {
        if (agentZoneRect && drawingUploadId) {
          const res = await getAgentZoneImageDataUrlAction(
            drawingUploadId,
            agentZoneRect
          );
          if (cancelled) return;
          if (res.ok) {
            setImgSrc(res.dataUrl);
            return;
          }
          setError(res.error);
          return;
        }
        if (externalUrl?.startsWith("https://")) {
          const proxied = await getExternalProductImageDataUrlAction(
            externalUrl,
            refererUrl
          );
          if (cancelled) return;
          if (proxied.ok) {
            setImgSrc(proxied.dataUrl);
            return;
          }
          if (fallbackUrl?.startsWith("https://") && fallbackUrl !== externalUrl) {
            const fallback = await getExternalProductImageDataUrlAction(
              fallbackUrl,
              refererUrl
            );
            if (cancelled) return;
            if (fallback.ok) {
              setImgSrc(fallback.dataUrl);
              return;
            }
          }
          setError(proxied.error);
          return;
        }
        if (!fileId?.trim()) {
          setError("No product image available.");
          return;
        }
        const res = await getStoredFileDataUrlAction(fileId);
        if (cancelled) return;
        if (res.ok) {
          setImgSrc(res.dataUrl);
          return;
        }
        if (fallbackUrl?.startsWith("https://")) {
          const fallback = await getExternalProductImageDataUrlAction(
            fallbackUrl,
            refererUrl
          );
          if (cancelled) return;
          if (fallback.ok) {
            setImgSrc(fallback.dataUrl);
            return;
          }
        }
        setError(res.error);
      } catch (e) {
        if (cancelled || isAbortError(e)) return;
        setError(e instanceof Error ? e.message : "Failed to load image.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    fileId,
    externalUrl,
    fallbackUrl,
    refererUrl,
    drawingUploadId,
    agentZoneRect?.pageNumber,
    agentZoneRect?.x,
    agentZoneRect?.y,
    agentZoneRect?.width,
    agentZoneRect?.height,
  ]);

  if (loading) {
    return (
      <div className="flex min-h-[12rem] items-center justify-center text-sm text-muted-foreground">
        <Loader2Icon className="mr-2 size-5 animate-spin" />
        Loading image…
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex justify-center px-4 py-8">
        <ErrorState
          variant="inline"
          title="Image unavailable"
          description={error}
          actions={[]}
          className="text-center [&_h2]:text-center [&_p]:text-center [&>svg]:mx-auto"
        />
      </div>
    );
  }

  if (!imgSrc) return null;

  if (interactive) {
    return (
      <ZoomPanImageViewport
        key={imgSrc}
        src={imgSrc}
        alt={alt}
        className={className ?? "h-full w-full"}
        showHint={showZoomHint}
        onError={() => {
          setImgSrc(null);
          setError("Image could not be displayed.");
        }}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imgSrc}
      alt={alt}
      className={className ?? "h-full w-full object-contain"}
      onError={() => {
        setImgSrc(null);
        setError("Image could not be displayed.");
      }}
    />
  );
}
