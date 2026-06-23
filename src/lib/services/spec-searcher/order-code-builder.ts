import {
  normalizeManufacturerCatalogUrl,
  weEfCatalogMatchesPartId,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { findOemConfiguratorAdapter } from "@/lib/services/spec-searcher/configurator-adapters";
import { matchExtractedOrderCodeValueToSpecOption } from "@/lib/services/spec-searcher/order-code-extract-matcher";
import { resolveProductFamily } from "@/lib/services/spec-searcher/product-family";
import type {
  ConfiguratorMirror,
  OrderingGuideSegment,
  OrderingGuideOptionRow,
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";
import { formatUnresolvedPlaceholder } from "@/lib/services/spec-searcher/types";

export function resolveSpecSheetDisplayUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/") || trimmed.startsWith("/pdf-viewer?")) return trimmed;
  return normalizeManufacturerCatalogUrl(trimmed) ?? trimmed;
}

export function specSheetOpenUrl(
  url: string | null | undefined,
  options?: {
    title?: string | null | undefined;
    returnTo?: string | null | undefined;
    pageNumber?: number | "auto" | null | undefined;
  }
): string | null {
  const display = resolveSpecSheetDisplayUrl(url);
  if (!display) return null;
  const src = specSheetPdfUrl(display);
  if (!src) return null;

  const params = new URLSearchParams({ src });
  const title = options?.title?.trim();
  const returnTo = options?.returnTo?.trim();
  if (title) params.set("title", title);
  if (returnTo) params.set("returnTo", returnTo);
  if (typeof options?.pageNumber === "number" && options.pageNumber >= 1) {
    params.set("page", String(Math.trunc(options.pageNumber)));
  } else if (options?.pageNumber === "auto") {
    params.set("page", "auto");
  }

  return `/pdf-viewer?${params.toString()}`;
}

export function resolveSpecFindSpecSheetDisplayUrl(
  result: SpecFindResult | null | undefined
): string | null {
  return resolveSpecSheetDisplayUrl(
    result?.savedSpecSheetOriginalUrl ?? result?.specSheetUrl
  );
}

export function specFindSpecSheetOpenUrl(
  result: SpecFindResult | null | undefined,
  options?: {
    returnTo?: string | null | undefined;
  }
): string | null {
  const saved = result?.savedSpecSheetUrl?.trim();
  if (saved) return saved;
  return specSheetOpenUrl(result?.specSheetUrl, {
    title: specFindSpecSheetTitle(result),
    returnTo: options?.returnTo,
  });
}

function specSheetPdfUrl(displayUrl: string): string | null {
  const legacyViewerSrc = pdfViewerSourceFromUrl(displayUrl);
  if (legacyViewerSrc) return legacyViewerSrc;
  if (displayUrl.startsWith("/api/")) return displayUrl;
  return `/api/fixture-intake/spec-sheet-download?url=${encodeURIComponent(displayUrl)}`;
}

function pdfViewerSourceFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url, "http://takeoff.local");
    if (parsed.pathname !== "/pdf-viewer") return null;
    return parsed.searchParams.get("src")?.trim() || null;
  } catch {
    return null;
  }
}

function specFindSpecSheetTitle(result: SpecFindResult | null | undefined): string {
  const tag = result?.tag?.trim();
  return tag ? `${tag} spec sheet` : "Spec sheet";
}

export type OrderCodeBuilderSegment = {
  name: string;
  position: number;
  options: string[];
  selected?: string;
  status?: ResolvedFixture["specSheetSegments"][number]["status"];
  reason?: string;
  required: boolean;
  optionsSource: "spec_sheet" | "none";
  evidence?: string;
};

export type OrderCodeExtractedValue =
  | string
  | {
      value?: string | null;
    }
  | null
  | undefined;

export type OrderCodeExtractedValues = Record<string, OrderCodeExtractedValue>;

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

  for (const segment of result.configuratorMirror?.segments ?? []) {
    if (segment.selectedValue && !isOrderCodePlaceholder(segment.selectedValue)) {
      out[segment.name] = segment.selectedValue;
    }
  }

  return out;
}

export function orderCodeBuilderSegments(
  result: ResolvedFixture,
  selections: Record<string, string>,
  options?: {
    sourceText?: string | null;
  }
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
  const optionRows = orderingGuideOptionRows(result, options?.sourceText);
  if (guideSegments.length > 0) {
    const builderGuideSegments = modelNumberConfiguratorGuideSegments(
      result,
      guideSegments,
      optionRows,
      options?.sourceText
    );
    return builderGuideSegments
      .filter(isModelNumberConfiguratorGuideSegment)
      .sort((a, b) => a.position - b.position)
      .map((segment) =>
        toBuilderSegment(segment, statusBySegment, allowedBySegment, selections, optionRows)
      );
  }

  const exactModelSegment = exactModelFallbackBuilderSegment(result, selections, options?.sourceText);
  if (exactModelSegment) return [exactModelSegment];

  return result.unresolvedPlaceholders.map((placeholder, index) => {
    const status = statusBySegment.get(placeholder.segment);
    const specSheetOptions = dedupeOptions(placeholder.allowedValues ?? []);
    const filteredOptions = filterOptionsForSegment(
      placeholder.segment,
      specSheetOptions,
      optionRows,
      selections
    );

    return {
      name: placeholder.segment,
      position: index,
      options: filteredOptions,
      selected: builderSelectedValue(
        placeholder.segment,
        true,
        filteredOptions,
        selections
      ),
      status: builderSegmentStatus(
        status?.status,
        placeholder.segment,
        true,
        filteredOptions,
        selections
      ),
      reason: builderSegmentReason(
        status?.reason ?? placeholder.reason,
        placeholder.segment,
        true,
        filteredOptions,
        selections
      ),
      required: true,
      optionsSource: filteredOptions.length > 0 ? "spec_sheet" : "none",
      evidence: placeholder.reason,
    };
  });
}

