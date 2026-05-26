"use client";

import * as React from "react";
import { Loader2Icon, MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const MIN_USER_SCALE = 0.25;
const MAX_USER_SCALE = 8;
const WHEEL_ZOOM_FACTOR = 1.12;

type FitState = {
  scale: number;
  x: number;
  y: number;
};

function clampUserScale(value: number): number {
  return Math.min(MAX_USER_SCALE, Math.max(MIN_USER_SCALE, value));
}

export function ZoomPanImageViewport({
  src,
  alt,
  className,
  showControls = true,
  showHint = false,
  overlay,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  showControls?: boolean;
  showHint?: boolean;
  overlay?: React.ReactNode;
  onError?: () => void;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const resizeObserverRef = React.useRef<ResizeObserver | null>(null);
  const [fit, setFit] = React.useState<FitState>({ scale: 1, x: 0, y: 0 });
  const [imageSize, setImageSize] = React.useState({ w: 0, h: 0 });
  const [userScale, setUserScale] = React.useState(1);
  const [userPan, setUserPan] = React.useState({ x: 0, y: 0 });
  const [dragging, setDragging] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(true);
  const [hasError, setHasError] = React.useState(false);
  const dragStart = React.useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const totalScale = fit.scale * userScale;

  const computeFit = React.useCallback((img: HTMLImageElement, container: HTMLDivElement) => {
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!cw || !ch || !iw || !ih) return;

    const scale = Math.min(cw / iw, ch / ih);
    setFit({
      scale,
      x: (cw - iw * scale) / 2,
      y: (ch - ih * scale) / 2,
    });
    setUserScale(1);
    setUserPan({ x: 0, y: 0 });
  }, []);

  const resetView = React.useCallback(() => {
    setUserScale(1);
    setUserPan({ x: 0, y: 0 });
  }, []);

  const zoomAtPoint = React.useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const nextUserScale = clampUserScale(userScale * factor);
      const nextTotalScale = fit.scale * nextUserScale;
      const currentTotalScale = fit.scale * userScale;

      const imageX = (px - fit.x - userPan.x) / currentTotalScale;
      const imageY = (py - fit.y - userPan.y) / currentTotalScale;

      setUserScale(nextUserScale);
      setUserPan({
        x: px - fit.x - imageX * nextTotalScale,
        y: py - fit.y - imageY * nextTotalScale,
      });
    },
    [fit.scale, fit.x, fit.y, userPan.x, userPan.y, userScale]
  );

  React.useEffect(() => {
    setUserScale(1);
    setUserPan({ x: 0, y: 0 });
    setImageSize({ w: 0, h: 0 });
    setIsLoading(true);
    setHasError(false);
  }, [src]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR;
      zoomAtPoint(event.clientX, event.clientY, factor);
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [zoomAtPoint]);

  React.useEffect(() => {
    return () => resizeObserverRef.current?.disconnect();
  }, []);

  function onImageLoad(event: React.SyntheticEvent<HTMLImageElement>) {
    const container = containerRef.current;
    if (!container) return;
    const img = event.currentTarget;
    setIsLoading(false);
    setHasError(false);
    setImageSize({ w: img.naturalWidth, h: img.naturalHeight });
    computeFit(img, container);

    resizeObserverRef.current?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      resizeObserverRef.current = new ResizeObserver(() => computeFit(img, container));
      resizeObserverRef.current.observe(container);
    }
  }

  function onImageError() {
    setIsLoading(false);
    setHasError(true);
    onError?.();
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    dragStart.current = {
      x: event.clientX,
      y: event.clientY,
      panX: userPan.x,
      panY: userPan.y,
    };
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    setUserPan({
      x: dragStart.current.panX + (event.clientX - dragStart.current.x),
      y: dragStart.current.panY + (event.clientY - dragStart.current.y),
    });
  }

  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative h-full w-full touch-none overflow-hidden select-none",
        dragging ? "cursor-grabbing" : hasError ? "cursor-default" : isLoading ? "cursor-wait" : "cursor-grab",
        className
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={resetView}
    >
      {isLoading ? (
        <div
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-muted/30"
          aria-live="polite"
          aria-busy="true"
        >
          <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
          <p className="text-xs text-muted-foreground">Loading preview…</p>
        </div>
      ) : null}

      {hasError ? (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-4 text-center">
          <p className="text-sm text-foreground/90">Could not load preview image.</p>
          <p className="text-xs text-muted-foreground">Try closing and reopening, or open the OEM link directly.</p>
        </div>
      ) : null}

      <div
        className="absolute top-0 left-0"
        style={{
          width: imageSize.w || undefined,
          height: imageSize.h || undefined,
          transform: `translate(${fit.x + userPan.x}px, ${fit.y + userPan.y}px) scale(${totalScale})`,
          transformOrigin: "0 0",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          draggable={false}
          onLoad={onImageLoad}
          onError={onImageError}
          className={cn(
            "pointer-events-none block max-h-none max-w-none transition-opacity duration-150",
            isLoading || hasError ? "opacity-0" : "opacity-100"
          )}
          width={imageSize.w || undefined}
          height={imageSize.h || undefined}
        />
        {overlay ? <div className="pointer-events-none absolute inset-0">{overlay}</div> : null}
      </div>

      {showControls && !isLoading && !hasError ? (
        <div className="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1">
          <div
            className="pointer-events-auto flex items-center gap-0.5 rounded-md border bg-background/90 p-0.5 shadow-sm backdrop-blur-sm"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Zoom out"
              onClick={() => {
                const container = containerRef.current;
                if (!container) return;
                const rect = container.getBoundingClientRect();
                zoomAtPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, 1 / WHEEL_ZOOM_FACTOR);
              }}
            >
              <MinusIcon className="size-3.5" />
            </Button>
            <span className="min-w-[2.75rem] px-1 text-center text-[10px] tabular-nums text-muted-foreground">
              {Math.round(userScale * 100)}%
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Zoom in"
              onClick={() => {
                const container = containerRef.current;
                if (!container) return;
                const rect = container.getBoundingClientRect();
                zoomAtPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, WHEEL_ZOOM_FACTOR);
              }}
            >
              <PlusIcon className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Reset zoom"
              onClick={resetView}
            >
              <RotateCcwIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {showHint ? (
        <p className="pointer-events-none absolute top-2 left-2 rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground backdrop-blur-sm">
          Scroll to zoom · Drag to pan · Double-click to reset
        </p>
      ) : null}
    </div>
  );
}
