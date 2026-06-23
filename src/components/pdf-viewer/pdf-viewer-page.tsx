"use client";

import * as React from "react";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist/types/src/pdf";

const MIN_SCALE = 0.25;
const MAX_SCALE = 3;
const WHEEL_ZOOM_SPEED = 0.001;

type ZoomAnchor = {
  offsetX: number;
  offsetY: number;
  previousScale: number;
  scrollLeft: number;
  scrollTop: number;
};

type DragState = {
  pointerId: number;
  startScrollLeft: number;
  startScrollTop: number;
  startX: number;
  startY: number;
};

function safeViewerSrc(src: string | null | undefined): string | null {
  const trimmed = src?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/fixture-intake/")) return trimmed;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return trimmed;
  return null;
}

export function PdfViewerPage({
  className,
  initialPage,
  onViewerPointerActiveChange,
  src,
  showBack = true,
  showTitle = true,
  showToolbar = true,
  title,
  returnTo,
  viewerClassName,
}: {
  className?: string;
  initialPage?: number | null;
  onViewerPointerActiveChange?: (active: boolean) => void;
  src?: string | null;
  showBack?: boolean;
  showTitle?: boolean;
  showToolbar?: boolean;
  title?: string | null;
  returnTo?: string | null;
  viewerClassName?: string;
}) {
  const router = useRouter();
  const safeSrc = safeViewerSrc(src);
  const safeReturnTo = safeReturnPath(returnTo);
  const displayTitle = title?.trim() || "PDF";
  const safeInitialPage = safePageNumber(initialPage);
  const viewerRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const pdfRef = React.useRef<PDFDocumentProxy | null>(null);
  const scaleRef = React.useRef(1);
  const zoomAnchorRef = React.useRef<ZoomAnchor | null>(null);
  const dragStateRef = React.useRef<DragState | null>(null);
  const [status, setStatus] = React.useState<"idle" | "loading" | "ready" | "error">(
    safeSrc ? "loading" : "idle"
  );
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [pageCount, setPageCount] = React.useState(0);
  const [pageNumber, setPageNumber] = React.useState(safeInitialPage);
  const [scale, setScale] = React.useState(1);
  const [autoFit, setAutoFit] = React.useState(true);
  const [rendering, setRendering] = React.useState(false);
  const [documentVersion, setDocumentVersion] = React.useState(0);

  React.useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  React.useEffect(() => {
    let disposed = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let startTimer: number | null = null;
    const previousDocument = pdfRef.current;

    pdfRef.current = null;
    void previousDocument?.destroy();

    if (!safeSrc) return;

    async function loadPdf() {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (disposed || !safeSrc) return;

        pdfjs.GlobalWorkerOptions.workerSrc = "/api/pdfjs-worker";
        loadingTask = pdfjs.getDocument({
          url: safeSrc,
        });
        const pdf = await loadingTask.promise;
        if (disposed) {
          void pdf.destroy();
          return;
        }

        const initialPageNumber = Math.min(safeInitialPage, pdf.numPages);
        pdfRef.current = pdf;
        const fittedScale = await calculateFitScale(pdf, initialPageNumber, viewerRef.current);
        if (disposed) return;

        setAutoFit(true);
        setScale(fittedScale);
        setPageCount(pdf.numPages);
        setPageNumber(initialPageNumber);
        setStatus("ready");
        setDocumentVersion((current) => current + 1);
      } catch (error) {
        if (disposed) return;
        setStatus("error");
        setErrorMessage(readableError(error));
      }
    }

    startTimer = window.setTimeout(() => {
      if (disposed) return;
      setStatus("loading");
      setErrorMessage(null);
      setPageCount(0);
      setPageNumber(safeInitialPage);
      setAutoFit(true);
      void loadPdf();
    }, 0);

    return () => {
      disposed = true;
      if (startTimer != null) window.clearTimeout(startTimer);
      loadingTask?.destroy();
    };
  }, [safeInitialPage, safeSrc]);

  React.useEffect(() => {
    if (status !== "ready" || !autoFit) return;

    const viewer = viewerRef.current;
    const pdf = pdfRef.current;
    if (!viewer || !pdf) return;

    const currentViewer = viewer;
    const currentPdf = pdf;
    let disposed = false;
    let fitTimer: number | null = null;

    async function fitPageToViewer() {
      const fittedScale = await calculateFitScale(currentPdf, pageNumber, currentViewer);
      if (!disposed) setScale(fittedScale);
    }

    function scheduleFit() {
      if (fitTimer != null) window.clearTimeout(fitTimer);
      fitTimer = window.setTimeout(() => {
        void fitPageToViewer();
      }, 0);
    }

    scheduleFit();

    const observer = new ResizeObserver(scheduleFit);
    observer.observe(currentViewer);

    return () => {
      disposed = true;
      if (fitTimer != null) window.clearTimeout(fitTimer);
      observer.disconnect();
    };
  }, [autoFit, documentVersion, pageNumber, status]);

  React.useEffect(() => {
    const pdf = pdfRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !canvas || status !== "ready") return;

    const currentPdf = pdf;
    const currentCanvas = canvas;
    let disposed = false;
    let renderTask: RenderTask | null = null;
    let renderTimer: number | null = null;

    async function renderPage() {
      setRendering(true);
      setErrorMessage(null);

      try {
        const page = await currentPdf.getPage(pageNumber);
        if (disposed) return;

        const viewport = page.getViewport({ scale });
        const context = currentCanvas.getContext("2d");
        if (!context) throw new Error("Canvas rendering is unavailable.");

        const pixelRatio = window.devicePixelRatio || 1;
        currentCanvas.width = Math.floor(viewport.width * pixelRatio);
        currentCanvas.height = Math.floor(viewport.height * pixelRatio);
        currentCanvas.style.width = `${Math.floor(viewport.width)}px`;
        currentCanvas.style.height = `${Math.floor(viewport.height)}px`;
        applyPendingZoomAnchor();

        renderTask = page.render({
          canvas: currentCanvas,
          canvasContext: context,
          viewport,
          transform:
            pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
        });
        await renderTask.promise;
      } catch (error) {
        if (!disposed && !isRenderCancel(error)) {
          setStatus("error");
          setErrorMessage(readableError(error));
        }
      } finally {
        if (!disposed) setRendering(false);
      }
    }

    renderTimer = window.setTimeout(() => {
      void renderPage();
    }, 0);

    return () => {
      disposed = true;
      if (renderTimer != null) window.clearTimeout(renderTimer);
      renderTask?.cancel();
    };
  }, [documentVersion, pageNumber, scale, status]);

  function handleBack() {
    const destination = safeReturnTo ?? referrerReturnPath() ?? "/";
    router.push(destination);
  }

  function zoomBy(delta: number) {
    zoomTo(clampScale(scaleRef.current + delta));
  }

  function zoomTo(nextScale: number, anchor?: { clientX: number; clientY: number }) {
    const viewer = viewerRef.current;
    const previousScale = scaleRef.current;
    if (!viewer || nextScale === previousScale) return;

    zoomAnchorRef.current = zoomAnchorFromViewer(viewer, previousScale, anchor);
    scaleRef.current = nextScale;
    setAutoFit(false);
    setScale(nextScale);
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    if (status !== "ready") return;

    event.preventDefault();
    const nextScale = clampScale(scaleRef.current * Math.exp(-event.deltaY * WHEEL_ZOOM_SPEED));
    zoomTo(nextScale, { clientX: event.clientX, clientY: event.clientY });
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || status !== "ready") return;

    const viewer = viewerRef.current;
    if (!viewer) return;

    dragStateRef.current = {
      pointerId: event.pointerId,
      startScrollLeft: viewer.scrollLeft,
      startScrollTop: viewer.scrollTop,
      startX: event.clientX,
      startY: event.clientY,
    };
    viewer.setPointerCapture(event.pointerId);
    onViewerPointerActiveChange?.(true);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const dragState = dragStateRef.current;
    const viewer = viewerRef.current;
    if (!dragState || !viewer || dragState.pointerId !== event.pointerId) return;

    event.preventDefault();
    viewer.scrollLeft = dragState.startScrollLeft - (event.clientX - dragState.startX);
    viewer.scrollTop = dragState.startScrollTop - (event.clientY - dragState.startY);
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const dragState = dragStateRef.current;
    const viewer = viewerRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) return;

    if (viewer?.hasPointerCapture(event.pointerId)) {
      viewer.releasePointerCapture(event.pointerId);
    }
    dragStateRef.current = null;
    onViewerPointerActiveChange?.(false);
  }

  function applyPendingZoomAnchor() {
    const viewer = viewerRef.current;
    const anchor = zoomAnchorRef.current;
    if (!viewer || !anchor) return;

    const zoomRatio = scaleRef.current / anchor.previousScale;
    viewer.scrollLeft = (anchor.scrollLeft + anchor.offsetX) * zoomRatio - anchor.offsetX;
    viewer.scrollTop = (anchor.scrollTop + anchor.offsetY) * zoomRatio - anchor.offsetY;
    zoomAnchorRef.current = null;
  }

  return (
    <main className={cn("flex min-h-0 flex-1 flex-col bg-background", className)}>
      {showToolbar ? (
        <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
          {showBack ? (
            <Button variant="outline" size="sm" onClick={handleBack}>
              <ArrowLeftIcon />
              Back
            </Button>
          ) : null}
          {showTitle ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
              <div className="truncate text-sm font-semibold">{displayTitle}</div>
            </div>
          ) : (
            <div className="min-w-0 flex-1" />
          )}
          {pageCount > 0 ? (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
                disabled={pageNumber <= 1}
                aria-label="Previous page"
              >
                <ChevronLeftIcon />
              </Button>
              <div className="min-w-20 text-center text-xs tabular-nums text-muted-foreground">
                {pageNumber} / {pageCount}
              </div>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => setPageNumber((current) => Math.min(pageCount, current + 1))}
                disabled={pageNumber >= pageCount}
                aria-label="Next page"
              >
                <ChevronRightIcon />
              </Button>
            </div>
          ) : null}
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => zoomBy(-0.1)}
              disabled={!safeSrc || scale <= MIN_SCALE}
              aria-label="Zoom out"
            >
              <ZoomOutIcon />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => zoomBy(0.1)}
              disabled={!safeSrc || scale >= MAX_SCALE}
              aria-label="Zoom in"
            >
              <ZoomInIcon />
            </Button>
          </div>
          {safeSrc ? (
            <a href={safeSrc} download className={buttonVariants({ variant: "outline", size: "sm" })}>
              <DownloadIcon />
              Download
            </a>
          ) : null}
        </div>
      ) : null}

      {safeSrc ? (
        <div
          ref={viewerRef}
          className={cn(
            "relative min-h-0 flex-1 select-none overflow-auto bg-neutral-900 p-6",
            viewerClassName
          )}
          onPointerCancel={handlePointerEnd}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onWheel={handleWheel}
        >
          {status === "loading" ? (
            <ViewerMessage>
              <Loader2Icon className="size-5 animate-spin" />
              Loading PDF...
            </ViewerMessage>
          ) : null}
          {status === "error" ? (
            <ViewerMessage>
              <FileTextIcon className="size-5" />
              <span>{errorMessage ?? "Could not render this PDF."}</span>
            </ViewerMessage>
          ) : null}
          <div
            className={cn(
              "mx-auto flex w-fit min-w-0 justify-center",
              status === "ready" ? "opacity-100" : "opacity-0"
            )}
          >
            <canvas ref={canvasRef} className="bg-white shadow-lg" />
          </div>
          {rendering && status === "ready" ? (
            <div className="pointer-events-none absolute right-4 top-4 rounded-md bg-background/95 px-2 py-1 text-xs text-muted-foreground shadow-sm">
              Rendering...
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
          <div className="max-w-md space-y-2">
            <div className="font-heading text-lg font-semibold">PDF unavailable</div>
            <p className="text-sm text-muted-foreground">
              This viewer needs a saved Takeoff PDF URL or an HTTPS PDF source.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}

function ViewerMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="flex items-center gap-2 rounded-md bg-background px-3 py-2 text-sm text-foreground shadow-sm">
        {children}
      </div>
    </div>
  );
}

function readableError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "Could not render this PDF.";
}