function exactModelFallbackBuilderSegment(
  result: ResolvedFixture,
  selections: Record<string, string>,
  sourceText?: string | null
): OrderCodeBuilderSegment | null {
  if (!hasOnlyGenericOrderingGuideGap(result)) return null;

  const model = exactModelFallbackValue(result, sourceText);
  if (!model) return null;
  const selected = selections["Model Number"]?.trim() || model;

  return {
    name: "Model Number",
    position: 0,
    options: [],
    selected,
    status: "confirmed",
    reason: "Exact model number appears in OEM source text",
    required: true,
    optionsSource: "none",
    evidence: "Exact model number appears in OEM source text",
  };
}

function hasOnlyGenericOrderingGuideGap(result: ResolvedFixture): boolean {
  return (
    result.unresolvedPlaceholders.length === 0 ||
    result.unresolvedPlaceholders.every((placeholder) =>
      sameOrderCodeToken(placeholder.segment, "ordering_guide")
    )
  );
}

function exactModelFallbackValue(
  result: ResolvedFixture,
  sourceText?: string | null
): string | null {
  const candidates = dedupeOptions([result.modelNumberRaw, result.finalModelNumber]);
  for (const candidate of candidates) {
    if (isWeakExactModelCandidate(candidate)) continue;
    if (sourceContainsExactModel(sourceText, candidate)) return candidate;
    const evidenceMatch = result.evidence.some(
      (evidence) =>
        /model|catalog/i.test(evidence.field) &&
        sameOrderCodeToken(evidence.value, candidate) &&
        evidence.confidence >= 0.7
    );
    if (evidenceMatch) return candidate;
  }
  return null;
}

function isWeakExactModelCandidate(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length < 4 || /^(?:n\/?a|none|tbc|unknown)$/i.test(trimmed);
}

function sourceContainsExactModel(sourceText: string | null | undefined, model: string): boolean {
  if (!sourceText?.trim()) return false;
  const upperSource = sourceText.toUpperCase();
  const upperModel = model.toUpperCase();
  if (upperSource.includes(upperModel)) return true;

  const compactModel = compactModelText(model);
  if (compactModel.length < 5) return false;
  return compactModelText(sourceText).includes(compactModel);
}

