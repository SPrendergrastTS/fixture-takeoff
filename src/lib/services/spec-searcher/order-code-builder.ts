import { normalizeManufacturerCatalogUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import type { OrderingGuide, OrderingGuideSegment, ResolvedFixture } from "@/lib/services/spec-searcher/types";
import { formatUnresolvedPlaceholder } from "@/lib/services/spec-searcher/types";

export function resolveSpecSheetDisplayUrl(url: string | null | undefined): string | null {
  if (!url?.trim()) return null;
  return normalizeManufacturerCatalogUrl(url) ?? url.trim();
}

/** Browser-open URL — proxies OEM PDFs through our download API when direct links 403/WAF. */
export function specSheetOpenUrl(url: string | null | undefined): string | null {
  const display = resolveSpecSheetDisplayUrl(url);
  if (!display) return null;
  if (display.startsWith("/api/")) return display;
  return `/api/fixture-intake/spec-sheet-download?url=${encodeURIComponent(display)}`;
}

export type OrderCodeBuilderSegment = {
  name: string;
  position: number;
  options: string[];
  selected?: string;
  status?: ResolvedFixture["specSheetSegments"][number]["status"];
  reason?: string;
  required: boolean;
};

export function isOrderCodePlaceholder(token?: string | null): boolean {
  if (!token?.trim()) return false;
  return token.startsWith("__") && token.endsWith("_UNKNOWN__");
}

export function initialOrderCodeSelections(result: ResolvedFixture): Record<string, string> {
  const out: Record<string, string> = {};

  for (const segment of result.specSheetSegments) {
    if (segment.token && !isOrderCodePlaceholder(segment.token)) {
      out[segment.segment] = segment.token;
    }
  }

  for (const [segment, token] of Object.entries(result.resolvedAttributes)) {
    if (token && !isOrderCodePlaceholder(token)) {
      out[segment] = token;
    }
  }

  return out;
}

export function orderCodeBuilderSegments(
  result: ResolvedFixture,
  selections: Record<string, string>
): OrderCodeBuilderSegment[] {
  const statusBySegment = new Map(
    result.specSheetSegments.map((segment) => [segment.segment, segment] as const)
  );
  const allowedBySegment = new Map(
    result.unresolvedPlaceholders.map((placeholder) => [
      placeholder.segment,
      placeholder.allowedValues ?? [],
    ] as const)
  );

  const guideSegments = result.orderingGuide?.segments ?? [];
  if (guideSegments.length > 0) {
    return [...guideSegments]
      .sort((a, b) => a.position - b.position)
      .map((segment) => toBuilderSegment(segment, statusBySegment, allowedBySegment, selections));
  }

  return result.unresolvedPlaceholders.map((placeholder, index) => {
    const status = statusBySegment.get(placeholder.segment);
    const options = dedupeOptions([
      ...(placeholder.allowedValues ?? []),
      selections[placeholder.segment],
      status?.token,
    ]);

    return {
      name: placeholder.segment,
      position: index,
      options,
      selected: selections[placeholder.segment],
      status: status?.status,
      reason: placeholder.reason,
      required: true,
    };
  });
}

function toBuilderSegment(
  segment: OrderingGuideSegment,
  statusBySegment: Map<string, ResolvedFixture["specSheetSegments"][number]>,
  allowedBySegment: Map<string, string[]>,
  selections: Record<string, string>
): OrderCodeBuilderSegment {
  const status = statusBySegment.get(segment.name);
  const options = dedupeOptions([
    ...segment.allowedValues,
    ...(allowedBySegment.get(segment.name) ?? []),
    selections[segment.name],
    status?.token,
  ]);

  return {
    name: segment.name,
    position: segment.position,
    options,
    selected: selections[segment.name],
    status: status?.status,
    reason: status?.reason,
    required: segment.required,
  };
}

export function buildOrderCodeFromSelections(
  segments: OrderCodeBuilderSegment[],
  selections: Record<string, string>
): string {
  return segments
    .map((segment) => {
      const selected = selections[segment.name]?.trim();
      if (selected) return selected;
      if (segment.required) return formatUnresolvedPlaceholder(segment.name);
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

function dedupeOptions(values: Array<string | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed || isOrderCodePlaceholder(trimmed) || seen.has(trimmed.toUpperCase())) continue;
    seen.add(trimmed.toUpperCase());
    out.push(trimmed);
  }
  return out;
}

export function specSheetPreviewUrl(input: {
  specSheetUrl: string;
  pageNumber: number | "auto";
  cropGuide?: boolean;
  size?: "default" | "large";
}): string {
  const params = new URLSearchParams({
    url: input.specSheetUrl,
    page: input.pageNumber === "auto" ? "auto" : String(input.pageNumber),
  });
  if (input.cropGuide) params.set("crop", "guide");
  if (input.size === "large") params.set("size", "large");
  return `/api/fixture-intake/spec-sheet-preview?${params.toString()}`;
}

export function productPagePreviewUrl(input: {
  productPageUrl: string;
  size?: "default" | "large";
}): string {
  const params = new URLSearchParams({ url: input.productPageUrl });
  if (input.size === "large") params.set("size", "large");
  return `/api/fixture-intake/product-page-preview?${params.toString()}`;
}

export type OemEvidencePreview = {
  kind: "spec_sheet" | "product_page";
  previewSrc: string;
  enlargedSrc: string;
  caption: string;
  dialogTitle: string;
  fullDocumentUrl?: string;
  fullDocumentLabel?: string;
};

export function oemEvidencePreview(result: ResolvedFixture): OemEvidencePreview | null {
  const guidePage = result.orderingGuidePageNumbers?.[0];
  const previewPage: number | "auto" =
    guidePage != null && guidePage >= 1 ? guidePage : "auto";

  const specSheetUrl = resolveSpecSheetDisplayUrl(result.specSheetUrl);
  if (specSheetUrl) {
    const previewSrc = specSheetPreviewUrl({
      specSheetUrl,
      pageNumber: previewPage,
      cropGuide: true,
    });
    return {
      kind: "spec_sheet",
      previewSrc,
      enlargedSrc: specSheetPreviewUrl({
        specSheetUrl,
        pageNumber: previewPage,
        cropGuide: true,
        size: "large",
      }),
      caption:
        previewPage === "auto"
          ? "Ordering guide evidence · configurations page"
          : `Ordering guide evidence · page ${previewPage}`,
      dialogTitle:
        previewPage === "auto"
          ? "Spec sheet ordering guide"
          : `Spec sheet ordering guide · page ${previewPage}`,
      fullDocumentUrl: specSheetOpenUrl(specSheetUrl) ?? specSheetUrl,
      fullDocumentLabel: "Open full document",
    };
  }

  if (result.productPageUrl) {
    const previewSrc = productPagePreviewUrl({ productPageUrl: result.productPageUrl });
    return {
      kind: "product_page",
      previewSrc,
      enlargedSrc: productPagePreviewUrl({
        productPageUrl: result.productPageUrl,
        size: "large",
      }),
      caption: "Product page evidence · Downloads scanned · no spec sheet found",
      dialogTitle: "OEM product page (not a spec sheet)",
      fullDocumentUrl: result.productPageUrl,
      fullDocumentLabel: "Open product page",
    };
  }

  return null;
}