function isRenderCancel(error: unknown): boolean {
  return error instanceof Error && error.name === "RenderingCancelledException";
}

async function calculateFitScale(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  viewer: HTMLDivElement | null
): Promise<number> {
  if (!viewer) return 1;

  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const rect = viewer.getBoundingClientRect();
  const style = window.getComputedStyle(viewer);
  const horizontalPadding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const verticalPadding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  const availableWidth = Math.max(1, rect.width - horizontalPadding);
  const availableHeight = Math.max(1, rect.height - verticalPadding);
  const fittedScale = Math.min(
    availableWidth / viewport.width,
    availableHeight / viewport.height
  );

  return clampScale(fittedScale);
}

function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(scale.toFixed(2))));
}

function safePageNumber(page: number | null | undefined): number {
  const value = page ?? NaN;
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.trunc(value);
}

function zoomAnchorFromViewer(
  viewer: HTMLDivElement,
  previousScale: number,
  anchor?: { clientX: number; clientY: number }
): ZoomAnchor {
  const rect = viewer.getBoundingClientRect();
  return {
    offsetX: anchor ? anchor.clientX - rect.left : viewer.clientWidth / 2,
    offsetY: anchor ? anchor.clientY - rect.top : viewer.clientHeight / 2,
    previousScale,
    scrollLeft: viewer.scrollLeft,
    scrollTop: viewer.scrollTop,
  };
}

function safeReturnPath(path: string | null | undefined): string | null {
  const trimmed = path?.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed === "/pdf-viewer" || trimmed.startsWith("/pdf-viewer?")) return null;
  return trimmed;
}

function referrerReturnPath(): string | null {
  if (typeof document === "undefined" || !document.referrer) return null;
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin !== window.location.origin) return null;
    return safeReturnPath(`${referrer.pathname}${referrer.search}${referrer.hash}`);
  } catch {
    return null;
  }
}