function compactModelText(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function toBuilderSegment(
  segment: OrderingGuideSegment,
  statusBySegment: Map<string, ResolvedFixture["specSheetSegments"][number]>,
  allowedBySegment: Map<string, string[]>,
  selections: Record<string, string>,
  optionRows: OrderingGuideOptionRow[]
): OrderCodeBuilderSegment {
  const status = statusBySegment.get(segment.name);
  const specSheetOptions = dedupeOptions([
    ...segment.allowedValues,
    ...(allowedBySegment.get(segment.name) ?? []),
  ]);
  const options = filterOptionsForSegment(
    segment.name,
    specSheetOptions,
    optionRows,
    selections
  );

  return {
    name: segment.name,
    position: segment.position,
    options,
    selected: builderSelectedValue(segment.name, segment.required, options, selections),
    status: builderSegmentStatus(
      status?.status,
      segment.name,
      segment.required,
      options,
      selections
    ),
    reason: builderSegmentReason(
      status?.reason,
      segment.name,
      segment.required,
      options,
      selections
    ),
    required: segment.required,
    optionsSource: options.length > 0 ? "spec_sheet" : "none",
    evidence: segment.evidence,
  };
}

function modelNumberConfiguratorGuideSegments(
  result: ResolvedFixture,
  guideSegments: OrderingGuideSegment[],
  optionRows: OrderingGuideOptionRow[],
  sourceText?: string | null
): OrderingGuideSegment[] {
  const adapter = findOemConfiguratorAdapter(result, sourceText);
  if (!adapter) return [...guideSegments];
  return adapter.buildSegments({ result, guideSegments, optionRows, sourceText });
}

function isModelNumberConfiguratorGuideSegment(segment: OrderingGuideSegment): boolean {
  const name = segment.name.toLowerCase();
  const evidence = segment.evidence.toLowerCase();
  if (
    evidence.includes("we-ef") &&
    evidence.includes("electrical description") &&
    (name.includes("driver") || name.includes("dimming"))
  ) {
    return false;
  }
  return true;
}

export function buildOrderCodeFromSelections(
  segments: OrderCodeBuilderSegment[],
  selections: Record<string, string>
): string {
  return segments
    .map((segment) => {
      const selected =
        validOrderCodeValueForOptions(selections[segment.name], segment.options) ??
        validOrderCodeValueForOptions(segment.selected, segment.options);
      if (selected) return selected;
      if (segment.required) return formatUnresolvedPlaceholder(segment.name);
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

export function buildAssembledOrderCodeFromSelections(
  result: ResolvedFixture,
  segments: OrderCodeBuilderSegment[],
  selections: Record<string, string>
): string {
  return (
    mergeRawModelNumberWithTrailingOrderCodeSegments(result, segments, selections) ??
    buildOrderCodeFromSelections(segments, selections)
  );
}

export function buildConfiguratorMirror(
  result: ResolvedFixture,
  selections: Record<string, string> = initialOrderCodeSelections(result),
  options?: {
    clearSegments?: string[];
    extractedValues?: OrderCodeExtractedValues;
    sourceText?: string | null;
  }
): ConfiguratorMirror {
  const baseSelections = {
    ...initialOrderCodeSelections(result),
    ...selections,
  };
  for (const segment of options?.clearSegments ?? []) {
    delete baseSelections[segment];
  }
  const builderSegmentsForInference = orderCodeBuilderSegments(result, baseSelections, {
    sourceText: options?.sourceText,
  });
  const modelNumberSelections = inferOrderCodeSelectionsFromModelNumber(
    result,
    builderSegmentsForInference
  );
  const modelInferredSelections = {
    ...baseSelections,
    ...modelNumberSelections,
  };
  const builderSegmentsForExtractedValues = orderCodeBuilderSegments(
    result,
    modelInferredSelections,
    {
      sourceText: options?.sourceText,
    }
  );
  const effectiveSelections = {
    ...modelInferredSelections,
    ...inferOrderCodeSelectionsFromExtractedValues(
      builderSegmentsForExtractedValues,
      options?.extractedValues,
      options?.sourceText
    ),
  };
  const statusBySegment = new Map(
    result.specSheetSegments.map((segment) => [segment.segment, segment] as const)
  );
  const builderSegments = orderCodeBuilderSegments(result, effectiveSelections, {
    sourceText: options?.sourceText,
  });
  const segments = builderSegments.map((segment) => {
    const source = statusBySegment.get(segment.name);
    const selectedValue =
      validOrderCodeValueForOptions(effectiveSelections[segment.name], segment.options) ??
      validOrderCodeValueForOptions(segment.selected, segment.options);
    const sourceValue =
      source?.token && validOrderCodeValueForOptions(source.token, segment.options)
        ? source.token
        : null;
    const gap = segment.required && !selectedValue;
    return {
      name: segment.name,
      position: segment.position,
      required: segment.required,
      allowedValues: segment.options,
      selectedValue,
      sourceValue,
      status: mirrorStatus(segment, gap),
      gap,
      reason: segment.reason ?? null,
    };
  });
  const assembledModelNumber = buildAssembledOrderCodeFromSelections(
    result,
    builderSegments,
    effectiveSelections
  );
  const gapCount = segments.filter((segment) => segment.gap).length;
  const productFamily = resolveProductFamily({
    existing: result.productFamily,
    guide: result.orderingGuide ?? null,
    evidence: result.evidence,
    productPageUrl: result.productPageUrl,
    manufacturer: result.manufacturer,
  });

  return {
    fixtureId: result.fixtureId,
    tag: result.tag,
    manufacturer: result.manufacturer,
    manufacturerDomain: result.manufacturerDomain,
    productFamily,
    modelNumberRaw: result.modelNumberRaw,
    specSheetUrl: result.specSheetUrl,
    productPageUrl: result.productPageUrl,
    productImageUrl: result.productImageUrl,
    orderingGuidePageNumbers: result.orderingGuidePageNumbers,
    segments,
    assembledModelNumber,
    hasGaps: gapCount > 0,
    gapCount,
  };
}

export function syncResolvedFixtureWithConfiguratorMirror(
  result: ResolvedFixture,
  options?: {
    extractedValues?: OrderCodeExtractedValues;
    productFamilyFallbacks?: Array<string | null | undefined>;
    mirror?: ConfiguratorMirror;
    sourceText?: string | null;
  }
): ResolvedFixture {
  const mirror =
    options?.mirror ??
    buildConfiguratorMirror(result, configuratorSelectionsFromMirror(result.configuratorMirror), {
      extractedValues: options?.extractedValues,
      sourceText: options?.sourceText,
    });
  const productFamily = resolveProductFamily({
    existing: result.productFamily,
    guide: result.orderingGuide ?? null,
    evidence: result.evidence,
    productPageUrl: result.productPageUrl,
    manufacturer: result.manufacturer,
    fallbackCandidates: options?.productFamilyFallbacks,
  });
  const syncedMirror =
    productFamily && mirror.productFamily !== productFamily
      ? { ...mirror, productFamily }
      : mirror;
  const finalModelNumber = syncedFinalModelNumber(result, syncedMirror);
  const unresolvedPlaceholders = unresolvedPlaceholdersFromMirror(syncedMirror);
  const unresolvedAttributes = unresolvedAttributesFromMirror(syncedMirror);
  const resolvedAttributes = resolvedAttributesFromMirror(result, syncedMirror);
  const specSheetSegments = specSheetSegmentsFromMirror(result, syncedMirror);
  const status = syncedResultStatus(result, syncedMirror, finalModelNumber);

  return {
    ...result,
    status,
    productFamily,
    finalModelNumber,
    unresolvedPlaceholders,
    specSheetSegments,
    resolvedAttributes,
    unresolvedAttributes,
    configuratorMirror: syncedMirror,
    nextActions: syncedNextActions(result, syncedMirror, status),
  };
}

export function ensureConfiguratorMirror(result: ResolvedFixture): ResolvedFixture {
  if (result.configuratorMirror) return result;
  return {
    ...result,
    configuratorMirror: buildConfiguratorMirror(result),
  };
}

export function inferOrderCodeSelectionsFromModelNumber(
  result: ResolvedFixture,
  segments: OrderCodeBuilderSegment[]
): Record<string, string> {
  const tokens = modelNumberOrderTokens(result.modelNumberRaw);
  if (tokens.length === 0 || segments.length === 0) return {};

  const out: Record<string, string> = {};
  let searchStart = 0;
  for (const segment of [...segments].sort((a, b) => a.position - b.position)) {
    const selected = validOrderCodeValueForOptions(segment.selected, segment.options);
    if (selected) {
      const selectedIndex = findOptionTokenIndex(tokens, selected, segment.options, searchStart);
      if (selectedIndex >= 0) searchStart = selectedIndex + 1;
      continue;
    }

    const match = findSegmentOptionInTokens(tokens, segment, searchStart);
    if (!match) continue;
    out[segment.name] = match.value;
    searchStart = match.index + 1;
  }

  return out;
}

export function inferOrderCodeSelectionsFromExtractedValues(
  segments: OrderCodeBuilderSegment[],
  extractedValues: OrderCodeExtractedValues | undefined,
  sourceText?: string | null
): Record<string, string> {
  if (!extractedValues) return {};

  const out: Record<string, string> = {};
  for (const segment of segments) {
    if (validOrderCodeValueForOptions(segment.selected, segment.options)) continue;
    const extractedValue = extractedOrderCodeValue(extractedValues[segment.name]);
    const inferred = matchExtractedOrderCodeValueToSpecOption(
      segment.name,
      extractedValue,
      segment.options,
      { sourceText }
    );
    if (inferred) out[segment.name] = inferred.value;
  }
  return out;
}

function extractedOrderCodeValue(value: OrderCodeExtractedValue): string | undefined {
  if (typeof value === "string") return value;
  return value?.value ?? undefined;
}

function configuratorSelectionsFromMirror(
  mirror: ConfiguratorMirror | null | undefined
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const segment of mirror?.segments ?? []) {
    if (segment.selectedValue && !isOrderCodePlaceholder(segment.selectedValue)) {
      out[segment.name] = segment.selectedValue;
    }
  }
  return out;
}

function unresolvedPlaceholdersFromMirror(
  mirror: ConfiguratorMirror
): ResolvedFixture["unresolvedPlaceholders"] {
  return mirror.segments
    .filter((segment) => segment.gap)
    .map((segment) => ({
      segment: segment.name,
      reason: segment.reason ?? "Select an OEM option to complete the order code.",
      ...(segment.allowedValues.length > 0 ? { allowedValues: segment.allowedValues } : {}),
    }));
}

function unresolvedAttributesFromMirror(mirror: ConfiguratorMirror): Record<string, string> {
  const out: Record<string, string> = {};
  for (const segment of mirror.segments) {
    if (segment.gap) out[segment.name] = formatUnresolvedPlaceholder(segment.name);
  }
  return out;
}

function resolvedAttributesFromMirror(
  result: ResolvedFixture,
  mirror: ConfiguratorMirror
): Record<string, string> {
  const out: Record<string, string> = {};
  const mirrorSegmentNames = new Set(mirror.segments.map((segment) => segment.name.toUpperCase()));
  for (const [segment, value] of Object.entries(result.resolvedAttributes ?? {})) {
    if (mirrorSegmentNames.has(segment.toUpperCase())) continue;
    if (!value || isOrderCodePlaceholder(value)) continue;
    out[segment] = value;
  }
  for (const segment of mirror.segments) {
    if (!segment.gap && segment.selectedValue && !isOrderCodePlaceholder(segment.selectedValue)) {
      out[segment.name] = segment.selectedValue;
    }
  }
  return out;
}

function specSheetSegmentsFromMirror(
  result: ResolvedFixture,
  mirror: ConfiguratorMirror
): ResolvedFixture["specSheetSegments"] {
  const mirrorSegments = mirror.segments;
  const existing = result.specSheetSegments.filter(
    (segment) =>
      !mirrorSegments.some((mirrorSegment) => sameOrderCodeToken(mirrorSegment.name, segment.segment))
  );
  return [
    ...existing,
    ...mirrorSegments.map((segment) => ({
      segment: segment.name,
      token: segment.selectedValue ?? (segment.gap ? formatUnresolvedPlaceholder(segment.name) : undefined),
      status: specSheetStatusFromMirrorSegment(segment),
      reason:
        segment.reason ??
        (segment.gap
          ? "Select an OEM option to complete the order code."
          : "Selected value matches a spec-sheet option."),
    })),
  ];
}

function specSheetStatusFromMirrorSegment(
  segment: ConfiguratorMirror["segments"][number]
): ResolvedFixture["specSheetSegments"][number]["status"] {
  if (segment.status === "confirmed") return "confirmed";
  if (segment.status === "inferred_from_valid_option") return "inferred_from_valid_option";
  if (segment.status === "conflict") return "conflict";
  if (!segment.gap && segment.selectedValue) return "inferred_from_valid_option";
  return "unresolved";
}

function syncedResultStatus(
  result: ResolvedFixture,
  mirror: ConfiguratorMirror,
  finalModelNumber: string | undefined
): ResolvedFixture["status"] {
  if (result.status === "not_found" || result.status === "conflicting_sources") {
    return result.status;
  }
  if (!finalModelNumber?.trim()) return result.status;
  if (mirror.hasGaps || finalModelNumberHasPlaceholder(finalModelNumber)) {
    return result.status === "needs_review" ? "needs_review" : "resolved_partial";
  }
  return "resolved";
}

function syncedFinalModelNumber(
  result: ResolvedFixture,
  mirror: ConfiguratorMirror
): string | undefined {
  if (hasOnlyGenericOrderingGuideMirrorGap(mirror)) {
    return result.modelNumberRaw?.trim() || result.finalModelNumber || mirror.assembledModelNumber;
  }
  return mirror.assembledModelNumber || result.finalModelNumber;
}

function hasOnlyGenericOrderingGuideMirrorGap(mirror: ConfiguratorMirror): boolean {
  return (
    mirror.segments.length === 1 &&
    mirror.segments[0]?.gap === true &&
    sameOrderCodeToken(mirror.segments[0].name, "ordering_guide")
  );
}

function finalModelNumberHasPlaceholder(modelNumber: string): boolean {
  return modelNumber.split(/\s+/).some((token) => isOrderCodePlaceholder(token));
}

function syncedNextActions(
  result: ResolvedFixture,
  mirror: ConfiguratorMirror,
  status: ResolvedFixture["status"]
): string[] {
  const gapActions = mirror.segments
    .filter((segment) => segment.gap)
    .map((segment) =>
      sameOrderCodeToken(segment.name, "ordering_guide")
        ? "Review the official spec sheet; no structured ordering guide was parsed."
        : `Select OEM ${segment.name} option to complete the order code.`
    );
  if (gapActions.length > 0) {
    const reviewActions = mirror.segments.some((segment) => segment.status === "conflict")
      ? ["Review conflicting segments against the OEM ordering guide."]
      : [];
    return [...gapActions, ...reviewActions].slice(0, 6);
  }
  if (status === "resolved") return [];
  return result.nextActions;
}

function mirrorStatus(
  segment: OrderCodeBuilderSegment,
  gap: boolean
): ConfiguratorMirror["segments"][number]["status"] {
  if (segment.status === "confirmed") return "confirmed";
  if (segment.status === "inferred_from_valid_option") {
    return "inferred_from_valid_option";
  }
  if (segment.status === "conflict") return "conflict";
  if (gap || segment.status === "unresolved") return "gap";
  return "optional";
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

function orderingGuideOptionRows(
  result: ResolvedFixture,
  sourceText?: string | null
): OrderingGuideOptionRow[] {
  const explicitRows = result.orderingGuide?.optionRows ?? [];
  if (!sourceText?.trim()) return explicitRows;
  const isWeEf = result.manufacturerDomain === "we-ef.com" || /\bWE-EF\b/i.test(sourceText);
  if (!isWeEf) return explicitRows;
  const derivedRows = deriveWeEfOptionRowsFromSpecText(sourceText);
  return derivedRows.length > 0 ? derivedRows : explicitRows;
}

function filterOptionsForSegment(
  segmentName: string,
  options: string[],
  rows: OrderingGuideOptionRow[],
  selections: Record<string, string>
): string[] {
  if (options.length === 0 || rows.length === 0) return options;

  const rowsWithSegment = rows.filter((row) => row[segmentName]?.trim());
  if (rowsWithSegment.length === 0) return options;

  const matchingRows = rowsWithSegment.filter((row) =>
    Object.entries(selections).every(([selectedSegment, selectedValue]) => {
      if (selectedSegment === segmentName) return true;
      const selected = selectedValue?.trim();
      const rowValue = row[selectedSegment]?.trim();
      return !selected || !rowValue || sameOrderCodeToken(rowValue, selected);
    })
  );
  if (matchingRows.length === 0) return options;

  const filtered = dedupeOptions(matchingRows.map((row) => row[segmentName]));
  return filtered.length > 0 ? filtered : options;
}

function sameOrderCodeToken(a: string, b: string): boolean {
  if (/^\d{3}-\d{4}/i.test(a.trim()) && /^\d{3}-\d{4}/i.test(b.trim())) {
    return weEfCatalogMatchesPartId(a, b);
  }
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

function builderSelectedValue(
  segmentName: string,
  required: boolean,
  options: string[],
  selections: Record<string, string>
): string | undefined {
  const selected = validOrderCodeValueForOptions(selections[segmentName], options);
  if (selected) return selected;
  if (required && options.length === 1) return options[0];
  return undefined;
}

function builderSegmentStatus(
  status: ResolvedFixture["specSheetSegments"][number]["status"] | undefined,
  segmentName: string,
  required: boolean,
  options: string[],
  selections: Record<string, string>
): ResolvedFixture["specSheetSegments"][number]["status"] | undefined {
  if (hasInvalidSpecSheetSelection(segmentName, options, selections)) {
    if (status === "conflict") return status;
    return "unresolved";
  }
  if (hasValidSpecSheetSelection(segmentName, options, selections)) {
    if (!status || status === "unresolved") return "inferred_from_valid_option";
  }
  if (isAutoSelectedSingleOption(segmentName, required, options, selections)) {
    if (!status || status === "unresolved") return "inferred_from_valid_option";
  }
  return status;
}

function builderSegmentReason(
  reason: string | undefined,
  segmentName: string,
  required: boolean,
  options: string[],
  selections: Record<string, string>
): string | undefined {
  if (hasInvalidSpecSheetSelection(segmentName, options, selections)) {
    return "Extracted value is not one of this segment's spec-sheet options.";
  }
  if (hasValidSpecSheetSelection(segmentName, options, selections) && !reason) {
    return "Selected value matches a spec-sheet option.";
  }
  if (hasValidSpecSheetSelection(segmentName, options, selections) && isUnmappedSegmentReason(reason)) {
    return "Selected value matches a spec-sheet option.";
  }
  if (isAutoSelectedSingleOption(segmentName, required, options, selections)) {
    return "Only one compatible spec-sheet option remains after the current selections.";
  }
  return reason;
}

function isUnmappedSegmentReason(reason: string | undefined): boolean {
  return Boolean(
    reason &&
      /(?:no schedule value mapped|could not map|not one of this segment's spec-sheet options)/i.test(
        reason
      )
  );
}

function isAutoSelectedSingleOption(
  segmentName: string,
  required: boolean,
  options: string[],
  selections: Record<string, string>
): boolean {
  return (
    required &&
    options.length === 1 &&
    !validOrderCodeValueForOptions(selections[segmentName], options)
  );
}

function hasInvalidSpecSheetSelection(
  segmentName: string,
  options: string[],
  selections: Record<string, string>
): boolean {
  const selected = selections[segmentName]?.trim();
  if (!selected || options.length === 0 || isOrderCodePlaceholder(selected)) return false;
  return !options.some((option) => sameOrderCodeToken(option, selected));
}

function hasValidSpecSheetSelection(
  segmentName: string,
  options: string[],
  selections: Record<string, string>
): boolean {
  const selected = selections[segmentName]?.trim();
  if (!selected || options.length === 0 || isOrderCodePlaceholder(selected)) return false;
  return options.some((option) => sameOrderCodeToken(option, selected));
}

function validOrderCodeValueForOptions(
  value: string | undefined,
  options: string[]
): string | null {
  const selected = value?.trim();
  if (!selected || isOrderCodePlaceholder(selected)) return null;
  if (options.length === 0) return selected;
  return options.find((option) => sameOrderCodeToken(option, selected)) ?? null;
}

function mergeRawModelNumberWithTrailingOrderCodeSegments(
  result: ResolvedFixture,
  segments: OrderCodeBuilderSegment[],
  selections: Record<string, string>
): string | null {
  const rawModel = result.modelNumberRaw?.trim();
  if (!rawModel || segments.length < 2 || isWeakExactModelCandidate(rawModel)) return null;

  const tokens = modelNumberOrderTokens(rawModel);
  if (tokens.length === 0) return null;

  const orderedSegments = [...segments].sort((a, b) => a.position - b.position);
  const states = orderedSegments.map((segment) => ({
    segment,
    selected:
      validOrderCodeValueForOptions(selections[segment.name], segment.options) ??
      validOrderCodeValueForOptions(segment.selected, segment.options),
    matched: false,
  }));

  let searchStart = 0;
  let matchedCount = 0;
  let lastMatchedSegmentIndex = -1;
  for (let index = 0; index < states.length; index += 1) {
    const state = states[index]!;
    if (!state.selected) continue;
    const tokenIndex = findOptionTokenIndex(
      tokens,
      state.selected,
      state.segment.options,
      searchStart
    );
    if (tokenIndex < 0) continue;
    state.matched = true;
    matchedCount += 1;
    lastMatchedSegmentIndex = index;
    searchStart = tokenIndex + 1;
  }

  if (matchedCount < 2 || lastMatchedSegmentIndex < 0) return null;
  if (states.slice(0, lastMatchedSegmentIndex + 1).some((state) => state.segment.required && !state.matched)) {
    return null;
  }

  const trailingTokens = states.slice(lastMatchedSegmentIndex + 1).flatMap((state) => {
    if (state.selected) return [state.selected];
    if (state.segment.required) return [formatUnresolvedPlaceholder(state.segment.name)];
    return [];
  });

  return [rawModel, ...trailingTokens].join(" ").trim();
}

function findSegmentOptionInTokens(
  tokens: string[],
  segment: OrderCodeBuilderSegment,
  startIndex: number
): { value: string; index: number } | null {
  if (segment.options.length === 0) return null;
  for (let index = Math.max(0, startIndex); index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const value = validOrderCodeValueForOptions(token, segment.options);
    if (value) return { value, index };
  }
  return null;
}

function findOptionTokenIndex(
  tokens: string[],
  value: string,
  options: string[],
  startIndex: number
): number {
  const validValue = validOrderCodeValueForOptions(value, options);
  if (!validValue) return -1;
  for (let index = Math.max(0, startIndex); index < tokens.length; index += 1) {
    if (sameOrderCodeToken(tokens[index]!, validValue)) return index;
  }
  return -1;
}

function modelNumberOrderTokens(value: string | null | undefined): string[] {
  const text = value?.trim();
  if (!text) return [];
  return [...text.matchAll(/\d{3}-\d{4}(?:_us)?|[A-Z]*\d+[A-Z]*|[A-Z]+/gi)].map(
    (match) => match[0]
  );
}

function deriveWeEfOptionRowsFromSpecText(text: string): OrderingGuideOptionRow[] {
  const configSection = sliceSection(text, /\bConfigurations\b/i, /\bWE-EF LIGHTING\b/i);
  if (!configSection) return [];

  const rows: OrderingGuideOptionRow[] = [];
  let currentDistribution: string | null = null;
  for (const rawLine of configSection.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const distribution = line.match(/^\[GP\]\s+.+$/i)?.[0];
    if (distribution) {
      currentDistribution = distribution.replace(/\s+/g, " ").trim();
      continue;
    }

    const row = line.match(
      /\b(?<part>\d{3}-\d{4}(?:_us)?)\b\s+(?<source>LED-[^\s]+)(?:\s+(?<ratedLumens>\d+(?:[.,]\d+)?\s*lm))?(?:\s+(?<ratedInput>\d+(?:[.,]\d+)?\s*W))?(?:\s+(?<cri>\d{2,3}))?/i
    );
    const part = row?.groups?.part;
    const source = row?.groups?.source;
    const ratedLumens = row?.groups?.ratedLumens?.replace(/\s+/g, " ");
    const ratedInput = row?.groups?.ratedInput?.replace(/\s+/g, " ");
    const cri = row?.groups?.cri;
    if (!part || !source) continue;

    const colorTemp = source.match(/\b(\d{4}K)\b/i)?.[1]?.toUpperCase();
    const wattage = source.match(/\b(\d+W)\b/i)?.[1]?.toUpperCase();
    rows.push({
      "Catalog Number": part,
      "Light Source": source,
      ...(currentDistribution
        ? { "Light Distribution": lightDistributionEvidenceTerm(currentDistribution) }
        : {}),
      ...(ratedLumens ? { "Rated Lumens": ratedLumens } : {}),
      ...(ratedLumens ? { Lumens: ratedLumens } : {}),
      ...(ratedInput ? { "Rated Input": ratedInput } : {}),
      ...(cri ? { CRI: cri } : {}),
      ...(colorTemp ? { "Color Temperature": colorTemp } : {}),
      ...(wattage ? { Wattage: wattage } : {}),
    });
  }

  return rows;
}

function sliceSection(text: string, start: RegExp, end: RegExp): string {
  const startMatch = start.exec(text);
  if (!startMatch || startMatch.index < 0) return "";
  const rest = text.slice(startMatch.index);
  const endMatch = end.exec(rest.slice(startMatch[0].length));
  if (!endMatch) return rest;
  return rest.slice(0, startMatch[0].length + endMatch.index);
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
  sourceLabel?: string;
  backedSegments?: string[];
  fullDocumentUrl?: string;
  fullDocumentLabel?: string;
};

export function oemEvidencePreview(
  result: ResolvedFixture,
  options?: {
    returnTo?: string | null | undefined;
  }
): OemEvidencePreview | null {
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
      fullDocumentUrl:
        specSheetOpenUrl(specSheetUrl, {
          returnTo: options?.returnTo,
          pageNumber: previewPage,
        }) ?? specSheetUrl,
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

type EvidenceSourceKey = "configurations" | "options" | "finish" | "electrical" | "guide";

type EvidencePreviewGroup = {
  key: EvidenceSourceKey;
  label: string;
  backedSegments: string[];
  segments: OrderCodeBuilderSegment[];
  pageNumber: number | "auto";
  cropGuide: boolean;
};

export function oemEvidencePreviews(
  result: ResolvedFixture,
  options?: {
    returnTo?: string | null | undefined;
    sourceText?: string | null | undefined;
    segments?: OrderCodeBuilderSegment[];
  }
): OemEvidencePreview[] {
  const specSheetUrl = resolveSpecSheetDisplayUrl(result.specSheetUrl);
  if (specSheetUrl) {
    const segments =
      options?.segments ??
      orderCodeBuilderSegments(result, initialOrderCodeSelections(result), {
        sourceText: options?.sourceText,
      });

    return evidencePreviewGroups(result, segments, options?.sourceText).map((group) => {
      const pageLabel =
        group.pageNumber === "auto" ? "configurations page" : `page ${group.pageNumber}`;
      const previewSrc = specSheetPreviewUrl({
        specSheetUrl,
        pageNumber: group.pageNumber,
        cropGuide: group.cropGuide,
      });

      return {
        kind: "spec_sheet" as const,
        previewSrc,
        enlargedSrc: specSheetPreviewUrl({
          specSheetUrl,
          pageNumber: group.pageNumber,
          cropGuide: group.cropGuide,
          size: "large",
        }),
        caption: `${group.label} evidence - ${pageLabel}`,
        dialogTitle: `${group.label} evidence - ${pageLabel}`,
        sourceLabel: group.label,
        backedSegments: group.backedSegments,
        fullDocumentUrl:
          specSheetOpenUrl(specSheetUrl, {
            returnTo: options?.returnTo,
            pageNumber: group.pageNumber,
          }) ?? specSheetUrl,
        fullDocumentLabel: "Open full document",
      };
    });
  }

  const fallback = oemEvidencePreview(result, { returnTo: options?.returnTo });
  if (!fallback) return [];
  return [{
    ...fallback,
    sourceLabel: fallback.kind === "product_page" ? "Product page" : "Ordering guide",
    backedSegments: [],
  }];
}

function evidencePreviewGroups(
  result: ResolvedFixture,
  segments: OrderCodeBuilderSegment[],
  sourceText?: string | null
): EvidencePreviewGroup[] {
  if (!hasMeaningfulSegmentEvidence(segments)) return [legacyEvidenceGroup(result)];

  const groupSeeds = new Map<
    EvidenceSourceKey,
    {
      backedSegments: Set<string>;
      segments: OrderCodeBuilderSegment[];
    }
  >();

  for (const segment of segments) {
    for (const key of evidenceSourceKeysForSegment(segment)) {
      const seed = groupSeeds.get(key) ?? {
        backedSegments: new Set<string>(),
        segments: [],
      };
      seed.backedSegments.add(segment.name);
      seed.segments.push(segment);
      groupSeeds.set(key, seed);
    }
  }

  if (groupSeeds.size === 0) return [legacyEvidenceGroup(result)];

  const preferredPage = firstValidPage(result.orderingGuidePageNumbers);
  return evidenceSourceOrder
    .filter((key) => groupSeeds.has(key))
    .map((key) => {
      const seed = groupSeeds.get(key)!;
      const pageNumber = evidencePageNumber(result, key, sourceText, preferredPage);
      return {
        key,
        label: evidenceSourceLabel(key),
        backedSegments: [...seed.backedSegments],
        segments: seed.segments,
        pageNumber,
        cropGuide: key === "configurations" || key === "guide",
      };
    });
}

const evidenceSourceOrder: EvidenceSourceKey[] = [
  "configurations",
  "options",
  "finish",
  "electrical",
  "guide",
];

function hasMeaningfulSegmentEvidence(segments: OrderCodeBuilderSegment[]): boolean {
  return segments.some((segment) => Boolean(segment.evidence?.trim()));
}

function legacyEvidenceGroup(result: ResolvedFixture): EvidencePreviewGroup {
  const guidePage = result.orderingGuidePageNumbers?.[0];
  const pageNumber: number | "auto" =
    guidePage != null && guidePage >= 1 ? guidePage : "auto";
  return {
    key: "guide",
    label: "Ordering guide",
    backedSegments: [],
    segments: [],
    pageNumber,
    cropGuide: true,
  };
}

function evidenceSourceKeysForSegment(segment: OrderCodeBuilderSegment): EvidenceSourceKey[] {
  const evidence = segment.evidence?.toLowerCase() ?? "";
  const name = segment.name.toLowerCase();
  const keys = new Set<EvidenceSourceKey>();

  if (evidence.includes("configuration")) keys.add("configurations");
  if (
    evidence.includes("options table") ||
    evidence.includes("options /") ||
    evidence.includes("/ configurations") ||
    (name.includes("distribution") && !evidence.includes("configuration"))
  ) {
    keys.add("options");
  }
  if (name.includes("color temperature") || name.includes("colour temperature")) {
    if (evidence.includes("configuration")) keys.add("configurations");
    keys.add("options");
  }
  if (name.includes("finish") || evidence.includes("finish")) keys.add("finish");
  if (
    name.includes("driver") ||
    name.includes("dimming") ||
    evidence.includes("electrical") ||
    evidence.includes("ballast")
  ) {
    keys.add("electrical");
  }
  if (keys.size === 0) keys.add("guide");

  return [...keys];
}

function evidenceSourceLabel(key: EvidenceSourceKey): string {
  switch (key) {
    case "configurations":
      return "Configurations table";
    case "options":
      return "Options table";
    case "finish":
      return "Finish / colors";
    case "electrical":
      return "Electrical description";
    case "guide":
      return "Ordering guide";
  }
}

function evidencePageNumber(
  result: ResolvedFixture,
  key: EvidenceSourceKey,
  sourceText: string | null | undefined,
  fallbackPage: number | "auto"
): number | "auto" {
  const terms =
    key === "guide"
      ? dedupeOptions([...evidencePageTerms(key), ...oemEvidencePageTerms(result)])
      : evidencePageTerms(key);
  return pageWithBestTermMatch(sourceText, terms) ?? fallbackPage;
}

function firstValidPage(pageNumbers: number[] | undefined): number | "auto" {
  const page = pageNumbers?.find((value) => Number.isFinite(value) && value >= 1);
  return page ?? "auto";
}

function evidencePageTerms(key: EvidenceSourceKey): string[] {
  switch (key) {
    case "configurations":
      return ["Configurations", "Part ID", "Light source", "Rated input", "CRI"];
    case "options":
      return [
        "Options",
        "Light distribution",
        "Color temperature",
        "Colour temperature",
        "Nominal Watt",
      ];
    case "finish":
      return ["Finish", "Colors", "Colours", "Material description", "RAL9004", "RAL9016"];
    case "electrical":
      return [
        "Electrical description",
        "Driver / Ballast",
        "Power supply",
        "DALI",
        "0-10V",
        "ECG",
      ];
    case "guide":
      return ["Ordering guide", "Configurations", "Catalog Number", "Model number"];
  }
}

function pageWithBestTermMatch(
  sourceText: string | null | undefined,
  terms: string[]
): number | null {
  const pages = splitPdfTextPages(sourceText);
  if (pages.length === 0) return null;

  let best: { pageNumber: number; score: number } | null = null;
  for (const page of pages) {
    const haystack = page.text.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (haystack.includes(term.toLowerCase())) score += evidenceTermPageScore(term);
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { pageNumber: page.pageNumber, score };
    }
  }

  return best?.pageNumber ?? null;
}

function evidenceTermPageScore(term: string): number {
  return /\d{4,}|[-_/]/.test(term) ? 4 : 1;
}

function lightDistributionEvidenceTerm(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const bracketed = trimmed.match(/^\[([A-Z0-9]+)\]/i)?.[1];
  return bracketed?.toUpperCase() ?? trimmed;
}

function oemEvidencePageTerms(result: ResolvedFixture): string[] {
  const values: Array<string | undefined> = [
    result.finalModelNumber,
    result.modelNumberRaw,
    result.productFamily,
    result.orderingGuide?.baseModel,
    ...(result.specSheetSegments ?? []).map((segment) => segment.token),
    ...Object.values(result.resolvedAttributes ?? {}),
  ];
  return dedupeOptions(values.filter((value) => !value?.includes("__"))).slice(0, 24);
}

function splitPdfTextPages(
  sourceText: string | null | undefined
): Array<{ pageNumber: number; text: string }> {
  if (!sourceText?.trim()) return [];
  const marker = /^---\s*Page\s+(\d+)\s*---\s*$/gim;
  const pages: Array<{ pageNumber: number; text: string }> = [];
  let currentPage: number | null = null;
  let currentStart = 0;
  let match: RegExpExecArray | null;

  while ((match = marker.exec(sourceText)) !== null) {
    if (currentPage != null) {
      pages.push({
        pageNumber: currentPage,
        text: sourceText.slice(currentStart, match.index),
      });
    }
    currentPage = Number.parseInt(match[1] ?? "", 10);
    currentStart = marker.lastIndex;
  }

  if (currentPage != null) {
    pages.push({
      pageNumber: currentPage,
      text: sourceText.slice(currentStart),
    });
  }

  return pages;
}
