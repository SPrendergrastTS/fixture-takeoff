"use client";

import * as React from "react";
import type { ColumnDef, OnChangeFn, VisibilityState } from "@tanstack/react-table";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleQuestionMarkIcon,
  FileTextIcon,
  GlobeIcon,
  GripVerticalIcon,
  ImagesIcon,
  Loader2Icon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
} from "lucide-react";

import {
  DataTable,
  DataTableRowDragHandle,
  type DataTableRowDropProps,
  type DataTableSubRow,
} from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ErrorState } from "@/components/ui/error-state";
import {
  FIXTURE_SEED_SORT_OPTIONS,
  type FixtureSeedSortMode,
} from "@/components/fixture-intake/fixture-seed-sort";
import { OemOrderCodeBuilder } from "@/components/fixture-intake/oem-order-code-builder";
import { ZoomPanImageViewport } from "@/components/drawings/zoom-pan-image-viewport";
import { PdfViewerPage } from "@/components/pdf-viewer/pdf-viewer-page";
import { useCurrentReturnTo } from "@/hooks/use-current-return-to";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { formatBidMoneyValue } from "@/lib/fixture-intake/bid-money";
import { encodeFixtureIdForUrl } from "@/lib/fixture-intake/fixture-paths";
import {
  isModelLikeDescription,
  modelPrefixHintForFixtureSeed,
} from "@/lib/fixture-intake/model-prefix-hints";
import {
  pdfExtractedValuesForOrderCode,
} from "@/lib/fixture-intake/order-code-extracted-values";
import {
  modelVerificationState,
  resolvedModelContainsScheduleModel,
  type ModelVerificationState,
} from "@/lib/fixture-intake/model-verification-status";
import { cn } from "@/lib/utils";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";
import {
  initialOrderCodeSelections,
  specFindSpecSheetOpenUrl,
  specSheetOpenUrl,
} from "@/lib/services/spec-searcher/order-code-builder";
import {
  canonicalExtraFieldKey,
  canonicalFieldFromHeader,
  extraFieldColumnDisplayLabel,
  normalizeExtraFieldValue,
  type CanonicalScheduleField,
} from "@/schemas/fixtureScheduleColumns";

export const BID_FIXTURE_TABLE_ROW_KIND_KEY = "__fixtureTableRowKind";
export const BID_FIXTURE_TABLE_ROW_KIND_BID = "bid";

export type FixtureSeedsTableProps = {
  fixtures: FixtureSeed[];
  tableFieldFixtures?: FixtureSeed[];
  hasUploads: boolean;
  completedWithoutFixtures: boolean;
  extractionWarnings: string[];
  isLoadingHistory: boolean;
  isExtracting: boolean;
  extractionError: string | null;
  needsExtraction: boolean;
  onExtract?: () => void;
  selectedFixtureId: string | null;
  selectedFixtureIds: Set<string>;
  onToggleFixtureSelection: (fixtureId: string, checked: boolean) => void;
  onToggleSelectAllLineItems: (checked: boolean) => void;
  documentId?: string | null;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  runningSpecFindFixtureIds: Set<string>;
  queuedSpecFindFixtureIds: string[];
  onFixtureUpdated?: (fixture: FixtureSeed) => void;
  onModelConfigureUpdated?: (result: ResolvedFixture) => void;
  columnVisibility?: VisibilityState;
  onColumnVisibilityChange?: OnChangeFn<VisibilityState>;
  rowFilters?: FixtureSeedRowFilter[];
  getRowExpansionState?: (fixture: FixtureSeed) => FixtureSeedRowExpansionState | null;
  onToggleRowExpansion?: (fixture: FixtureSeed) => void;
  getExpandedRows?: (fixture: FixtureSeed) => FixtureSeedExpandedRow[];
  getRowDropTarget?: (fixture: FixtureSeed) => DataTableRowDropProps | null;
};

export type FixtureSeedRowExpansionState = {
  expandable: boolean;
  expanded: boolean;
  label: string;
  title?: string;
  loading?: boolean;
};

export type FixtureSeedExpandedRow = {
  id: string;
  fixture: FixtureSeed;
  label: string;
  documentId?: string | null;
  className?: string;
  specFindResult?: SpecFindResult | null;
  modelConfigureResult?: ResolvedFixture | null;
  validationAction?: FixtureSeedExpandedRowAction;
  selectionAction?: FixtureSeedExpandedRowSelectionAction;
  dragAction?: FixtureSeedExpandedRowDragAction;
  dropTarget?: FixtureSeedExpandedRowDropTarget;
  onOpen?: () => void;
  onFixtureUpdated?: (fixture: FixtureSeed) => void;
  onSaveField?: SaveFixtureTableField;
};

export type FixtureSeedExpandedRowAction = {
  label: string;
  title?: string;
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
};

export type FixtureSeedExpandedRowSelectionAction = {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
};

export type FixtureSeedExpandedRowDragAction = {
  label: string;
  onDragStart: React.DragEventHandler<HTMLElement>;
  onDragEnd?: React.DragEventHandler<HTMLElement>;
};

export type FixtureSeedExpandedRowDropTarget = Pick<
  DataTableRowDropProps,
  "className" | "onDragEnter" | "onDragLeave" | "onDragOver" | "onDrop"
>;

export type FixtureTableField = {
  id: string;
  key: string;
  label: string;
  source: CanonicalScheduleField["source"];
  saveKey?: string;
  saveSource?: CanonicalScheduleField["source"];
  evidenceFieldNames?: string[];
  widthClassName?: string;
  getValue: (fixture: FixtureSeed, context: FixtureTableContext) => string;
};

export type FixtureSeedRowFilterOperator = "oneOf";

export type FixtureSeedRowFilter = {
  id: string;
  fieldId: string;
  operator: FixtureSeedRowFilterOperator;
  values: string[];
};

type FixtureTableContext = {
  specFindByFixtureId: Map<string, SpecFindResult>;
  modelConfigureByFixtureId: Map<string, ResolvedFixture>;
};

type FixtureSeedColumnVisibilityOptions = {
  specFindResults?: SpecFindResult[];
  modelConfigureResults?: ResolvedFixture[];
};

type FixtureSchemaCategory =
  | "linear"
  | "downlight"
  | "panel"
  | "exterior"
  | "control"
  | "general";

export type SaveFixtureTableField = (
  fixture: FixtureSeed,
  field: FixtureTableField,
  value: string
) => Promise<void>;

type FixtureSelectionStore = {
  subscribe: (listener: () => void) => () => void;
  subscribeFixture: (fixtureId: string, listener: () => void) => () => void;
  isSelected: (fixtureId: string) => boolean;
  areAllSelected: (fixtureIds: readonly string[]) => boolean;
  replace: (fixtureIds: ReadonlySet<string>) => void;
  setSelected: (fixtureId: string, checked: boolean) => void;
  setAll: (fixtureIds: readonly string[], checked: boolean) => void;
};

const RESERVED_TECHNICAL_ATTRIBUTE_KEYS = new Set([
  "agentProductFamilyOverride",
  "agentResolvedModelOverride",
  BID_FIXTURE_TABLE_ROW_KIND_KEY,
  "userNotes",
]);
const VALIDATION_REVIEW_NOTE_PREFIX = "validationReview:";
const FIXTURE_TABLE_ORDER_STORAGE_PREFIX = "fixture-intake:fixture-table-order:";
const FIXTURE_TABLE_HEAD_FILL = "bg-muted";
const FIXTURE_TABLE_BID_ROW_FILL =
  "bg-[color-mix(in_oklch,var(--muted)_18%,var(--background))]";
const FIXTURE_TABLE_LOCKED_COLUMN_IDS = ["select", "tag"];
const FIXTURE_TABLE_ROW_REORDER_COLUMN_ID = "__row_reorder";
const MemoizedDataTable = React.memo(DataTable) as typeof DataTable;
const EMPTY_FIXTURE_SEED_MENU_FIXTURES: FixtureSeed[] = [];
const EMPTY_FIXTURE_SEED_ROW_FILTERS: FixtureSeedRowFilter[] = [];
const FIXTURE_ROW_TAG_FILTER_ID = "__fixture_row_tag_filter";

const BID_COMMERCIAL_TABLE_FIELD_KEYS = new Set([
  "bidUnitPrice",
  "bidTax",
  "bidExtendedPrice",
  "bidTotal",
  "bidLeadTime",
  "bidAlternate",
]);

type FixtureTableOrderPreference = {
  rowOrder?: string[];
  columnOrder?: string[];
};

const KNOWN_EVIDENCE_FIELD_NAMES = new Set(
  [
    "tag",
    "manufacturer",
    "manufacturerRaw",
    "model",
    "modelNumberRaw",
    "catalogNumber",
    "company",
    "product",
    "productName",
    "description",
    "scheduleDescription",
    "quantity",
    "location",
    "lampType",
    "type",
    "mounting",
    "size",
    "length",
    "dimensions",
    "width",
    "height",
    "depth",
    "diameter",
    "diam",
    "dia",
    "cutOutRequired",
    "cutOut",
    "cutout",
    "recessDepth",
    "spikeLength",
    "weight",
    "wt",
    "wattage",
    "load",
    "wattsPerFoot",
    "wattsPerFt",
    "watts/ft",
    "watts per foot",
    "w/ft",
    "efficacy",
    "lumens",
    "voltage",
    "driver",
    "dimming",
    "colorTemp",
    "colourTemperature",
    "colorTemperature",
    "cri",
    "finish",
    "distribution",
    "lightDistribution",
    "beam",
    "beamAngle",
    "lens",
    "emergency",
    "environmentRating",
    "environment",
    "ip",
    "ipRating",
    "ingressProtection",
    "certifications",
    "accessories",
    "acessories",
    "control",
    "remarks",
    "bidNotes",
    "bidUnitPrice",
    "unitPrice",
    "unit price",
    "net price",
    "price ea",
    "price each",
    "each",
    "ea",
    "rate",
    "bidTax",
    "tax",
    "vat",
    "bidExtendedPrice",
    "extendedPrice",
    "extended price",
    "extended total",
    "ext total",
    "ext. total",
    "line total",
    "line amount",
    "amount",
    "net amount",
    "value",
    "bidTotal",
    "bid total",
    "total",
    "bidLeadTime",
    "leadTime",
    "lead time",
    "delivery",
    "delivery time",
    "availability",
    "bidAlternate",
    "alternate",
    "alt",
    "substitution",
    "substitute",
    "bidderCompany",
    "bidderName",
    "bidderContact",
    "bidTimestamp",
    "bidDate",
    "quoteDate",
    "quotationDate",
    "proposalDate",
    "submittedDate",
    "vendor",
    "vendorName",
    "vendorContact",
    "supplier",
    "supplierName",
    "supplierContact",
    "note",
    "notes",
    "contact",
    "contactName",
    "email",
    "eMail",
    "emailAddress",
    "tel",
    "telNo",
    "telephone",
    "phone",
    "phoneNumber",
  ].map(normalizeFieldKey)
);

function normalizeFieldKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function stringValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function stringArraysEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function stringSetsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}

function mergeTableOrder(preferredOrder: string[], allIds: string[]): string[] {
  if (allIds.length === 0) return [];

  const allIdSet = new Set(allIds);
  const preferred = preferredOrder.filter((id) => allIdSet.has(id));
  const preferredSet = new Set(preferred);
  const missing = allIds.filter((id) => !preferredSet.has(id));
  return [...preferred, ...missing];
}

function createFixtureSelectionStore(initialFixtureIds: ReadonlySet<string>): FixtureSelectionStore {
  let selectedFixtureIds = new Set(initialFixtureIds);
  const listeners = new Set<() => void>();
  const fixtureListeners = new Map<string, Set<() => void>>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function emitFixture(fixtureId: string) {
    for (const listener of fixtureListeners.get(fixtureId) ?? []) listener();
  }

  function emitAllFixtures() {
    for (const listenersForFixture of fixtureListeners.values()) {
      for (const listener of listenersForFixture) listener();
    }
  }

  function replace(nextFixtureIds: ReadonlySet<string>) {
    if (stringSetsEqual(selectedFixtureIds, nextFixtureIds)) return;
    selectedFixtureIds = new Set(nextFixtureIds);
    emit();
    emitAllFixtures();
  }

  function setSelected(fixtureId: string, checked: boolean) {
    if (selectedFixtureIds.has(fixtureId) === checked) return;
    const nextFixtureIds = new Set(selectedFixtureIds);
    if (checked) nextFixtureIds.add(fixtureId);
    else nextFixtureIds.delete(fixtureId);
    selectedFixtureIds = nextFixtureIds;
    emit();
    emitFixture(fixtureId);
  }

  function setAll(fixtureIds: readonly string[], checked: boolean) {
    const nextFixtureIds = checked ? new Set(fixtureIds) : new Set<string>();
    if (stringSetsEqual(selectedFixtureIds, nextFixtureIds)) return;
    selectedFixtureIds = nextFixtureIds;
    emit();
    emitAllFixtures();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeFixture(fixtureId, listener) {
      const listenersForFixture = fixtureListeners.get(fixtureId) ?? new Set<() => void>();
      listenersForFixture.add(listener);
      fixtureListeners.set(fixtureId, listenersForFixture);
      return () => {
        listenersForFixture.delete(listener);
        if (listenersForFixture.size === 0) fixtureListeners.delete(fixtureId);
      };
    },
    isSelected: (fixtureId) => selectedFixtureIds.has(fixtureId),
    areAllSelected: (fixtureIds) =>
      fixtureIds.length > 0 && fixtureIds.every((fixtureId) => selectedFixtureIds.has(fixtureId)),
    replace,
    setSelected,
    setAll,
  };
}

function readFixtureTableOrderPreference(storageKey: string): FixtureTableOrderPreference {
  if (typeof window === "undefined") return {};

  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};

    const parsed = JSON.parse(raw) as FixtureTableOrderPreference;
    return {
      rowOrder: Array.isArray(parsed.rowOrder)
        ? parsed.rowOrder.filter((id): id is string => typeof id === "string")
        : [],
      columnOrder: Array.isArray(parsed.columnOrder)
        ? parsed.columnOrder.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    return {};
  }
}

function technicalAttributeValue(fixture: FixtureSeed, key: string): string {
  return stringValue(fixture.technicalAttributes?.[key]).trim();
}

function evidenceValue(fixture: FixtureSeed, fieldNames: string[]): string {
  const normalized = fieldMatchKeySet(fieldNames);
  const item = fixture.sourceEvidence.find((candidate) => {
    const value = candidate.value?.trim();
    return Boolean(value) && fieldMatchKeys(candidate.fieldName).some((key) => normalized.has(key));
  });
  return item?.value?.trim() ?? "";
}

function locationEvidenceValue(fixture: FixtureSeed): string {
  const normalized = fieldMatchKeySet(["location", "roomOrArea"]);
  const candidates = fixture.sourceEvidence
    .filter((candidate) => {
      const value = candidate.value?.trim();
      return Boolean(value) && fieldMatchKeys(candidate.fieldName).some((key) => normalized.has(key));
    })
    .map((candidate) => candidate.value?.trim() ?? "")
    .filter(Boolean);

  return candidates.find((value) => /[a-z]/i.test(value)) ?? "";
}

function isMetricOrDateOnlyRemark(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return true;
  if (/^date\s*:/i.test(normalized)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(normalized)) return true;
  if (/^\d+(?:\.\d+)?\s*W(?:\s*\/\s*(?:m|ft))?$/i.test(normalized)) return true;
  if (/^\d+(?:\.\d+)?\+?$/.test(normalized)) return true;
  return false;
}

function remarksValue(fixture: FixtureSeed): string {
  const attr = technicalAttributeValue(fixture, "remarks");
  if (attr && !isMetricOrDateOnlyRemark(attr)) return attr;

  const evidence = evidenceValue(fixture, ["remarks"]);
  if (evidence && !isMetricOrDateOnlyRemark(evidence)) return evidence;

  return "";
}

function comparableScheduleText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isUnhelpfulDescriptionValue(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return true;
  if (isMetricOrDateOnlyRemark(normalized)) return true;
  if (/^(?:dimmable\s+)?control\s+gear\.?$/i.test(normalized)) return true;
  if (/^dimmable\s+control\s+gear\.?$/i.test(normalized)) return true;
  return false;
}

function fixtureProductValue(fixture: FixtureSeed): string {
  return (
    evidenceValue(fixture, ["product", "productName"]) ||
    modelPrefixHintForFixtureSeed(fixture)?.productName ||
    ""
  );
}

function fixtureDescriptionValue(fixture: FixtureSeed): string {
  const product = fixtureProductValue(fixture);
  const productComparable = comparableScheduleText(product);
  const locationComparable = comparableScheduleText(locationEvidenceValue(fixture));
  const modelCandidates = [
    fixture.modelNumberRaw,
    fixture.modelNumberCleanGuess,
  ].filter((value): value is string => Boolean(value?.trim()));
  const modelComparables = modelCandidates.map(comparableScheduleText).filter(Boolean);
  const candidates = [
    evidenceValue(fixture, ["description"]),
    evidenceValue(fixture, ["scheduleDescription"]),
    fixture.description ?? "",
  ];

  for (const candidate of candidates) {
    const value = candidate.trim();
    if (isUnhelpfulDescriptionValue(value)) continue;
    if (productComparable && comparableScheduleText(value) === productComparable) continue;
    if (locationComparable && comparableScheduleText(value) === locationComparable) continue;
    if (modelComparables.includes(comparableScheduleText(value))) continue;
    if (modelCandidates.some((model) => isModelLikeDescription(value, model))) continue;
    return value;
  }

  return "";
}

function isUnhelpfulBidNoteValue(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return true;
  if (isMetricOrDateOnlyRemark(normalized)) return true;
  if (/^\d+(?:\.\d+)?\s*(?:W|lm|lm\/W|K)\+?$/i.test(normalized)) return true;
  return false;
}

function bidNotesValue(fixture: FixtureSeed): string {
  const wattage = comparableScheduleText(technicalAttributeValue(fixture, "wattage"));
  const lumens = comparableScheduleText(technicalAttributeValue(fixture, "lumens"));
  const efficacy = comparableScheduleText(technicalAttributeValue(fixture, "efficacy"));
  const candidates = [
    technicalAttributeValue(fixture, "bidNotes"),
    evidenceValue(fixture, ["bidNotes", "note", "notes", "Note", "Note:"]),
  ];

  for (const candidate of candidates) {
    const value = candidate.trim();
    if (isUnhelpfulBidNoteValue(value)) continue;
    const comparable = comparableScheduleText(value);
    if (comparable && [wattage, lumens, efficacy].some((known) => known && known === comparable)) {
      continue;
    }
    return value;
  }

  return "";
}

function bidderContactValue(fixture: FixtureSeed): string {
  const explicit =
    technicalAttributeValue(fixture, "bidderContact") ||
    evidenceValue(fixture, [
      "bidderContact",
      "bid contact",
      "bidder contact",
      "vendor contact",
      "supplier contact",
    ]);
  if (explicit) return explicit;

  const name = firstFixtureContactValue(fixture, ["name", "contact", "contactName"]);
  const email = firstFixtureContactValue(fixture, ["email", "emailAddress", "e mail"]);
  const phone = firstFixtureContactValue(fixture, [
    "phone",
    "telephone",
    "tel",
    "tel no",
    "tel no.",
    "phoneNumber",
  ]);
  return [name, email, phone].filter((value): value is string => Boolean(value)).join(" | ");
}

function firstFixtureContactValue(fixture: FixtureSeed, keys: string[]): string | null {
  const normalizedKeys = new Set(keys.map(normalizeFieldKey));
  for (const contact of fixture.contacts ?? []) {
    for (const [field, value] of Object.entries(contact)) {
      if (!normalizedKeys.has(normalizeFieldKey(field))) continue;
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function bidTimestampValue(fixture: FixtureSeed): string {
  const value =
    technicalAttributeValue(fixture, "bidTimestamp") ||
    evidenceValue(fixture, [
      "bidTimestamp",
      "bid date",
      "quote date",
      "quotation date",
      "proposal date",
      "submitted date",
    ]);
  if (!value) return "";

  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function firstTechnicalAttributeValue(fixture: FixtureSeed, keys: string[]): string {
  for (const key of keys) {
    const value = technicalAttributeValue(fixture, key);
    if (value) return value;
  }
  return "";
}

function commercialAttributeValue(
  fixture: FixtureSeed,
  technicalKeys: string[],
  evidenceFieldNames: string[]
): string {
  return firstTechnicalAttributeValue(fixture, technicalKeys) || evidenceValue(fixture, evidenceFieldNames);
}

function commercialMoneyAttributeValue(
  fixture: FixtureSeed,
  technicalKeys: string[],
  evidenceFieldNames: string[]
): string {
  return formatBidMoneyValue(commercialAttributeValue(fixture, technicalKeys, evidenceFieldNames));
}

function normalizeCriDisplayValue(value: string): string {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return "";

  const explicit =
    normalized.match(/\b(?:CRI|RA)\s*[:=-]?\s*(\d{2,3}\+?)(?=\s|$|[),;])/i) ??
    normalized.match(/\b(\d{2,3}\+?)\s*(?:CRI|RA|%)(?=\s|$|[),;])/i);
  if (explicit?.[1]) return explicit[1];

  if (/^\d{2,3}\+?$/.test(normalized)) return normalized;
  return "";
}

function criValue(fixture: FixtureSeed): string {
  const candidates = [
    technicalAttributeValue(fixture, "cri"),
    evidenceValue(fixture, [
      "cri",
      "color rendering",
      "colour rendering",
      "color rendering (CRI)",
      "colour rendering (CRI)",
    ]),
  ];

  for (const candidate of candidates) {
    const value = normalizeCriDisplayValue(candidate);
    if (value) return value;
  }

  return "";
}

function agentResolvedModelValue(
  fixture: FixtureSeed,
  context: FixtureTableContext
): string {
  const override = technicalAttributeValue(fixture, "agentResolvedModelOverride");
  if (override) return override;

  const model = context.modelConfigureByFixtureId.get(fixture.fixtureId);
  const finalModel = model?.finalModelNumber?.trim();
  if (!finalModel || !resolvedModelContainsScheduleModel(fixture, model)) return "";
  return finalModel;
}

function evidencePageForField(fixture: FixtureSeed, field: FixtureTableField): number | undefined {
  const names = field.evidenceFieldNames ?? [field.key];
  const normalized = fieldMatchKeySet(names);
  const item = fixture.sourceEvidence.find((candidate) =>
    fieldMatchKeys(candidate.fieldName).some((key) => normalized.has(key))
  );
  return item?.page ?? undefined;
}

function applyOptimisticFixtureFieldEdit(
  fixture: FixtureSeed,
  field: CanonicalScheduleField,
  page: number | undefined,
  tableField: FixtureTableField
): FixtureSeed {
  const value = field.value.trim();
  const next: FixtureSeed = {
    ...fixture,
    sourceEvidence: fixture.sourceEvidence.map((item) => ({ ...item })),
    technicalAttributes: { ...(fixture.technicalAttributes ?? {}) },
  };

  const upsertEvidence = (fallbackFieldName: string) => {
    const fieldNames = tableField.evidenceFieldNames?.length
      ? tableField.evidenceFieldNames
      : [fallbackFieldName];
    const normalized = fieldMatchKeySet(fieldNames);
    const idx = next.sourceEvidence.findIndex(
      (item) =>
        (page == null || item.page === page) &&
        fieldMatchKeys(item.fieldName).some((key) => normalized.has(key))
    );

    if (idx >= 0) {
      if (!value) {
        next.sourceEvidence.splice(idx, 1);
        return;
      }
      next.sourceEvidence[idx] = {
        ...next.sourceEvidence[idx]!,
        value,
        rawText: value,
        inferred: false,
        extractor: "manual",
      };
      return;
    }

    if (!value) return;
    const ref =
      next.sourceEvidence.find((item) => page == null || item.page === page) ??
      next.sourceEvidence[0];
    next.sourceEvidence.push({
      id: null,
      fieldName: fieldNames[0] ?? fallbackFieldName,
      value,
      rawText: value,
      sourceFile: ref?.sourceFile ?? "",
      page: page ?? ref?.page ?? null,
      sheet: null,
      row: null,
      column: null,
      inferred: false,
      extractor: "manual",
    });
  };

  switch (field.key) {
    case "tag":
      next.tag = value || null;
      break;
    case "manufacturer":
      next.manufacturerRaw = value || null;
      next.manufacturerNormalized = value || null;
      break;
    case "model":
      next.modelNumberRaw = value || null;
      break;
    case "description":
      next.description = value || null;
      upsertEvidence("description");
      break;
    case "quantity": {
      const parsed = Number.parseFloat(value);
      next.quantity = value && Number.isFinite(parsed) ? parsed : null;
      break;
    }
    case "product":
      upsertEvidence("productName");
      break;
    case "location":
      upsertEvidence("location");
      break;
    default:
      if (value) next.technicalAttributes[field.key] = value;
      else delete next.technicalAttributes[field.key];
      break;
  }

  return next;
}

function cleanDynamicEvidenceFieldName(fieldName: string): string {
  return fieldName.trim().replace(/:+$/, "");
}

function isUsefulDynamicEvidenceFieldName(fieldName: string): boolean {
  const trimmed = cleanDynamicEvidenceFieldName(fieldName);
  if (!trimmed || trimmed.length > 36) return false;
  if (/^l\d+[a-z]?$/i.test(trimmed)) return false;
  if (/^\d/.test(trimmed)) return false;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return false;
  if (/^[A-Z0-9+/-]{1,6}$/.test(trimmed)) return false;

  const words = trimmed.replace(/[():/]+/g, " ").split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  if (words.some((word) => word.length > 20)) return false;
  return true;
}

function pushUniqueFieldNames(target: string[], names: string[]): void {
  const seen = new Set(target.map(normalizeFieldKey));
  for (const name of names) {
    const trimmed = cleanDynamicEvidenceFieldName(name);
    if (!trimmed) continue;
    const normalized = normalizeFieldKey(trimmed);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    target.push(trimmed);
  }
}

function addExistingFieldKeyAliases(target: Set<string>, key: string): void {
  for (const matchKey of fieldMatchKeys(key)) target.add(matchKey);
}

function isDuplicateDynamicFieldHeader(
  header: string,
  existing: Set<string>
): boolean {
  const cleaned = cleanDynamicEvidenceFieldName(header);
  if (!cleaned) return true;

  const normalized = normalizeFieldKey(cleaned);
  if (existing.has(normalized) || KNOWN_EVIDENCE_FIELD_NAMES.has(normalized)) {
    return true;
  }

  const canonicalField = canonicalFieldFromHeader(cleaned);
  if (canonicalField && existing.has(normalizeFieldKey(canonicalField))) {
    return true;
  }

  const canonicalExtra = canonicalExtraFieldKey(cleaned);
  const canonicalExtraNormalized = normalizeFieldKey(canonicalExtra);
  return (
    existing.has(canonicalExtraNormalized) ||
    KNOWN_EVIDENCE_FIELD_NAMES.has(canonicalExtraNormalized)
  );
}

function fieldMatchKeys(fieldName: string): string[] {
  const cleaned = cleanDynamicEvidenceFieldName(fieldName);
  if (!cleaned) return [];

  const keys = new Set<string>([normalizeFieldKey(cleaned)]);

  const canonicalField = canonicalFieldFromHeader(cleaned);
  if (canonicalField) keys.add(normalizeFieldKey(canonicalField));

  const canonicalExtra = canonicalExtraFieldKey(cleaned);
  if (canonicalExtra) keys.add(normalizeFieldKey(canonicalExtra));

  return [...keys];
}

function fieldMatchKeySet(fieldNames: string[]): Set<string> {
  const keys = new Set<string>();
  for (const fieldName of fieldNames) {
    for (const key of fieldMatchKeys(fieldName)) keys.add(key);
  }
  return keys;
}

function mergedDynamicFieldValue(
  fixture: FixtureSeed,
  canonicalKey: string,
  fieldNames: string[]
): string {
  for (const name of [canonicalKey, ...fieldNames]) {
    const value = technicalAttributeValue(fixture, name);
    if (value) return normalizeExtraFieldValue(canonicalKey, value);
  }

  const value = evidenceValue(fixture, [canonicalKey, ...fieldNames]);
  return value ? normalizeExtraFieldValue(canonicalKey, value) : "";
}

function mergeDynamicFixtureField(
  dynamic: Map<string, FixtureTableField>,
  {
    canonicalKey,
    fieldNames,
    source,
  }: {
    canonicalKey: string;
    fieldNames: string[];
    source: CanonicalScheduleField["source"];
  }
): void {
  const id = `dynamic:${normalizeFieldKey(canonicalKey)}`;
  const existing = dynamic.get(id);

  if (existing) {
    if (source === "parsed" && existing.source === "inferred") {
      existing.source = "parsed";
    }
    const names = existing.evidenceFieldNames ?? [];
    pushUniqueFieldNames(names, [canonicalKey, ...fieldNames]);
    existing.evidenceFieldNames = names;
    return;
  }

  const names: string[] = [];
  pushUniqueFieldNames(names, [canonicalKey, ...fieldNames]);
  dynamic.set(id, {
    id,
    key: canonicalKey,
    label: extraFieldColumnDisplayLabel(canonicalKey),
    source,
    evidenceFieldNames: names,
    widthClassName: "min-w-[200px]",
    getValue: (fixtureItem) => mergedDynamicFieldValue(fixtureItem, canonicalKey, names),
  });
}

function sourceLabel(source: CanonicalScheduleField["source"]): string {
  if (source === "agent" || source === "inferred") return "Agent";
  if (source === "user") return "User";
  return "Extracted";
}

function sourceClassName(source: CanonicalScheduleField["source"]): string {
  if (source === "agent" || source === "inferred") return "text-blue-600 dark:text-blue-400";
  if (source === "user") return "text-emerald-600 dark:text-emerald-400";
  return "text-muted-foreground";
}

function pixelWidthFromFixtureFieldClassName(className?: string): number | undefined {
  if (!className) return undefined;
  const explicit = className.match(/(?:^|\s)w-\[(\d+)px\]/);
  if (explicit?.[1]) return Number(explicit[1]);
  const minWidth = className.match(/(?:^|\s)min-w-\[(\d+)px\]/);
  return minWidth?.[1] ? Number(minWidth[1]) : undefined;
}

function baseFixtureField({
  id,
  key,
  label,
  value,
  evidenceFieldNames,
  widthClassName = "min-w-[180px]",
}: {
  id: string;
  key: string;
  label: string;
  value: (fixture: FixtureSeed) => string;
  evidenceFieldNames?: string[];
  widthClassName?: string;
}): FixtureTableField {
  return {
    id,
    key,
    label,
    source: "schedule",
    evidenceFieldNames,
    widthClassName,
    getValue: (fixture) => value(fixture),
  };
}

function technicalFixtureField({
  key,
  label,
  evidenceFieldNames,
  widthClassName = "min-w-[160px]",
}: {
  key: string;
  label: string;
  evidenceFieldNames?: string[];
  widthClassName?: string;
}): FixtureTableField {
  return {
    id: key,
    key,
    label,
    source: "parsed",
    evidenceFieldNames,
    widthClassName,
    getValue: (fixture) => {
      if (!fixtureAllowsTechnicalField(fixture, key)) return "";
      return (
        technicalAttributeValue(fixture, key) ||
        evidenceValue(fixture, evidenceFieldNames ?? [key])
      );
    },
  };
}

const BASE_FIXTURE_TABLE_FIELDS: FixtureTableField[] = [
  baseFixtureField({
    id: "tag",
    key: "tag",
    label: "Tag",
    widthClassName: "min-w-[230px]",
    evidenceFieldNames: ["tag"],
    value: (fixture) => fixture.tag ?? "",
  }),
  baseFixtureField({
    id: "manufacturer",
    key: "manufacturer",
    label: "Manufacturer",
    widthClassName: "min-w-[220px]",
    evidenceFieldNames: ["manufacturer", "manufacturerRaw"],
    value: (fixture) =>
      fixture.manufacturerNormalized ??
      fixture.manufacturerRaw ??
      modelPrefixHintForFixtureSeed(fixture)?.manufacturer ??
      "",
  }),
  baseFixtureField({
    id: "modelNumber",
    key: "model",
    label: "Model",
    widthClassName: "min-w-[260px]",
    evidenceFieldNames: ["model", "modelNumberRaw", "catalogNumber"],
    value: (fixture) => fixture.modelNumberRaw ?? fixture.modelNumberCleanGuess ?? "",
  }),
  baseFixtureField({
    id: "product",
    key: "product",
    label: "Product",
    widthClassName: "min-w-[220px]",
    evidenceFieldNames: ["product", "productName"],
    value: (fixture) => fixtureProductValue(fixture),
  }),
  baseFixtureField({
    id: "description",
    key: "description",
    label: "Description",
    widthClassName: "min-w-[360px]",
    evidenceFieldNames: ["description", "scheduleDescription"],
    value: (fixture) => fixtureDescriptionValue(fixture),
  }),
  baseFixtureField({
    id: "quantity",
    key: "quantity",
    label: "Qty",
    widthClassName: "min-w-[100px]",
    evidenceFieldNames: ["quantity"],
    value: (fixture) => (fixture.quantity == null ? "" : String(fixture.quantity)),
  }),
  baseFixtureField({
    id: "location",
    key: "location",
    label: "Location",
    widthClassName: "min-w-[220px]",
    evidenceFieldNames: ["location", "roomOrArea"],
    value: (fixture) => locationEvidenceValue(fixture),
  }),
];

const BASE_TECHNICAL_FIXTURE_TABLE_FIELDS: FixtureTableField[] = [
  {
    ...technicalFixtureField({
      key: "type",
      label: "Fixture type",
      evidenceFieldNames: ["type", "lampType"],
    }),
    getValue: (fixture) => fixtureTypeValue(fixture),
  },
  technicalFixtureField({ key: "mounting", label: "Mounting" }),
  technicalFixtureField({ key: "size", label: "Size" }),
  technicalFixtureField({ key: "length", label: "Length" }),
  technicalFixtureField({ key: "wattage", label: "Wattage" }),
  technicalFixtureField({ key: "load", label: "Load" }),
  technicalFixtureField({
    key: "wattsPerFoot",
    label: "W/FT",
    evidenceFieldNames: ["wattsPerFoot", "watts/ft", "watts per foot", "w/ft"],
  }),
  technicalFixtureField({
    key: "efficacy",
    label: "Efficacy",
    evidenceFieldNames: ["efficacy", "Efficacy", "Efficacy:"],
  }),
  technicalFixtureField({ key: "lumens", label: "Lumens" }),
  technicalFixtureField({ key: "voltage", label: "Voltage" }),
  technicalFixtureField({ key: "driver", label: "Driver" }),
  technicalFixtureField({ key: "dimming", label: "Dimming" }),
  technicalFixtureField({
    key: "colorTemp",
    label: "Color temp",
    evidenceFieldNames: ["colorTemp", "colorTemperature", "colourTemperature"],
  }),
  {
    ...technicalFixtureField({ key: "cri", label: "CRI", widthClassName: "min-w-[100px]" }),
    getValue: (fixture) => (fixtureAllowsTechnicalField(fixture, "cri") ? criValue(fixture) : ""),
  },
  technicalFixtureField({ key: "finish", label: "Finish" }),
  technicalFixtureField({
    key: "distribution",
    label: "Distribution",
    evidenceFieldNames: ["distribution", "lightDistribution"],
  }),
  technicalFixtureField({
    key: "beamAngle",
    label: "Beam angle",
    evidenceFieldNames: ["beam", "beamAngle"],
  }),
  technicalFixtureField({ key: "lens", label: "Lens" }),
  technicalFixtureField({ key: "emergency", label: "Emergency" }),
  technicalFixtureField({
    key: "environmentRating",
    label: "Environment",
    evidenceFieldNames: [
      "environmentRating",
      "environment",
      "IP",
      "IP rating",
      "IP rating:",
      "Ingress protection",
    ],
  }),
  technicalFixtureField({ key: "certifications", label: "Certifications" }),
  technicalFixtureField({
    key: "accessories",
    label: "Accessories",
    evidenceFieldNames: ["accessories", "acessories", "Acessories", "Acessories:"],
  }),
  technicalFixtureField({ key: "control", label: "Control", evidenceFieldNames: ["control", "Control", "Control:"] }),
  {
    ...technicalFixtureField({ key: "remarks", label: "Remarks" }),
    getValue: (fixture) => remarksValue(fixture),
  },
  {
    ...technicalFixtureField({
      key: "bidUnitPrice",
      label: "Unit price",
      evidenceFieldNames: [
        "bidUnitPrice",
        "unitPrice",
        "unit price",
        "net price",
        "price ea",
        "price each",
        "each",
        "ea",
        "rate",
      ],
      widthClassName: "min-w-[150px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsBidCommercialField(fixture, "bidUnitPrice")
        ? commercialMoneyAttributeValue(
            fixture,
            ["bidUnitPrice", "unitPrice"],
            [
              "bidUnitPrice",
              "unitPrice",
              "unit price",
              "net price",
              "price ea",
              "price each",
              "each",
              "ea",
              "rate",
            ]
          )
        : "",
  },
  {
    ...technicalFixtureField({
      key: "bidTax",
      label: "Tax",
      evidenceFieldNames: ["bidTax", "tax", "VAT", "vat", "sales tax"],
      widthClassName: "min-w-[120px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsBidCommercialField(fixture, "bidTax")
        ? commercialMoneyAttributeValue(fixture, ["bidTax", "tax", "vat"], ["bidTax", "tax", "VAT", "vat", "sales tax"])
        : "",
  },
  {
    ...technicalFixtureField({
      key: "bidExtendedPrice",
      label: "Ext total",
      evidenceFieldNames: [
        "bidExtendedPrice",
        "extendedPrice",
        "extended price",
        "extended total",
        "ext total",
        "ext. total",
        "line total",
        "line amount",
        "amount",
        "total",
        "net amount",
        "value",
      ],
      widthClassName: "min-w-[150px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsBidCommercialField(fixture, "bidExtendedPrice")
        ? commercialMoneyAttributeValue(
            fixture,
            ["bidExtendedPrice", "extendedPrice"],
            [
              "bidExtendedPrice",
              "extendedPrice",
              "extended price",
              "extended total",
              "ext total",
              "ext. total",
              "line total",
              "line amount",
              "amount",
              "total",
              "net amount",
              "value",
            ]
          )
        : "",
  },
  {
    ...technicalFixtureField({
      key: "bidTotal",
      label: "Total",
      evidenceFieldNames: ["bidTotal", "bid total", "line total", "total"],
      widthClassName: "min-w-[150px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsBidCommercialField(fixture, "bidTotal")
        ? commercialMoneyAttributeValue(fixture, ["bidTotal", "lineTotal"], ["bidTotal", "bid total", "line total", "total"])
        : "",
  },
  {
    ...technicalFixtureField({
      key: "bidLeadTime",
      label: "Lead time",
      evidenceFieldNames: ["bidLeadTime", "leadTime", "lead time", "delivery", "delivery time", "availability"],
      widthClassName: "min-w-[140px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsBidCommercialField(fixture, "bidLeadTime")
        ? commercialAttributeValue(
            fixture,
            ["bidLeadTime", "leadTime"],
            ["bidLeadTime", "leadTime", "lead time", "delivery", "delivery time", "availability"]
          )
        : "",
  },
  {
    ...technicalFixtureField({
      key: "bidAlternate",
      label: "Alternate",
      evidenceFieldNames: ["bidAlternate", "alternate", "alt", "substitution", "substitute"],
      widthClassName: "min-w-[180px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsBidCommercialField(fixture, "bidAlternate")
        ? commercialAttributeValue(
            fixture,
            ["bidAlternate", "alternate"],
            ["bidAlternate", "alternate", "alt", "substitution", "substitute"]
          )
        : "",
  },
  {
    ...technicalFixtureField({
      key: "bidNotes",
      label: "Bid notes",
      evidenceFieldNames: ["bidNotes", "note", "notes", "Note", "Note:"],
      widthClassName: "min-w-[260px]",
    }),
    getValue: (fixture) => bidNotesValue(fixture),
  },
  technicalFixtureField({
    key: "bidderCompany",
    label: "Bidder company",
    evidenceFieldNames: [
      "bidderCompany",
      "bidderName",
      "bidder",
      "bidder company",
      "vendor",
      "vendorName",
      "vendor name",
      "supplier",
      "supplier name",
      "quoted by",
      "prepared by",
      "submitted by",
    ],
    widthClassName: "min-w-[200px]",
  }),
  {
    ...technicalFixtureField({
      key: "bidderContact",
      label: "Bidder contact",
      evidenceFieldNames: [
        "bidderContact",
        "bid contact",
        "bidder contact",
        "vendor contact",
        "supplier contact",
      ],
      widthClassName: "min-w-[240px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsTechnicalField(fixture, "bidderContact") ? bidderContactValue(fixture) : "",
  },
  {
    ...technicalFixtureField({
      key: "bidTimestamp",
      label: "Bid timestamp",
      evidenceFieldNames: [
        "bidTimestamp",
        "bid date",
        "quote date",
        "quotation date",
        "proposal date",
        "submitted date",
      ],
      widthClassName: "min-w-[180px]",
    }),
    getValue: (fixture) =>
      fixtureAllowsTechnicalField(fixture, "bidTimestamp") ? bidTimestampValue(fixture) : "",
  },
];

const OPTIONAL_TECHNICAL_FIXTURE_TABLE_FIELDS: FixtureTableField[] = [
  technicalFixtureField({ key: "dimensions", label: "Dimensions" }),
  technicalFixtureField({
    key: "diameter",
    label: "Diameter",
    evidenceFieldNames: ["diameter", "Diameter", "Diameter:", "diam", "Diam", "dia", "Dia"],
  }),
  technicalFixtureField({
    key: "width",
    label: "Width",
    evidenceFieldNames: ["width", "Width", "Width:"],
    widthClassName: "min-w-[120px]",
  }),
  technicalFixtureField({
    key: "height",
    label: "Height",
    evidenceFieldNames: ["height", "Height", "Height:"],
    widthClassName: "min-w-[120px]",
  }),
  technicalFixtureField({
    key: "depth",
    label: "Depth",
    evidenceFieldNames: ["depth", "Depth", "Depth:"],
    widthClassName: "min-w-[120px]",
  }),
  technicalFixtureField({
    key: "cutOutRequired",
    label: "Cut out required",
    evidenceFieldNames: [
      "cutOutRequired",
      "cut out",
      "Cut out",
      "cut out required",
      "Cut out required",
      "Cut out required:",
      "cutout",
      "Cutout",
    ],
  }),
  technicalFixtureField({
    key: "recessDepth",
    label: "Recess depth",
    evidenceFieldNames: ["recessDepth", "recess depth", "Recess depth", "Recess depth:"],
  }),
  technicalFixtureField({
    key: "spikeLength",
    label: "Spike length",
    evidenceFieldNames: ["spikeLength", "spike length", "Spike length", "Spike length:"],
  }),
  technicalFixtureField({
    key: "weight",
    label: "Weight",
    evidenceFieldNames: ["weight", "Weight", "Weight:", "wt", "WT"],
  }),
];

const ALL_TECHNICAL_FIXTURE_TABLE_FIELDS: FixtureTableField[] = [
  ...BASE_TECHNICAL_FIXTURE_TABLE_FIELDS,
  ...OPTIONAL_TECHNICAL_FIXTURE_TABLE_FIELDS,
];

const BASE_FIXTURE_SCHEMA_TECHNICAL_KEYS = new Set<string>([
  "type",
  "mounting",
  "size",
  "wattage",
  "load",
  "efficacy",
  "lumens",
  "voltage",
  "dimming",
  "colorTemp",
  "cri",
  "finish",
  "environmentRating",
  "certifications",
  "remarks",
  "bidNotes",
  "bidUnitPrice",
  "bidTax",
  "bidExtendedPrice",
  "bidTotal",
  "bidLeadTime",
  "bidAlternate",
  "bidderCompany",
  "bidderContact",
  "bidTimestamp",
]);

const FIXTURE_TYPE_SCHEMA_KEYS: Record<FixtureSchemaCategory, readonly string[]> = {
  linear: [
    "length",
    "wattsPerFoot",
    "dimensions",
    "width",
    "height",
    "depth",
    "driver",
    "lens",
    "control",
    "accessories",
  ],
  downlight: [
    "diameter",
    "cutOutRequired",
    "recessDepth",
    "beamAngle",
    "distribution",
    "lens",
    "driver",
    "emergency",
    "accessories",
  ],
  panel: [
    "dimensions",
    "width",
    "height",
    "depth",
    "driver",
    "emergency",
    "lens",
    "distribution",
    "accessories",
  ],
  exterior: [
    "beamAngle",
    "distribution",
    "lens",
    "driver",
    "control",
    "emergency",
    "spikeLength",
    "accessories",
    "weight",
    "dimensions",
    "width",
    "height",
    "depth",
  ],
  control: [
    "driver",
    "control",
    "load",
    "accessories",
    "emergency",
    "certifications",
    "dimensions",
    "width",
    "height",
    "depth",
    "weight",
  ],
  general: [],
};

const FIXTURE_SCHEMA_CATEGORY_LABELS: Record<FixtureSchemaCategory, string> = {
  linear: "Linear",
  downlight: "Downlight",
  panel: "Panel",
  exterior: "Exterior",
  control: "Control",
  general: "General",
};

const fixtureAllowedTechnicalKeysCache = new WeakMap<FixtureSeed, ReadonlySet<string>>();

function fixtureSchemaText(fixture: FixtureSeed): string {
  const attributes = Object.entries(fixture.technicalAttributes ?? {}).map(
    ([key, value]) => `${key} ${stringValue(value)}`
  );
  const evidence = fixture.sourceEvidence.map((item) => `${item.fieldName} ${item.value ?? ""}`);

  return [
    fixture.tag,
    fixture.manufacturerRaw,
    fixture.manufacturerNormalized,
    fixture.modelNumberRaw,
    fixture.modelNumberCleanGuess,
    fixture.description,
    ...attributes,
    ...evidence,
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .toLowerCase();
}

function fixtureSchemaCategories(fixture: FixtureSeed): Set<FixtureSchemaCategory> {
  const categories = new Set<FixtureSchemaCategory>();
  const text = fixtureSchemaText(fixture);
  const hasDownlightSignal =
    Boolean(
      technicalAttributeValue(fixture, "diameter") ||
        technicalAttributeValue(fixture, "cutOutRequired") ||
        technicalAttributeValue(fixture, "recessDepth")
    ) ||
    /\b(downlight|down light|recessed|recess|aperture|round|ceiling)\b/i.test(text) ||
    /\b(sol-rd|fin-rd|car2-rd|ld56|ld1083)\b/i.test(text);
  const hasLinearTextSignal =
    /\b(linear|strip|slot|tape|cove|continuous|run)\b/i.test(text) ||
    /\b(xooline|venus|lumenfacade|finline|car2-r-grid)\b/i.test(text);
  const hasLinearMetric =
    Boolean(
      technicalAttributeValue(fixture, "length") ||
        technicalAttributeValue(fixture, "wattsPerFoot")
    );

  if (hasLinearTextSignal || (hasLinearMetric && !hasDownlightSignal)) {
    categories.add("linear");
  }

  if (hasDownlightSignal) {
    categories.add("downlight");
  }

  if (/\b(troffer|panel|2x2|2x4|grid|lay-in|lay in|flat panel)\b/i.test(text)) {
    categories.add("panel");
  }

  if (
    technicalAttributeValue(fixture, "spikeLength") ||
    technicalAttributeValue(fixture, "environmentRating") ||
    /\b(flood|spot|bollard|ingrade|in-grade|uplight|wallwash|wall wash|wall grazer|facade|spike|landscape|pathway|outdoor|wet location)\b/i.test(
      text
    ) ||
    /\bip6[5-7]\b/i.test(text) ||
    /\b(we-ef|light graphix|linea light|stoane)\b/i.test(text)
  ) {
    categories.add("exterior");
  }

  if (
    technicalAttributeValue(fixture, "control") ||
    technicalAttributeValue(fixture, "driver") ||
    /\b(driver|control|controller|sensor|switch|power supply|emergency|battery|remote|dali|dmx|0\s*[-/]\s*10v)\b/i.test(
      text
    )
  ) {
    categories.add("control");
  }

  if (categories.size === 0) categories.add("general");
  return categories;
}

function isDuplicateFixtureIdentityValue(fixture: FixtureSeed, value: string): boolean {
  const comparable = comparableScheduleText(value);
  if (!comparable) return true;

  const identityValues = [
    fixture.tag,
    fixture.modelNumberRaw,
    fixture.modelNumberCleanGuess,
    fixtureProductValue(fixture),
    fixtureDescriptionValue(fixture),
  ];

  return identityValues.some(
    (identityValue) => identityValue && comparableScheduleText(identityValue) === comparable
  );
}

function fixtureTypeValue(fixture: FixtureSeed): string {
  const explicitCandidates = [
    technicalAttributeValue(fixture, "type"),
    technicalAttributeValue(fixture, "lampType"),
    evidenceValue(fixture, ["lampType"]),
  ];
  const explicit = explicitCandidates.find(
    (candidate) => candidate && !isDuplicateFixtureIdentityValue(fixture, candidate)
  );
  if (explicit) return explicit;

  const categories = [...fixtureSchemaCategories(fixture)].filter(
    (category) => category !== "general"
  );
  const displayCategories =
    categories.length > 1 ? categories.filter((category) => category !== "control") : categories;

  return displayCategories
    .map((category) => FIXTURE_SCHEMA_CATEGORY_LABELS[category])
    .join(", ");
}

function fixtureAllowedTechnicalKeys(fixture: FixtureSeed): ReadonlySet<string> {
  const cached = fixtureAllowedTechnicalKeysCache.get(fixture);
  if (cached) return cached;

  const keys = new Set(BASE_FIXTURE_SCHEMA_TECHNICAL_KEYS);
  for (const category of fixtureSchemaCategories(fixture)) {
    for (const key of FIXTURE_TYPE_SCHEMA_KEYS[category]) keys.add(key);
  }

  fixtureAllowedTechnicalKeysCache.set(fixture, keys);
  return keys;
}

function fixtureAllowsTechnicalField(fixture: FixtureSeed, key: string): boolean {
  return fixtureAllowedTechnicalKeys(fixture).has(key);
}

function isBidFixtureTableRow(fixture: FixtureSeed): boolean {
  return (
    stringValue(fixture.technicalAttributes?.[BID_FIXTURE_TABLE_ROW_KIND_KEY]) ===
    BID_FIXTURE_TABLE_ROW_KIND_BID
  );
}

function hasBidFixtureTableRows(fixtures: FixtureSeed[]): boolean {
  return fixtures.some(isBidFixtureTableRow);
}

function fixtureAllowsBidCommercialField(fixture: FixtureSeed, key: string): boolean {
  return isBidFixtureTableRow(fixture) && fixtureAllowsTechnicalField(fixture, key);
}

function technicalFieldKeyFromDynamicKey(canonicalKey: string): string | null {
  const normalized = normalizeFieldKey(canonicalKey);

  for (const field of ALL_TECHNICAL_FIXTURE_TABLE_FIELDS) {
    const aliases = [field.id, field.key, field.label, ...(field.evidenceFieldNames ?? [])];
    if (aliases.some((alias) => normalizeFieldKey(alias) === normalized)) {
      return field.key;
    }
  }

  return null;
}

function fixtureAllowsDynamicField(fixture: FixtureSeed, canonicalKey: string): boolean {
  const technicalKey = technicalFieldKeyFromDynamicKey(canonicalKey);
  return !technicalKey || fixtureAllowsTechnicalField(fixture, technicalKey);
}

const AGENT_FIXTURE_TABLE_FIELDS: FixtureTableField[] = [
  {
    id: "agentProductFamily",
    key: "agentProductFamily",
    saveKey: "agentProductFamilyOverride",
    saveSource: "user",
    label: "Product family",
    source: "agent",
    widthClassName: "min-w-[220px]",
    getValue: (fixture, context) =>
      technicalAttributeValue(fixture, "agentProductFamilyOverride") ||
      context.modelConfigureByFixtureId.get(fixture.fixtureId)?.productFamily?.trim() ||
      context.specFindByFixtureId.get(fixture.fixtureId)?.orderingGuidePreview?.productFamily?.trim() ||
      modelPrefixHintForFixtureSeed(fixture)?.productFamily ||
      "",
  },
  {
    id: "agentResolvedModel",
    key: "agentResolvedModel",
    saveKey: "agentResolvedModelOverride",
    saveSource: "user",
    label: "Resolved model",
    source: "agent",
    widthClassName: "min-w-[300px]",
    getValue: (fixture, context) => agentResolvedModelValue(fixture, context),
  },
];

const USER_FIXTURE_TABLE_FIELDS: FixtureTableField[] = [
  {
    id: "userNotes",
    key: "userNotes",
    label: "User notes",
    source: "user",
    widthClassName: "min-w-[280px]",
    getValue: (fixture) => technicalAttributeValue(fixture, "userNotes"),
  },
];

const EMPTY_FIXTURE_TABLE_CONTEXT: FixtureTableContext = {
  specFindByFixtureId: new Map(),
  modelConfigureByFixtureId: new Map(),
};

function fixtureFieldHasSchemaValue(field: FixtureTableField, fixtures: FixtureSeed[]): boolean {
  if (BID_COMMERCIAL_TABLE_FIELD_KEYS.has(field.key) && hasBidFixtureTableRows(fixtures)) {
    return true;
  }

  return fixtures.some(
    (fixture) =>
      fixtureAllowsTechnicalField(fixture, field.key) &&
      field.getValue(fixture, EMPTY_FIXTURE_TABLE_CONTEXT).trim().length > 0
  );
}

function technicalFixtureTableFields(fixtures: FixtureSeed[]): FixtureTableField[] {
  const optionalPhysicalFields = OPTIONAL_TECHNICAL_FIXTURE_TABLE_FIELDS.filter((field) =>
    fixtureFieldHasSchemaValue(field, fixtures)
  );
  const fields: FixtureTableField[] = [];

  for (const field of BASE_TECHNICAL_FIXTURE_TABLE_FIELDS) {
    if (fixtureFieldHasSchemaValue(field, fixtures)) fields.push(field);
    if (field.key === "length") fields.push(...optionalPhysicalFields);
  }

  return fields;
}

function dynamicFixtureTableFields(
  fixtures: FixtureSeed[],
  technicalFields: FixtureTableField[]
): FixtureTableField[] {
  const existing = new Set<string>();
  for (const field of [
    ...BASE_FIXTURE_TABLE_FIELDS,
    ...technicalFields,
    ...AGENT_FIXTURE_TABLE_FIELDS,
    ...USER_FIXTURE_TABLE_FIELDS,
  ]) {
    for (const key of [field.id, field.key, field.label, ...(field.evidenceFieldNames ?? [])]) {
      addExistingFieldKeyAliases(existing, key);
    }
  }
  const dynamic = new Map<string, FixtureTableField>();

  for (const fixture of fixtures) {
    for (const key of Object.keys(fixture.technicalAttributes ?? {})) {
      const value = technicalAttributeValue(fixture, key);
      if (!value) continue;
      if (key.startsWith(VALIDATION_REVIEW_NOTE_PREFIX)) continue;
      if (RESERVED_TECHNICAL_ATTRIBUTE_KEYS.has(key)) continue;
      if (isDuplicateDynamicFieldHeader(key, existing)) continue;
      const canonicalKey = canonicalExtraFieldKey(key);
      if (!fixtureAllowsDynamicField(fixture, canonicalKey)) continue;

      mergeDynamicFixtureField(dynamic, {
        canonicalKey,
        fieldNames: [key],
        source: "parsed",
      });
    }

    for (const item of fixture.sourceEvidence) {
      const value = item.value?.trim();
      if (!value) continue;
      if (!isUsefulDynamicEvidenceFieldName(item.fieldName)) continue;
      if (isDuplicateDynamicFieldHeader(item.fieldName, existing)) continue;

      const cleanedFieldName = cleanDynamicEvidenceFieldName(item.fieldName);
      const canonicalKey = canonicalExtraFieldKey(cleanedFieldName);
      if (!fixtureAllowsDynamicField(fixture, canonicalKey)) continue;

      mergeDynamicFixtureField(dynamic, {
        canonicalKey,
        fieldNames: [item.fieldName, cleanedFieldName],
        source: item.inferred ? "inferred" : "parsed",
      });
    }
  }

  return [...dynamic.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function fixtureTableFields(fixtures: FixtureSeed[]): FixtureTableField[] {
  const technicalFields = technicalFixtureTableFields(fixtures);
  return [
    ...BASE_FIXTURE_TABLE_FIELDS,
    ...technicalFields,
    ...dynamicFixtureTableFields(fixtures, technicalFields),
    ...AGENT_FIXTURE_TABLE_FIELDS,
    ...USER_FIXTURE_TABLE_FIELDS,
  ];
}

function fixtureTableFieldSignature(fields: FixtureTableField[]): string {
  return JSON.stringify(
    fields.map((field) => ({
      id: field.id,
      key: field.key,
      label: field.label,
      source: field.source,
      saveKey: field.saveKey,
      saveSource: field.saveSource,
      evidenceFieldNames: field.evidenceFieldNames,
      widthClassName: field.widthClassName,
    }))
  );
}

type FixtureSeedColumnOption = {
  id: string;
  label: string;
};

const COLUMN_OPTION_LABEL_COLLATOR = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

function fixtureSeedColumnMenuOptions(fixtures: FixtureSeed[]): FixtureSeedColumnOption[] {
  return fixtureTableFields(fixtures)
    .map((field) => ({
      id: field.id,
      label: field.label,
    }))
    .sort((left, right) => {
      const labelOrder = COLUMN_OPTION_LABEL_COLLATOR.compare(left.label, right.label);
      if (labelOrder !== 0) return labelOrder;
      return COLUMN_OPTION_LABEL_COLLATOR.compare(left.id, right.id);
    });
}

function ColumnMenuItemLabel({ option }: { option: FixtureSeedColumnOption }) {
  return <span className="min-w-0 flex-1 truncate">{option.label}</span>;
}

function fixtureSeedRowFilterIsReady(filter: FixtureSeedRowFilter): boolean {
  return (
    typeof filter.fieldId === "string" &&
    filter.fieldId.length > 0 &&
    Array.isArray(filter.values) &&
    filter.values.length > 0
  );
}

function fixtureSeedRowFilterHasAvailableField(
  filter: FixtureSeedRowFilter,
  fieldsById: Map<string, unknown>
): boolean {
  return fieldsById.has(filter.fieldId);
}

function normalizeFixtureFilterText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function fixtureMatchesRowFilter(
  fixture: FixtureSeed,
  filter: FixtureSeedRowFilter,
  fieldsById: Map<string, FixtureTableField>,
  context: FixtureTableContext
): boolean {
  const field = fieldsById.get(filter.fieldId);
  if (!field) return false;

  const value = normalizeFixtureFilterText(field.getValue(fixture, context));
  const selectedValues = new Set((filter.values ?? []).map(normalizeFixtureFilterText));
  return selectedValues.has(value);
}

function fixtureMatchesRowFilters(
  fixture: FixtureSeed,
  filters: readonly FixtureSeedRowFilter[],
  fieldsById: Map<string, FixtureTableField>,
  context: FixtureTableContext
): boolean {
  if (filters.length === 0) return true;
  return filters.every((filter) =>
    fixtureMatchesRowFilter(fixture, filter, fieldsById, context)
  );
}

function fixtureSeedColumnOptions(fixtures: FixtureSeed[]) {
  return fixtureTableFields(fixtures);
}

function fixtureSeedColumnOptionIds(fixtures: FixtureSeed[]) {
  return fixtureSeedColumnOptions(fixtures).map((field) => field.id);
}

function fixtureTableContextFromVisibilityOptions(
  options?: FixtureSeedColumnVisibilityOptions
): FixtureTableContext {
  if (!options) return EMPTY_FIXTURE_TABLE_CONTEXT;

  return {
    specFindByFixtureId: new Map(
      (options.specFindResults ?? []).map((result) => [result.fixtureId, result])
    ),
    modelConfigureByFixtureId: new Map(
      (options.modelConfigureResults ?? []).map((result) => [result.fixtureId, result])
    ),
  };
}

function fixtureSeedEssentialColumnIds(
  fixtures: FixtureSeed[],
  options?: FixtureSeedColumnVisibilityOptions
) {
  const fields = fixtureSeedColumnOptions(fixtures);
  const available = new Set(fields.map((field) => field.id));
  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const tableContext = fixtureTableContextFromVisibilityOptions(options);
  const hasColumnValue = (id: string) => {
    const field = fieldById.get(id);
    if (!field) return false;
    return fixtures.some((fixture) =>
      field.getValue(fixture, tableContext).trim().length > 0
    );
  };
  const essentialIds = [
    "tag",
    "manufacturer",
    "modelNumber",
    "product",
    "description",
    "quantity",
    "agentProductFamily",
  ];
  if (hasColumnValue("location")) essentialIds.splice(6, 0, "location");
  if (hasBidFixtureTableRows(fixtures)) {
    essentialIds.push(
      "bidUnitPrice",
      "bidTax",
      "bidExtendedPrice",
      "bidTotal",
      "bidLeadTime",
      "bidAlternate"
    );
  } else {
    for (const id of ["bidUnitPrice", "bidTax", "bidExtendedPrice", "bidTotal", "bidLeadTime"]) {
      if (hasColumnValue(id)) essentialIds.push(id);
    }
  }
  if (hasColumnValue("bidderCompany")) essentialIds.push("bidderCompany");
  if (hasColumnValue("bidderContact")) essentialIds.push("bidderContact");
  if (hasColumnValue("bidTimestamp")) essentialIds.push("bidTimestamp");
  if (hasColumnValue("agentResolvedModel")) essentialIds.push("agentResolvedModel");
  return essentialIds.filter((id) => available.has(id));
}

export function buildFixtureSeedEssentialColumnVisibility(
  fixtures: FixtureSeed[],
  options?: FixtureSeedColumnVisibilityOptions
): VisibilityState {
  const allIds = fixtureSeedColumnOptionIds(fixtures);
  const essential = new Set(fixtureSeedEssentialColumnIds(fixtures, options));
  return Object.fromEntries(allIds.map((id) => [id, essential.has(id)]));
}

function fixtureSeedTagFilterOptions(fixtures: FixtureSeed[]): string[] {
  const tags = new Set<string>();
  for (const fixture of fixtures) {
    const tag = fixture.tag?.trim();
    if (tag) tags.add(tag);
  }
  return [...tags].sort(COLUMN_OPTION_LABEL_COLLATOR.compare);
}

function selectedTagFilterValues(rowFilters: FixtureSeedRowFilter[]): string[] {
  const tagFilter = rowFilters.find((filter) => filter.id === FIXTURE_ROW_TAG_FILTER_ID);
  return tagFilter?.values ?? [];
}

function nextTagFilterState(selectedTags: string[]): FixtureSeedRowFilter[] {
  if (selectedTags.length === 0) return [];
  return [
    {
      id: FIXTURE_ROW_TAG_FILTER_ID,
      fieldId: "tag",
      operator: "oneOf",
      values: selectedTags,
    },
  ];
}

export function FixtureSeedsColumnVisibilityMenu({
  columnVisibility,
  onColumnVisibilityChange,
  fixtures,
  sortMode,
  onSortModeChange,
  rowFilters = EMPTY_FIXTURE_SEED_ROW_FILTERS,
  onRowFiltersChange,
}: {
  columnVisibility: VisibilityState;
  onColumnVisibilityChange: OnChangeFn<VisibilityState>;
  fixtures?: FixtureSeed[];
  sortMode?: FixtureSeedSortMode;
  onSortModeChange?: (mode: FixtureSeedSortMode) => void;
  rowFilters?: FixtureSeedRowFilter[];
  onRowFiltersChange?: React.Dispatch<React.SetStateAction<FixtureSeedRowFilter[]>>;
}) {
  const menuFixtures = fixtures ?? EMPTY_FIXTURE_SEED_MENU_FIXTURES;
  const options = fixtureSeedColumnMenuOptions(menuFixtures);
  const tagOptions = React.useMemo(
    () => fixtureSeedTagFilterOptions(menuFixtures),
    [menuFixtures]
  );
  const visibleCount = options.filter((option) => columnVisibility[option.id] !== false).length;
  const showSortControls = sortMode != null && onSortModeChange != null;
  const selectedTags = React.useMemo(
    () =>
      selectedTagFilterValues(rowFilters).filter((tag) => tagOptions.includes(tag)),
    [rowFilters, tagOptions]
  );
  const selectedTagSet = React.useMemo(() => new Set(selectedTags), [selectedTags]);
  const selectedTagCount = selectedTags.length;

  const setSelectedTags = React.useCallback(
    (nextSelectedTags: string[]) => {
      onRowFiltersChange?.(() => nextTagFilterState(nextSelectedTags));
    },
    [onRowFiltersChange]
  );

  const toggleSelectedTag = React.useCallback(
    (tag: string, checked: boolean) => {
      const nextSelectedTagSet = new Set(selectedTags);
      if (checked) nextSelectedTagSet.add(tag);
      else nextSelectedTagSet.delete(tag);
      setSelectedTags([...nextSelectedTagSet].sort(COLUMN_OPTION_LABEL_COLLATOR.compare));
    },
    [selectedTags, setSelectedTags]
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 px-2"
            aria-label="Filter and sort columns"
            title="Filter & Sort"
          />
        }
        >
        <SlidersHorizontalIcon className="size-3.5" />
        <span className="text-xs font-medium">Filter &amp; Sort</span>
        {selectedTagCount > 0 ? (
          <Badge variant="secondary" className="ml-0.5 px-1 py-0 text-[10px]">
            {selectedTagCount}
          </Badge>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 max-w-[calc(100vw-24px)] p-1"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between gap-2 px-1.5">
            <span>Tags</span>
            <span className="font-normal text-muted-foreground">
              {selectedTagCount > 0 ? `${selectedTagCount} selected` : "All"}
            </span>
          </DropdownMenuLabel>
          <div
            className="space-y-1.5 px-1.5 pb-1.5"
            onClick={(event) => event.stopPropagation()}
          >
            <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-1 py-0.5 text-xs">
              <Checkbox
                checked={selectedTagCount === 0}
                disabled={!onRowFiltersChange}
                aria-label="Show all tags"
                onCheckedChange={() => setSelectedTags([])}
              />
              <span className="min-w-0 flex-1 truncate font-medium">All tags</span>
            </label>
            {tagOptions.length > 0 ? (
              <div className="grid max-h-48 grid-cols-3 gap-x-2 gap-y-1 overflow-y-auto pr-1">
                {tagOptions.map((tag) => (
                  <label
                    key={tag}
                    className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-xs"
                  >
                    <Checkbox
                      checked={selectedTagSet.has(tag)}
                      disabled={!onRowFiltersChange}
                      aria-label={`Show tag ${tag}`}
                      onCheckedChange={(checked) => toggleSelectedTag(tag, checked === true)}
                    />
                    <span className="min-w-0 truncate">{tag}</span>
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between gap-2 px-1.5">
            <span>Columns</span>
            <span className="font-normal text-muted-foreground">
              {visibleCount} shown
            </span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup className="max-h-[54vh] overflow-y-auto">
          {options.map((option) => (
            <DropdownMenuCheckboxItem
              key={option.id}
              className="min-w-0 text-sm"
              checked={columnVisibility[option.id] !== false}
              onCheckedChange={(checked) => {
                onColumnVisibilityChange((previous) => ({
                  ...previous,
                  [option.id]: checked === true,
                }));
              }}
            >
              <ColumnMenuItemLabel option={option} />
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>

        {showSortControls ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="text-sm">
                <span className="min-w-0 flex-1 truncate">Sort rows</span>
                <span className="ml-auto mr-1 max-w-24 truncate text-xs text-muted-foreground">
                  {
                    FIXTURE_SEED_SORT_OPTIONS.find((option) => option.value === sortMode)
                      ?.label
                  }
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                <DropdownMenuRadioGroup
                  value={sortMode}
                  onValueChange={(value) => {
                    onSortModeChange(value as FixtureSeedSortMode);
                  }}
                >
                  {FIXTURE_SEED_SORT_OPTIONS.map((option) => (
                    <DropdownMenuRadioItem key={option.value} value={option.value}>
                      {option.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelVerificationIcon({ state }: { state: ModelVerificationState }) {
  const iconClassName =
    state.status === "verified"
      ? "text-emerald-600 dark:text-emerald-400"
      : state.status === "failed"
        ? "text-destructive"
        : "text-amber-600 dark:text-amber-400";

  return (
    <span
      className="flex size-4 shrink-0 items-center justify-center"
      aria-label={state.label}
      title={state.label}
    >
      {state.status === "running" ? (
        <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
      ) : state.status === "verified" ? (
        <CircleCheckIcon className={cn("size-4", iconClassName)} />
      ) : state.status === "failed" ? (
        <TriangleAlertIcon className={cn("size-4", iconClassName)} />
      ) : (
        <CircleQuestionMarkIcon className={cn("size-4", iconClassName)} />
      )}
    </span>
  );
}

function FixtureStatusDialogAction({
  fixture,
  specFind,
  modelConfigure,
  running,
  queued,
  onModelConfigureUpdated,
}: {
  fixture: FixtureSeed;
  specFind: SpecFindResult | undefined;
  modelConfigure: ResolvedFixture | undefined;
  running: boolean;
  queued: boolean;
  onModelConfigureUpdated?: (result: ResolvedFixture) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [activeModel, setActiveModel] = React.useState<ResolvedFixture | undefined>(
    modelConfigure
  );
  const [selections, setSelections] = React.useState<Record<string, string>>(() =>
    modelConfigure ? initialOrderCodeSelections(modelConfigure) : {}
  );
  const [savingSegment, setSavingSegment] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const fixtureLabel = fixture.tag?.trim() || fixture.fixtureId;
  const state = modelVerificationState({
    fixture,
    specFindResult: specFind,
    modelConfigureResult: activeModel ?? modelConfigure,
    running,
    queued,
  });

  async function handleSelectionChange(segment: string, value: string | null) {
    if (!activeModel) return;

    const nextSelections = {
      ...selections,
      ...(value ? { [segment]: value } : {}),
    };
    if (!value) delete nextSelections[segment];
    setSelections(nextSelections);
    setSavingSegment(segment);
    setMessage(null);

    try {
      const response = await fetch(
        `/api/fixture-intake/fixtures/${encodeURIComponent(fixture.fixtureId)}/configurator`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            selections: nextSelections,
            clearSegments: value ? [] : [segment],
          }),
        }
      );
      const body = (await response.json().catch(() => null)) as
        | ResolvedFixture
        | { error?: unknown }
        | null;
      if (!response.ok) {
        const error =
          body && typeof body === "object" && "error" in body
            ? body.error
            : "Could not save configurator value.";
        throw new Error(typeof error === "string" ? error : "Could not save configurator value.");
      }
      const updated = body as ResolvedFixture;
      setActiveModel(updated);
      setSelections(initialOrderCodeSelections(updated));
      onModelConfigureUpdated?.(updated);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save configurator value.");
    } finally {
      setSavingSegment(null);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="size-5 rounded-md"
        aria-label={`Open validation evidence for ${fixtureLabel}`}
        title={`${state.label}. Open validation evidence.`}
        onClick={(event) => {
          event.stopPropagation();
          setActiveModel(modelConfigure);
          setSelections(modelConfigure ? initialOrderCodeSelections(modelConfigure) : {});
          setMessage(null);
          setOpen(true);
        }}
      >
        <ModelVerificationIcon state={state} />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="h-[min(88vh,920px)] w-[min(96vw,1120px)] max-w-none grid-rows-[auto_minmax(0,1fr)] gap-3 p-3 sm:max-w-none">
          <DialogHeader className="pr-8">
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{fixtureLabel}</span>
              <span className="text-sm font-normal text-muted-foreground">{state.label}</span>
            </DialogTitle>
          </DialogHeader>

          <Tabs defaultValue="configurator" className="min-h-0 overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <TabsList aria-label="Fixture validation views" className="w-full">
                <TabsTrigger value="configurator" className="flex-1">
                  Configurator
                </TabsTrigger>
                <TabsTrigger value="data-flow" className="flex-1">
                  Data flow
                </TabsTrigger>
              </TabsList>
              {savingSegment ? (
                <Badge variant="secondary" className="gap-1 text-[11px] font-normal">
                  <Loader2Icon className="size-3 animate-spin" />
                  Saving {savingSegment}
                </Badge>
              ) : null}
            </div>

            <TabsContent
              value="configurator"
              className="min-h-0 overflow-y-auto rounded-md border bg-background p-3"
            >
              <div className="mb-3 space-y-0.5">
                <h3 className="text-sm font-semibold text-foreground">
                  Model configurator
                </h3>
                <p className="text-xs text-muted-foreground">
                  Spec-sheet options mirrored into an editable full model number.
                </p>
              </div>

              {message ? (
                <div className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
                  {message}
                </div>
              ) : null}

              {activeModel ? (
                <OemOrderCodeBuilder
                  result={activeModel}
                  sourceText={specFind?.fetchedSource?.pdfText ?? specFind?.fetchedSource?.text}
                  pdfExtractedValues={pdfExtractedValuesForOrderCode(fixture)}
                  selections={selections}
                  onSelectionChange={handleSelectionChange}
                  fixtureTag={fixture.tag}
                />
              ) : (
                <div className="rounded-md border p-3 text-xs text-muted-foreground">
                  Run Resolve spec + model to mirror the OEM spec sheet configurator for this
                  fixture.
                </div>
              )}
            </TabsContent>

            <TabsContent
              value="data-flow"
              className="min-h-0 overflow-y-auto rounded-md border bg-background p-3"
            >
              <FixtureEnrichmentDataFlowReview
                fixture={fixture}
                specFind={specFind}
                modelConfigure={activeModel ?? modelConfigure}
              />
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FixtureEnrichmentDataFlowReview({
  fixture,
  specFind,
  modelConfigure,
}: {
  fixture: FixtureSeed;
  specFind: SpecFindResult | undefined;
  modelConfigure: ResolvedFixture | undefined;
}) {
  const trace = React.useMemo(
    () => buildFixtureEnrichmentDataFlowTrace(fixture, specFind, modelConfigure),
    [fixture, modelConfigure, specFind]
  );
  const explanations = React.useMemo(
    () => buildFixtureTraceStepExplanations(fixture, trace, specFind, modelConfigure),
    [fixture, modelConfigure, specFind, trace]
  );

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-foreground">Enrichment data flow</h3>
          <p className="text-xs text-muted-foreground">
            Dev review of extracted data, AI/search inputs, resolver outputs, and saved schema.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" className="text-[11px] font-normal">
            Spec: {specFind?.status ?? "not saved"}
          </Badge>
          <Badge variant="outline" className="text-[11px] font-normal">
            Model: {modelConfigure?.status ?? "not saved"}
          </Badge>
        </div>
      </div>

      <div className="grid gap-2">
        <FixtureTraceDetails
          title="1. Extracted fixture data"
          summary={`${fixture.sourceEvidence.length} evidence item${
            fixture.sourceEvidence.length === 1 ? "" : "s"
          } from uploaded files`}
          explanation={explanations.extracted}
          value={trace.extracted}
          defaultOpen
        />
        <FixtureTraceDetails
          title="2. AI/search input and prompts"
          summary={`${trace.aiAndSearchInputs.persistedSearchAttempts.length} persisted search attempt${
            trace.aiAndSearchInputs.persistedSearchAttempts.length === 1 ? "" : "s"
          }`}
          explanation={explanations.aiAndSearchInputs}
          value={trace.aiAndSearchInputs}
        />
        <FixtureTraceDetails
          title="3. Resolver results"
          summary={`Spec ${specFind?.status ?? "not saved"}; model ${
            modelConfigure?.status ?? "not saved"
          }`}
          explanation={explanations.resolverResults}
          value={trace.resolverResults}
        />
        <FixtureTraceDetails
          title="4. Handling and final saved schema"
          summary={trace.handling.pipeline.map((step) => step.step).join(" -> ")}
          explanation={explanations.handling}
          value={trace.handling}
        />
      </div>
    </section>
  );
}

type FixtureTraceStepExplanation = {
  overview: string;
  mechanics: Array<{
    label: string;
    value: string;
  }>;
};

function FixtureTraceDetails({
  title,
  summary,
  explanation,
  value,
  defaultOpen = false,
}: {
  title: string;
  summary: string;
  explanation: FixtureTraceStepExplanation;
  value: unknown;
  defaultOpen?: boolean;
}) {
  return (
    <details className="rounded-md border bg-muted/20 text-xs" open={defaultOpen}>
      <summary className="cursor-pointer px-2 py-1.5 font-medium text-foreground">
        <span>{title}</span>
        <span className="ml-2 font-normal text-muted-foreground">{summary}</span>
      </summary>
      <div className="border-t bg-background/70 px-2 py-2 text-[11px] leading-relaxed text-muted-foreground">
        <p>{explanation.overview}</p>
        <dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-[9rem_minmax(0,1fr)]">
          {explanation.mechanics.map((item) => (
            <React.Fragment key={item.label}>
              <dt className="font-medium text-foreground">{item.label}</dt>
              <dd>{item.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
      <pre className="max-h-80 overflow-auto border-t bg-background/80 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
        {stringifyFixtureTrace(value)}
      </pre>
    </details>
  );
}

function buildFixtureTraceStepExplanations(
  fixture: FixtureSeed,
  trace: ReturnType<typeof buildFixtureEnrichmentDataFlowTrace>,
  specFind: SpecFindResult | undefined,
  modelConfigure: ResolvedFixture | undefined
): {
  extracted: FixtureTraceStepExplanation;
  aiAndSearchInputs: FixtureTraceStepExplanation;
  resolverResults: FixtureTraceStepExplanation;
  handling: FixtureTraceStepExplanation;
} {
  const fixtureLabel = fixture.tag?.trim() || fixture.fixtureId;
  const evidenceCount = fixture.sourceEvidence.length;
  const searchAttempts = trace.aiAndSearchInputs.persistedSearchAttempts.length;
  const hasPromptTrace = trace.aiAndSearchInputs.promptRetention.exactPromptBodiesPersisted;
  const pipelineStatus = trace.handling.pipeline
    .map((step) => `${step.step}: ${step.status}`)
    .join("; ");

  return {
    extracted: {
      overview:
        "This is the normalized fixture row created by intake before OEM enrichment. The raw JSON below is the persisted FixtureSeed plus field-level evidence.",
      mechanics: [
        {
          label: "Input files",
          value:
            "Every accepted uploaded file is normalized, then text, tables, spreadsheet cells, email bodies, attachments, and OCR or vision text are converted into candidate schedule fields.",
        },
        {
          label: "Row identity",
          value: `The extractor groups evidence into one fixture row using the tag and nearby schedule context. For this row the working identity is ${fixtureLabel}.`,
        },
        {
          label: "Field values",
          value:
            "Canonical fields such as manufacturer, model, quantity, and attributes are filled from the strongest extracted evidence. Normalized fields keep cleaned values while sourceEvidence keeps the original file, page, sheet, row, column, extractor, and inferred flag.",
        },
        {
          label: "Evidence count",
          value: `${evidenceCount} evidence item${evidenceCount === 1 ? "" : "s"} are attached so each saved value can be traced back to uploaded-file content.`,
        },
      ],
    },
    aiAndSearchInputs: {
      overview:
        "This step shows what the enrichment resolver was given after extraction and which search or AI attempts were saved for audit.",
      mechanics: [
        {
          label: "Search seed",
          value:
            "The resolver builds search inputs from the fixture tag, raw and normalized manufacturer, raw and cleaned model number, description, technical attributes, contacts, source evidence, and search hints.",
        },
        {
          label: "Deterministic pass",
          value:
            "Existing OEM resolver logic tries known manufacturer domains, model-number cleanup, official source ranking, and fetched-source parsing before falling back to broader AI or web-assisted research.",
        },
        {
          label: "OpenAI trace",
          value: hasPromptTrace
            ? "At least one saved attempt includes promptTrace, so the JSON can show the exact prompt or structured OpenAI request that was persisted."
            : "No exact promptTrace is saved for this row. That usually means this run predates prompt persistence or this fixture did not need an OpenAI research attempt.",
        },
        {
          label: "Saved attempts",
          value: `${searchAttempts} search attempt${
            searchAttempts === 1 ? "" : "s"
          } are persisted with query, source, success flag, notes, result count, top results, and any promptTrace.`,
        },
      ],
    },
    resolverResults: {
      overview:
        "This is the enrichment output after the extracted row has been matched against OEM sources and parsed into a spec result plus a model configurator result.",
      mechanics: [
        {
          label: "Spec result",
          value: specFind
            ? `Spec finder status is ${specFind.status}. It stores the accepted manufacturer, official URLs, fetched source text or PDF pages, confidence, evidence, and rejected sources.`
            : "No SpecFindResult is saved yet for this fixture.",
        },
        {
          label: "Source choice",
          value:
            "Accepted sources are chosen by manufacturer/model fit, official-domain confidence, useful fetched content, and whether the source contains enough product or ordering-guide evidence. Non-matching sources are recorded as rejected.",
        },
        {
          label: "Model result",
          value: modelConfigure
            ? `Model configurator status is ${modelConfigure.status}. It stores resolved attributes, unresolved gaps, spec-sheet segments, ordering-guide data, confidence, evidence, rejected sources, and next actions.`
            : "No ResolvedFixture model result is saved yet for this fixture.",
        },
        {
          label: "Configurator",
          value:
            "The UI model fields come from parsed specSheetSegments and configuratorMirror. Confirmed segments were matched to the OEM guide, inferred segments came from schedule/model evidence, and gaps remain editable.",
        },
      ],
    },
    handling: {
      overview:
        "This step explains how extracted and enriched objects are merged into the local app state and what schema is currently saved.",
      mechanics: [
        {
          label: "Persisted rows",
          value:
            "FixtureSeed is the extracted schedule row. SpecFindResult and ResolvedFixture are stored separately and linked back by fixtureId so they can be retried or refreshed independently.",
        },
        {
          label: "UI merge",
          value:
            "The dialog receives fixture, spec-find, and model-configure records through FixtureSeedsTable props, then merges them by fixtureId into the validation icon, source links, configurator, and trace panel.",
        },
        {
          label: "Edits",
          value:
            "Configurator edits patch the fixture configurator endpoint and update local model state, while the final schema block shows the latest saved FixtureSeed, SpecFindResult, and ResolvedFixture objects.",
        },
        {
          label: "Pipeline state",
          value: pipelineStatus,
        },
      ],
    },
  };
}

function buildFixtureEnrichmentDataFlowTrace(
  fixture: FixtureSeed,
  specFind: SpecFindResult | undefined,
  modelConfigure: ResolvedFixture | undefined
) {
  const searchAttempts = [
    ...(specFind?.searchAttempts ?? []),
    ...(modelConfigure?.searchAttempts ?? []),
  ];
  const hasPersistedPromptTrace = searchAttempts.some((attempt) => attempt.promptTrace);
  const openAiAttempts = searchAttempts.filter((attempt) =>
    /openai|ai|vision|research/i.test([attempt.source, attempt.notes].filter(Boolean).join(" "))
  );

  return {
    extracted: {
      fixtureId: fixture.fixtureId,
      tag: fixture.tag,
      status: fixture.status,
      manufacturerRaw: fixture.manufacturerRaw,
      manufacturerNormalized: fixture.manufacturerNormalized,
      modelNumberRaw: fixture.modelNumberRaw,
      modelNumberCleanGuess: fixture.modelNumberCleanGuess,
      description: fixture.description,
      quantity: fixture.quantity,
      confidence: fixture.confidence,
      technicalAttributes: fixture.technicalAttributes,
      contacts: fixture.contacts,
      searchHints: fixture.searchHints,
      scheduleProductImageFileId: fixture.scheduleProductImageFileId ?? null,
      pdfExtractedOrderCodeValues: pdfExtractedValuesForOrderCode(fixture),
      sourceEvidence: fixture.sourceEvidence.map((evidence) => ({
        fieldName: evidence.fieldName,
        value: evidence.value,
        rawText: evidence.rawText,
        sourceFile: evidence.sourceFile,
        page: evidence.page,
        sheet: evidence.sheet,
        row: evidence.row,
        column: evidence.column,
        inferred: evidence.inferred,
        extractor: evidence.extractor,
      })),
    },
    aiAndSearchInputs: {
      promptRetention: {
        exactPromptBodiesPersisted: hasPersistedPromptTrace,
        note: hasPersistedPromptTrace
          ? "This row includes persisted promptTrace entries for OpenAI spec-research attempts. Older stages without promptTrace still show their reconstructed inputs and saved search attempts."
          : "This row was saved before promptTrace persistence, or no OpenAI spec-research attempt ran. The panel shows extracted fields, evidence, search queries, fetched sources, resolver outputs, and reconstructed inputs for those older records.",
      },
      reconstructedSearchInput: {
        fixtureId: fixture.fixtureId,
        tag: fixture.tag,
        manufacturerRaw: fixture.manufacturerRaw,
        manufacturerNormalized: fixture.manufacturerNormalized,
        modelNumberRaw: fixture.modelNumberRaw,
        modelNumberCleanGuess: fixture.modelNumberCleanGuess,
        description: fixture.description,
        technicalAttributes: fixture.technicalAttributes,
        contacts: fixture.contacts,
        intakeEvidence: fixture.sourceEvidence,
        searchHints: fixture.searchHints,
      },
      persistedSearchAttempts: searchAttempts.map((attempt) => ({
        source: attempt.source,
        query: attempt.query,
        success: attempt.success,
        notes: attempt.notes,
        timestamp: attempt.timestamp,
        resultCount: attempt.results.length,
        topResults: attempt.results.slice(0, 8),
        promptTrace: attempt.promptTrace ?? null,
      })),
      openAiRelatedAttempts: openAiAttempts.map((attempt) => ({
        source: attempt.source,
        query: attempt.query,
        notes: attempt.notes,
        success: attempt.success,
        promptTrace: attempt.promptTrace ?? null,
      })),
    },
    resolverResults: {
      specFind: specFind
        ? {
            status: specFind.status,
            manufacturer: specFind.manufacturer,
            manufacturerDomain: specFind.manufacturerDomain,
            productPageUrl: specFind.productPageUrl,
            specSheetUrl: specFind.specSheetUrl,
            savedSpecSheetUrl: specFind.savedSpecSheetUrl,
            productImageUrl: specFind.productImageUrl,
            savedProductImageUrl: specFind.savedProductImageUrl,
            officialSource: specFind.officialSource,
            confidence: specFind.confidence,
            failureReason: specFind.failureReason,
            orderingGuidePageNumbers: specFind.orderingGuidePageNumbers,
            orderingGuidePreview: specFind.orderingGuidePreview,
            fetchedSource: specFind.fetchedSource
              ? {
                  url: specFind.fetchedSource.url,
                  domain: specFind.fetchedSource.domain,
                  title: specFind.fetchedSource.title,
                  mimeType: specFind.fetchedSource.mimeType,
                  fetchStatus: specFind.fetchedSource.fetchStatus,
                  sourceType: specFind.fetchedSource.sourceType,
                  fetchedAt: specFind.fetchedSource.fetchedAt,
                  pageCount: specFind.fetchedSource.pages?.length ?? null,
                  text: specFind.fetchedSource.text,
                  pdfText: specFind.fetchedSource.pdfText,
                  pages: specFind.fetchedSource.pages,
                }
              : null,
            evidence: specFind.evidence,
            rejectedSources: specFind.rejectedSources,
          }
        : null,
      modelConfigure: modelConfigure
        ? {
            status: modelConfigure.status,
            manufacturer: modelConfigure.manufacturer,
            manufacturerDomain: modelConfigure.manufacturerDomain,
            productFamily: modelConfigure.productFamily,
            finalModelNumber: modelConfigure.finalModelNumber,
            modelNumberRaw: modelConfigure.modelNumberRaw,
            specSheetUrl: modelConfigure.specSheetUrl,
            productPageUrl: modelConfigure.productPageUrl,
            productImageUrl: modelConfigure.productImageUrl,
            confidenceScore: modelConfigure.confidenceScore,
            confidenceLabel: modelConfigure.confidenceLabel,
            resolvedAttributes: modelConfigure.resolvedAttributes,
            unresolvedAttributes: modelConfigure.unresolvedAttributes,
            unresolvedPlaceholders: modelConfigure.unresolvedPlaceholders,
            specSheetSegments: modelConfigure.specSheetSegments,
            orderingGuide: modelConfigure.orderingGuide,
            orderingGuidePageNumbers: modelConfigure.orderingGuidePageNumbers,
            configuratorMirror: modelConfigure.configuratorMirror,
            evidence: modelConfigure.evidence,
            rejectedSources: modelConfigure.rejectedSources,
            nextActions: modelConfigure.nextActions,
          }
        : null,
    },
    handling: {
      pipeline: [
        {
          step: "extract",
          output: "FixtureSeed",
          savedTo: "local fixture seed rows",
          status: fixture.status,
        },
        {
          step: "spec_find",
          output: "SpecFindResult",
          savedTo: "local persisted spec-find result JSON",
          status: specFind?.status ?? "not saved",
        },
        {
          step: "model_configure",
          output: "ResolvedFixture",
          savedTo: "local persisted model-configure result JSON",
          status: modelConfigure?.status ?? "not saved",
        },
        {
          step: "ui_merge",
          output: "fixture dialog model/configurator state",
          savedTo: "FixtureSeedsTable props and local component state",
          status: modelConfigure?.configuratorMirror?.hasGaps
            ? "saved with configurator gaps"
            : modelConfigure
              ? "saved"
              : "not saved",
        },
      ],
      finalSavedSchema: {
        fixtureSeed: fixture,
        specFindResult: specFind ?? null,
        modelConfigureResult: modelConfigure ?? null,
      },
    },
  };
}

function stringifyFixtureTrace(value: unknown): string {
  return JSON.stringify(compactFixtureTraceValue(value), null, 2);
}

function compactFixtureTraceValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return truncateTraceString(value);
  if (typeof value !== "object" || value === null) return value;
  if (depth > 7) return "[nested value omitted]";

  if (Array.isArray(value)) {
    const limit = depth < 3 ? 80 : 32;
    const items = value
      .slice(0, limit)
      .map((item) => compactFixtureTraceValue(item, depth + 1));
    if (value.length > limit) {
      items.push(`[${value.length - limit} additional item(s) omitted]`);
    }
    return items;
  }

  const entries = Object.entries(value as Record<string, unknown>);
  return Object.fromEntries(
    entries.map(([key, entryValue]) => [key, compactFixtureTraceValue(entryValue, depth + 1)])
  );
}

function truncateTraceString(value: string): string {
  const limit = value.length > 12000 ? 4000 : 12000;
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}\n...[truncated ${value.length - limit} characters]`;
}

function FixtureSourceActionLink({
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
        onClick={(event) => event.stopPropagation()}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-xs" }),
          "size-5 rounded-md"
        )}
      >
        {children}
      </a>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className="size-5 rounded-md"
      disabled
      aria-label={unavailableLabel}
      title={unavailableLabel}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </Button>
  );
}

type FixtureImageCarouselSlide =
  | {
      id: string;
      type: "schedule-evidence";
      title: string;
      src: string;
      alt: string;
    }
  | {
      id: string;
      type: "spec-sheet";
      title: string;
      src: string;
    }
  | {
      id: string;
      type: "web-search";
      title: string;
      src: string;
      alt: string;
    };

function scheduleProductImageSrc(fixture: FixtureSeed): string | null {
  if (!fixture.scheduleProductImageFileId) return null;
  return `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(
    fixture.fixtureId
  )}/files/${encodeURIComponent(fixture.scheduleProductImageFileId)}?inline=1`;
}

function localFixtureProductImageUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  return /^\/api\/fixture-intake\/fixtures\/[^/]+\/files\/[^/?#]+/i.test(trimmed)
    ? trimmed
    : null;
}

function fixtureProductImageSlides(
  fixture: FixtureSeed,
  options?: {
    specFind?: SpecFindResult | null;
    modelConfigure?: ResolvedFixture | null;
  }
): FixtureImageCarouselSlide[] {
  const fixtureLabel = fixture.tag?.trim() || fixture.fixtureId;
  const scheduleImageSrc = scheduleProductImageSrc(fixture);
  if (scheduleImageSrc) {
    return [
      {
        id: "schedule-product",
        type: "schedule-evidence",
        title: "Fixture image",
        src: scheduleImageSrc,
        alt: `Fixture image for ${fixtureLabel}`,
      },
    ];
  }

  const productImageUrl =
    localFixtureProductImageUrl(options?.modelConfigure?.productImageUrl) ||
    localFixtureProductImageUrl(options?.specFind?.productImageUrl);
  if (!productImageUrl) return [];

  return [
    {
      id: "enriched-product",
      type: "schedule-evidence",
      title: "Product image",
      src: productImageUrl,
      alt: `Product image for ${fixtureLabel}`,
    },
  ];
}

function FixtureImageCarouselAction({
  fixture,
  specFind,
  modelConfigure,
}: {
  fixture: FixtureSeed;
  specFind?: SpecFindResult | null;
  modelConfigure?: ResolvedFixture | null;
}) {
  const [open, setOpen] = React.useState(false);
  const [activeSlideIndex, setActiveSlideIndex] = React.useState(0);
  const slides = React.useMemo(
    () => fixtureProductImageSlides(fixture, { specFind, modelConfigure }),
    [fixture, modelConfigure, specFind]
  );
  const slideCount = slides.length;
  const safeActiveIndex = slideCount > 0 ? Math.min(activeSlideIndex, slideCount - 1) : 0;
  const activeSlide = slides[safeActiveIndex] ?? null;
  const fixtureLabel = fixture.tag?.trim() || fixture.fixtureId;

  function moveSlide(offset: number) {
    if (slideCount <= 1) return;
    setActiveSlideIndex((current) => {
      const currentIndex = Math.min(current, slideCount - 1);
      return (currentIndex + offset + slideCount) % slideCount;
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="size-5 rounded-md"
        disabled={slideCount === 0}
        aria-label={
          slideCount > 0
            ? `Open image carousel for ${fixtureLabel}`
            : `No fixture image found for ${fixtureLabel}`
        }
        title={
          slideCount > 0
            ? `Open fixture image${slideCount === 1 ? "" : "s"}`
            : "No fixture image found"
        }
        onClick={(event) => {
          event.stopPropagation();
          setActiveSlideIndex(0);
          setOpen(true);
        }}
      >
        <ImagesIcon className="size-3.5 text-foreground" />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(96vw,1120px)] max-w-none gap-3 p-3 sm:max-w-none">
          <DialogHeader className="pr-8">
            <DialogTitle className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 truncate">{fixtureLabel} images</span>
              {activeSlide ? (
                <span className="text-xs font-normal text-muted-foreground">
                  {activeSlide.title}
                </span>
              ) : null}
            </DialogTitle>
          </DialogHeader>

          <div className="flex h-8 items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              disabled={slideCount <= 1}
              aria-label="Previous image"
              onClick={() => moveSlide(-1)}
            >
              <ChevronLeftIcon className="size-4" />
            </Button>
            <div className="min-w-20 text-center text-xs tabular-nums text-muted-foreground">
              {slideCount > 0 ? `${safeActiveIndex + 1} / ${slideCount}` : "0 / 0"}
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              disabled={slideCount <= 1}
              aria-label="Next image"
              onClick={() => moveSlide(1)}
            >
              <ChevronRightIcon className="size-4" />
            </Button>
          </div>

          <div className="h-[min(74vh,820px)] overflow-hidden rounded-md border bg-muted/20">
            {activeSlide ? (
              activeSlide.type === "spec-sheet" ? (
                <PdfViewerPage
                  src={activeSlide.src}
                  title={activeSlide.title}
                  showBack={false}
                  showTitle={false}
                  showToolbar={false}
                  className="h-full bg-transparent"
                  viewerClassName="overflow-hidden bg-transparent p-0"
                />
              ) : (
                <ZoomPanImageViewport
                  src={activeSlide.src}
                  alt={activeSlide.alt}
                  showHint
                />
              )
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              No images found for this fixture.
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FixtureFieldHeader({ field }: { field: FixtureTableField }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 leading-none">
      <span className="truncate">{field.label}</span>
      <span
        className={cn(
          "truncate text-[10px] font-medium uppercase tracking-normal",
          sourceClassName(field.source)
        )}
      >
        {sourceLabel(field.source)}
      </span>
    </div>
  );
}

function TruncatedCellText({
  value,
  title,
  className,
}: {
  value: string;
  title?: string;
  className?: string;
}) {
  const textRef = React.useRef<HTMLSpanElement>(null);
  const [isTruncated, setIsTruncated] = React.useState(false);
  const titleText = title ?? value.trim();

  const updateTruncation = React.useCallback(() => {
    const element = textRef.current;
    setIsTruncated(Boolean(element && element.scrollWidth > element.clientWidth));
  }, []);

  React.useLayoutEffect(() => {
    updateTruncation();

    const element = textRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(updateTruncation);
    observer.observe(element);
    return () => observer.disconnect();
  }, [updateTruncation, value]);

  return (
    <span
      ref={textRef}
      className={cn("block min-w-0 truncate", className)}
      title={isTruncated && titleText ? titleText : undefined}
    >
      {value}
    </span>
  );
}

function EditableFixtureFieldCell({
  fixture,
  field,
  value,
  onSave,
  className,
}: {
  fixture: FixtureSeed;
  field: FixtureTableField;
  value: string;
  onSave?: SaveFixtureTableField;
  className?: string;
}) {
  const [isEditing, setIsEditing] = React.useState(false);
  const [draftState, setDraftState] = React.useState(() => ({
    sourceValue: value,
    draft: value,
  }));
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveErrorState, setSaveErrorState] = React.useState<{
    sourceValue: string;
    message: string;
  } | null>(null);
  const draft = draftState.sourceValue === value ? draftState.draft : value;
  const saveError =
    saveErrorState?.sourceValue === value ? saveErrorState.message : null;

  const commit = React.useCallback(async () => {
    if (!onSave) {
      setIsEditing(false);
      return;
    }
    if (draft.trim() === value.trim()) {
      setIsEditing(false);
      return;
    }

    setIsSaving(true);
    setSaveErrorState(null);
    try {
      setIsEditing(false);
      await onSave(fixture, field, draft);
    } catch (error) {
      setSaveErrorState({
        sourceValue: value,
        message: error instanceof Error ? error.message : "Could not save field.",
      });
    } finally {
      setIsSaving(false);
    }
  }, [draft, field, fixture, onSave, value]);
  const cancelEditing = React.useCallback(() => {
    setDraftState({ sourceValue: value, draft: value });
    setSaveErrorState(null);
    setIsEditing(false);
  }, [value]);
  const startEditing = React.useCallback(() => {
    if (!onSave || isSaving) return;
    setDraftState({ sourceValue: value, draft: value });
    setSaveErrorState(null);
    setIsEditing(true);
  }, [isSaving, onSave, value]);

  if (!isEditing) {
    const displayValue = value.trim();
    const displayClassName = cn(
      "flex h-6 w-full min-w-0 items-center rounded-md border border-transparent bg-transparent px-1.5 text-left text-xs leading-none text-foreground transition-colors",
      onSave &&
        "cursor-text hover:border-input/60 hover:bg-input/30 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
      !displayValue && "text-muted-foreground",
      saveError && "border-destructive text-destructive"
    );

    return (
      <div
        className={cn("relative min-w-0", className)}
        onClick={(event) => event.stopPropagation()}
      >
        {onSave ? (
          <button
            type="button"
            className={displayClassName}
            disabled={isSaving}
            aria-label={`${field.label} for ${fixture.tag || fixture.fixtureId}`}
            onClick={startEditing}
          >
            <TruncatedCellText
              value={displayValue || " "}
              title={displayValue || undefined}
              className="flex-1"
            />
          </button>
        ) : (
          <div
            className={displayClassName}
            aria-label={`${field.label} for ${fixture.tag || fixture.fixtureId}`}
          >
            <TruncatedCellText
              value={displayValue || " "}
              title={displayValue || undefined}
              className="flex-1"
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn("relative min-w-0", className)}
      onClick={(event) => event.stopPropagation()}
    >
      <Input
        autoFocus
        value={draft}
        disabled={!onSave || isSaving}
        aria-label={`${field.label} for ${fixture.tag || fixture.fixtureId}`}
        onChange={(event) => {
          setDraftState({ sourceValue: value, draft: event.target.value });
          setSaveErrorState(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            cancelEditing();
          }
        }}
        className={cn(
          "h-6 rounded-md border-input/60 bg-input/40 px-1.5 text-xs shadow-none hover:border-input hover:bg-input/50 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 dark:border-transparent dark:bg-input/30 dark:hover:bg-input/40",
          isSaving && "pl-7 opacity-70",
          saveError && "border-destructive text-destructive focus-visible:ring-destructive/20"
        )}
      />
      {isSaving ? (
        <Loader2Icon
          className="pointer-events-none absolute top-1 left-1.5 size-4 animate-spin text-muted-foreground"
          aria-label="Saving field"
        />
      ) : null}
    </div>
  );
}

function FixtureTableNativeDragHandle({
  action,
}: {
  action: FixtureSeedExpandedRowDragAction;
}) {
  return (
    <button
      type="button"
      draggable
      aria-label={action.label}
      title={action.label}
      className="inline-flex size-5 shrink-0 cursor-grab items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onDragStart={action.onDragStart}
      onDragEnd={action.onDragEnd}
    >
      <GripVerticalIcon className="size-3" />
    </button>
  );
}

function FixtureTagTableCell({
  fixture,
  field,
  value,
  specFind,
  modelConfigure,
  running,
  queued,
  returnTo,
  onSave,
  onModelConfigureUpdated,
  expansion,
  onToggleExpansion,
  dragLabel,
  dragAction,
  validationAction,
  selectionAction,
  indentWhenNoExpansion = false,
}: {
  fixture: FixtureSeed;
  field: FixtureTableField;
  value: string;
  specFind: SpecFindResult | undefined;
  modelConfigure: ResolvedFixture | undefined;
  running: boolean;
  queued: boolean;
  returnTo: string;
  onSave?: SaveFixtureTableField;
  onModelConfigureUpdated?: (result: ResolvedFixture) => void;
  expansion?: FixtureSeedRowExpansionState | null;
  onToggleExpansion?: () => void;
  dragLabel?: string;
  dragAction?: FixtureSeedExpandedRowDragAction;
  validationAction?: FixtureSeedExpandedRowAction;
  selectionAction?: FixtureSeedExpandedRowSelectionAction;
  indentWhenNoExpansion?: boolean;
}) {
  const pointerToggledExpansionRef = React.useRef(false);
  const fixtureLabel = fixture.tag?.trim() || fixture.fixtureId;
  const productPageHref =
    specFind?.productPageUrl?.trim() || modelConfigure?.productPageUrl?.trim() || null;
  const specSheetHref = specFind
    ? specFindSpecSheetOpenUrl(specFind, { returnTo })
    : specSheetOpenUrl(modelConfigure?.specSheetUrl, {
        title: fixtureLabel ? `${fixtureLabel} spec sheet` : "Spec sheet",
        returnTo,
      });
  const expansionDisabled = expansion ? !expansion.expandable || expansion.loading : true;
  const toggleExpansion = () => {
    if (expansionDisabled) return;
    onToggleExpansion?.();
  };

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      {dragAction ? (
        <FixtureTableNativeDragHandle action={dragAction} />
      ) : dragLabel ? (
        <DataTableRowDragHandle label={dragLabel} />
      ) : null}
      {expansion ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          className="size-5 rounded-md text-muted-foreground"
          disabled={expansionDisabled}
          aria-expanded={expansion.expanded}
          aria-label={`${expansion.expanded ? "Hide" : "Show"} ${expansion.label}`}
          title={
            expansion.title ??
            `${expansion.expanded ? "Hide" : "Show"} ${expansion.label}`
          }
          onPointerDown={(event) => {
            event.stopPropagation();
            if (event.button !== 0) return;
            event.preventDefault();
            pointerToggledExpansionRef.current = true;
            toggleExpansion();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            toggleExpansion();
          }}
          onClick={(event) => {
            event.stopPropagation();
            if (pointerToggledExpansionRef.current) {
              pointerToggledExpansionRef.current = false;
              return;
            }
            toggleExpansion();
          }}
        >
          {expansion.loading ? (
            <Loader2Icon className="size-3 animate-spin" />
          ) : expansion.expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </Button>
      ) : indentWhenNoExpansion ? (
        <span className="size-5 shrink-0" aria-hidden="true" />
      ) : null}
      {selectionAction ? (
        <div
          className="flex size-5 shrink-0 items-center justify-center"
          onClick={(event) => event.stopPropagation()}
        >
          <Checkbox
            checked={selectionAction.checked}
            disabled={selectionAction.disabled}
            className="after:-inset-1"
            aria-label={selectionAction.label}
            onCheckedChange={(nextChecked) => {
              selectionAction.onCheckedChange(nextChecked === true);
            }}
          />
        </div>
      ) : validationAction ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          className="size-5 rounded-md text-muted-foreground"
          disabled={validationAction.disabled || validationAction.loading}
          aria-label={validationAction.label}
          title={validationAction.title ?? validationAction.label}
          aria-busy={validationAction.loading}
          onClick={(event) => {
            event.stopPropagation();
            validationAction.onClick();
          }}
        >
          {validationAction.loading ? (
            <Loader2Icon className="size-3 animate-spin" />
          ) : (
            <RefreshCwIcon className="size-3.5" />
          )}
        </Button>
      ) : null}
      <FixtureStatusDialogAction
        fixture={fixture}
        specFind={specFind}
        modelConfigure={modelConfigure}
        running={running}
        queued={queued}
        onModelConfigureUpdated={onModelConfigureUpdated}
      />
      <div className="flex shrink-0 items-center gap-0.5">
        <FixtureSourceActionLink
          href={productPageHref}
          label={`Open product page for ${fixtureLabel}`}
          unavailableLabel={`Product page not found for ${fixtureLabel}`}
          title={
            productPageHref
              ? `Open product page (${productPageHref})`
              : "Product page not found"
          }
        >
          <GlobeIcon className="size-3.5 text-foreground" />
        </FixtureSourceActionLink>
        <FixtureSourceActionLink
          href={specSheetHref}
          label={`Open spec sheet for ${fixtureLabel}`}
          unavailableLabel={`Spec sheet not found for ${fixtureLabel}`}
          title={specSheetHref ? "Open spec sheet" : "Spec sheet not found"}
        >
          <FileTextIcon className="size-3.5 text-foreground" />
        </FixtureSourceActionLink>
        <FixtureImageCarouselAction
          fixture={fixture}
          specFind={specFind}
          modelConfigure={modelConfigure}
        />
      </div>
      <EditableFixtureFieldCell
        fixture={fixture}
        field={field}
        value={value}
        onSave={onSave}
        className="min-w-[72px] flex-1"
      />
    </div>
  );
}

function expandedRowTableContext(
  row: FixtureSeedExpandedRow,
  baseContext: FixtureTableContext
): FixtureTableContext {
  if (!row.specFindResult && !row.modelConfigureResult) return baseContext;

  const specFindByFixtureId = new Map(baseContext.specFindByFixtureId);
  const modelConfigureByFixtureId = new Map(baseContext.modelConfigureByFixtureId);
  if (row.specFindResult) {
    specFindByFixtureId.set(row.fixture.fixtureId, row.specFindResult);
  }
  if (row.modelConfigureResult) {
    modelConfigureByFixtureId.set(row.fixture.fixtureId, row.modelConfigureResult);
  }
  return { specFindByFixtureId, modelConfigureByFixtureId };
}

function handleExpandedRowKeyDown(
  event: React.KeyboardEvent<HTMLTableRowElement>,
  onOpen: () => void
) {
  if (event.defaultPrevented) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  onOpen();
}

function FixtureSeedsEmptyState({
  hasUploads,
  completedWithoutFixtures,
  extractionWarnings,
  isLoadingHistory,
  isExtracting,
  extractionError,
  needsExtraction,
  onExtract,
}: Pick<
  FixtureSeedsTableProps,
  | "hasUploads"
  | "completedWithoutFixtures"
  | "extractionWarnings"
  | "isLoadingHistory"
  | "isExtracting"
  | "extractionError"
  | "needsExtraction"
  | "onExtract"
>) {
  return (
    <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
      {isLoadingHistory ? (
        <div className="flex items-center gap-2">
          <Loader2Icon className="size-4 animate-spin" />
          Loading previous intake results...
        </div>
      ) : isExtracting ? (
        <div className="flex items-center gap-2">
          <Loader2Icon className="size-4 animate-spin" />
          Extraction is running. Results will appear here when fixture rows are found.
        </div>
      ) : extractionError ? (
        <ErrorState
          variant="inline"
          title="Extraction failed"
          description={extractionError}
          actions={
            onExtract
              ? [{ label: "Retry extraction", onClick: onExtract, variant: "default" }]
              : []
          }
          className="max-w-md"
        />
      ) : needsExtraction ? (
        <div className="max-w-md space-y-3">
          <p className="font-medium text-foreground">Extraction has not run for this upload.</p>
          <p>Run extraction to populate fixture rows from the schedule.</p>
          {onExtract ? (
            <Button size="sm" variant="outline" onClick={onExtract}>
              Run extraction
            </Button>
          ) : null}
        </div>
      ) : completedWithoutFixtures ? (
        <div className="max-w-md space-y-2">
          <p className="font-medium text-foreground">No fixture schedule rows found.</p>
          <p>
            The upload completed, but intake could not identify a structured fixture schedule table.
            Try a schedule page or spreadsheet with Type/Tag, Manufacturer, Model, and Qty columns.
          </p>
          {extractionWarnings.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-left text-xs">
              {extractionWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : hasUploads ? (
        "No fixture rows for this upload yet."
      ) : (
        "Upload a PDF or Excel fixture schedule to populate this table."
      )}
    </div>
  );
}

function SelectAllLineItemsCheckbox({
  fixtureIds,
  selectionStore,
  onToggleSelectAllLineItems,
}: {
  fixtureIds: string[];
  selectionStore: FixtureSelectionStore;
  onToggleSelectAllLineItems: (checked: boolean) => void;
}) {
  const checked = React.useSyncExternalStore(
    selectionStore.subscribe,
    () => selectionStore.areAllSelected(fixtureIds),
    () => false
  );

  return (
    <Checkbox
      checked={checked}
      onCheckedChange={(nextChecked) => {
        const isChecked = nextChecked === true;
        selectionStore.setAll(fixtureIds, isChecked);
        onToggleSelectAllLineItems(isChecked);
      }}
      aria-label="Select all line items"
    />
  );
}

function LineItemSelectionCheckbox({
  fixtureId,
  label,
  selectionStore,
  onToggleFixtureSelection,
}: {
  fixtureId: string;
  label: string;
  selectionStore: FixtureSelectionStore;
  onToggleFixtureSelection: (fixtureId: string, checked: boolean) => void;
}) {
  const subscribeToFixture = React.useCallback(
    (listener: () => void) => selectionStore.subscribeFixture(fixtureId, listener),
    [fixtureId, selectionStore]
  );
  const checked = React.useSyncExternalStore(
    subscribeToFixture,
    () => selectionStore.isSelected(fixtureId),
    () => false
  );

  return (
    <div onClick={(event) => event.stopPropagation()}>
      <Checkbox
        checked={checked}
        onCheckedChange={(nextChecked) => {
          const isChecked = nextChecked === true;
          selectionStore.setSelected(fixtureId, isChecked);
          onToggleFixtureSelection(fixtureId, isChecked);
        }}
        aria-label={`Select line item ${label}`}
      />
    </div>
  );
}

function createFixtureSeedColumns(options: {
  tableFields: FixtureTableField[];
  tableContext: FixtureTableContext;
  fixtureIds: string[];
  selectionStore: FixtureSelectionStore;
  onToggleSelectAllLineItems: (checked: boolean) => void;
  onToggleFixtureSelection: (fixtureId: string, checked: boolean) => void;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  runningSpecFindFixtureIds: Set<string>;
  queuedSpecFindFixtureIds: string[];
  returnTo: string;
  onSaveField?: SaveFixtureTableField;
  onModelConfigureUpdated?: (result: ResolvedFixture) => void;
  getRowExpansionState?: (fixture: FixtureSeed) => FixtureSeedRowExpansionState | null;
  onToggleRowExpansion?: (fixture: FixtureSeed) => void;
}): ColumnDef<FixtureSeed>[] {
  const columns: ColumnDef<FixtureSeed>[] = [
    {
      id: "select",
      header: () => (
        <SelectAllLineItemsCheckbox
          fixtureIds={options.fixtureIds}
          selectionStore={options.selectionStore}
          onToggleSelectAllLineItems={options.onToggleSelectAllLineItems}
        />
      ),
      cell: ({ row }) => (
        <LineItemSelectionCheckbox
          fixtureId={row.original.fixtureId}
          label={row.original.tag || row.original.fixtureId}
          selectionStore={options.selectionStore}
          onToggleFixtureSelection={options.onToggleFixtureSelection}
        />
      ),
      enableSorting: false,
      enableHiding: false,
      meta: { headClassName: "w-[30px] px-1", cellClassName: "w-[30px] px-1" },
    },
  ];

  for (const field of options.tableFields) {
    const fieldWidth = pixelWidthFromFixtureFieldClassName(field.widthClassName);
    columns.push({
      id: field.id,
      header: () => <FixtureFieldHeader field={field} />,
      cell: ({ row }) => {
        const value = field.getValue(row.original, options.tableContext);
        if (field.id !== "tag") {
          return (
            <EditableFixtureFieldCell
              fixture={row.original}
              field={field}
              value={value}
              onSave={options.onSaveField}
            />
          );
        }

        const specFind = options.specFindResults.find(
          (result) => result.fixtureId === row.original.fixtureId
        );
        const modelConfigure = options.modelConfigureResults.find(
          (result) => result.fixtureId === row.original.fixtureId
        );
        const expansion = options.getRowExpansionState?.(row.original) ?? null;

        return (
          <FixtureTagTableCell
            fixture={row.original}
            field={field}
            value={value}
            specFind={specFind}
            modelConfigure={modelConfigure}
            running={options.runningSpecFindFixtureIds.has(row.original.fixtureId)}
            queued={options.queuedSpecFindFixtureIds.includes(row.original.fixtureId)}
            returnTo={options.returnTo}
            onSave={options.onSaveField}
            onModelConfigureUpdated={options.onModelConfigureUpdated}
            expansion={expansion}
            onToggleExpansion={() => options.onToggleRowExpansion?.(row.original)}
            dragLabel={`Drag ${row.original.tag?.trim() || row.original.fixtureId}`}
          />
        );
      },
      meta: {
        headClassName: cn(field.widthClassName, "overflow-hidden"),
        cellClassName: cn(field.widthClassName, "overflow-hidden"),
        lockedWidth: fieldWidth,
      },
    });
  }

  return columns;
}

function FixtureSeedsTableImpl(props: FixtureSeedsTableProps) {
  const {
    fixtures,
    hasUploads,
    completedWithoutFixtures,
    extractionWarnings,
    isLoadingHistory,
    isExtracting,
    extractionError,
    needsExtraction,
    onExtract,
    selectedFixtureId,
    selectedFixtureIds,
    onToggleFixtureSelection,
    onToggleSelectAllLineItems,
    documentId,
    specFindResults,
    modelConfigureResults,
    runningSpecFindFixtureIds,
    queuedSpecFindFixtureIds,
    onFixtureUpdated,
    onModelConfigureUpdated,
    columnVisibility,
    onColumnVisibilityChange,
    rowFilters = EMPTY_FIXTURE_SEED_ROW_FILTERS,
    getRowExpansionState,
    onToggleRowExpansion,
    getExpandedRows,
    getRowDropTarget,
  } = props;
  const tableFieldSourceFixtures = props.tableFieldFixtures;
  const returnTo = useCurrentReturnTo();
  const tableFieldsRef = React.useRef<{
    fields: FixtureTableField[];
    signature: string;
  } | null>(null);
  const selectionStore = React.useMemo(
    () => createFixtureSelectionStore(new Set<string>()),
    []
  );

  React.useEffect(() => {
    selectionStore.replace(selectedFixtureIds);
  }, [selectionStore, selectedFixtureIds]);

  const tableFieldFixtures = React.useMemo(() => {
    if (tableFieldSourceFixtures) return tableFieldSourceFixtures;
    if (!getExpandedRows) return fixtures;
    const expandedFixtures = fixtures.flatMap((fixture) =>
      getExpandedRows(fixture).map((expandedRow) => expandedRow.fixture)
    );
    return expandedFixtures.length > 0 ? [...fixtures, ...expandedFixtures] : fixtures;
  }, [fixtures, getExpandedRows, tableFieldSourceFixtures]);

  const tableFields = React.useMemo(() => {
    const nextFields = fixtureTableFields(tableFieldFixtures);
    const signature = fixtureTableFieldSignature(nextFields);

    if (tableFieldsRef.current?.signature === signature) {
      return tableFieldsRef.current.fields;
    }

    tableFieldsRef.current = { fields: nextFields, signature };
    return nextFields;
  }, [tableFieldFixtures]);
  const orderStorageKey = documentId
    ? `${FIXTURE_TABLE_ORDER_STORAGE_PREFIX}${documentId}`
    : null;
  const [rowOrder, setRowOrder] = React.useState<string[]>([]);
  const [columnOrder, setColumnOrder] = React.useState<string[]>([]);
  const [orderPreferenceLoaded, setOrderPreferenceLoaded] = React.useState(false);
  const specFindByFixtureId = React.useMemo(
    () => new Map(specFindResults.map((result) => [result.fixtureId, result])),
    [specFindResults]
  );
  const modelConfigureByFixtureId = React.useMemo(
    () => new Map(modelConfigureResults.map((result) => [result.fixtureId, result])),
    [modelConfigureResults]
  );
  const tableContext = React.useMemo(
    () => ({ specFindByFixtureId, modelConfigureByFixtureId }),
    [modelConfigureByFixtureId, specFindByFixtureId]
  );
  const tableFieldsById = React.useMemo(
    () => new Map(tableFields.map((field) => [field.id, field] as const)),
    [tableFields]
  );
  const activeRowFilters = React.useMemo(
    () =>
      rowFilters.filter(
        (filter) =>
          fixtureSeedRowFilterHasAvailableField(filter, tableFieldsById) &&
          fixtureSeedRowFilterIsReady(filter)
      ),
    [rowFilters, tableFieldsById]
  );
  const hasActiveRowFilters = activeRowFilters.length > 0;
  const allFixtureIds = React.useMemo(
    () => fixtures.map((fixture) => fixture.fixtureId),
    [fixtures]
  );
  const getFixtureRowId = React.useCallback((fixture: FixtureSeed) => fixture.fixtureId, []);
  const getFixtureRowReorderLabel = React.useCallback(
    (fixture: FixtureSeed) => fixture.tag?.trim() || fixture.fixtureId,
    []
  );
  const baseColumnIds = React.useMemo(
    () => ["select", ...tableFields.map((field) => field.id)],
    [tableFields]
  );
  const normalizedRowOrder = React.useMemo(
    () => mergeTableOrder(rowOrder, allFixtureIds),
    [allFixtureIds, rowOrder]
  );
  const normalizedColumnOrder = React.useMemo(
    () => mergeTableOrder(columnOrder, baseColumnIds),
    [baseColumnIds, columnOrder]
  );
  const orderedAllFixtures = React.useMemo(() => {
    const fixturesById = new Map(fixtures.map((fixture) => [fixture.fixtureId, fixture]));
    return normalizedRowOrder
      .map((fixtureId) => fixturesById.get(fixtureId))
      .filter((fixture): fixture is FixtureSeed => Boolean(fixture));
  }, [fixtures, normalizedRowOrder]);
  const fixtureMatchesActiveFilters = React.useCallback(
    (fixture: FixtureSeed) => {
      if (!hasActiveRowFilters) return true;
      return fixtureMatchesRowFilters(fixture, activeRowFilters, tableFieldsById, tableContext);
    },
    [activeRowFilters, hasActiveRowFilters, tableContext, tableFieldsById]
  );
  const orderedFixtures = React.useMemo(
    () =>
      hasActiveRowFilters
        ? orderedAllFixtures.filter(fixtureMatchesActiveFilters)
        : orderedAllFixtures,
    [fixtureMatchesActiveFilters, hasActiveRowFilters, orderedAllFixtures]
  );
  const visibleFixtureIds = React.useMemo(
    () => orderedFixtures.map((fixture) => fixture.fixtureId),
    [orderedFixtures]
  );
  const handleRowOrderChange = React.useCallback(
    (nextVisibleRowOrder: string[]) => {
      if (!hasActiveRowFilters) {
        setRowOrder(nextVisibleRowOrder);
        return;
      }

      setRowOrder((current) => {
        const fullOrder = mergeTableOrder(current, allFixtureIds);
        const visibleIdSet = new Set(nextVisibleRowOrder);
        let nextVisibleIndex = 0;
        const mergedOrder = fullOrder.map((fixtureId) => {
          if (!visibleIdSet.has(fixtureId)) return fixtureId;
          const nextFixtureId = nextVisibleRowOrder[nextVisibleIndex];
          nextVisibleIndex += 1;
          return nextFixtureId ?? fixtureId;
        });
        const mergedIdSet = new Set(mergedOrder);
        for (const fixtureId of nextVisibleRowOrder) {
          if (!mergedIdSet.has(fixtureId)) mergedOrder.push(fixtureId);
        }
        return mergedOrder;
      });
    },
    [allFixtureIds, hasActiveRowFilters]
  );
  const getEffectiveRowExpansionState = React.useCallback(
    (fixture: FixtureSeed): FixtureSeedRowExpansionState | null => {
      return getRowExpansionState?.(fixture) ?? null;
    },
    [getRowExpansionState]
  );

  React.useEffect(() => {
    setOrderPreferenceLoaded(false);

    if (!orderStorageKey) {
      setRowOrder([]);
      setColumnOrder([]);
      setOrderPreferenceLoaded(true);
      return;
    }

    const preference = readFixtureTableOrderPreference(orderStorageKey);
    setRowOrder(preference.rowOrder ?? []);
    setColumnOrder(preference.columnOrder ?? []);
    setOrderPreferenceLoaded(true);
  }, [orderStorageKey]);

  React.useEffect(() => {
    if (!orderPreferenceLoaded) return;

    setRowOrder((current) =>
      stringArraysEqual(current, normalizedRowOrder) ? current : normalizedRowOrder
    );
  }, [normalizedRowOrder, orderPreferenceLoaded]);

  React.useEffect(() => {
    if (!orderPreferenceLoaded) return;

    setColumnOrder((current) =>
      stringArraysEqual(current, normalizedColumnOrder) ? current : normalizedColumnOrder
    );
  }, [normalizedColumnOrder, orderPreferenceLoaded]);

  React.useEffect(() => {
    if (!orderStorageKey || !orderPreferenceLoaded || typeof window === "undefined") return;

    window.localStorage.setItem(
      orderStorageKey,
      JSON.stringify({
        rowOrder: normalizedRowOrder,
        columnOrder: normalizedColumnOrder,
      })
    );
  }, [normalizedColumnOrder, normalizedRowOrder, orderPreferenceLoaded, orderStorageKey]);

  const handleSaveField = React.useCallback<SaveFixtureTableField>(
    async (fixture, field, value) => {
      if (!onFixtureUpdated) return;

      const payload: CanonicalScheduleField = {
        key: field.saveKey ?? field.key,
        label: field.label,
        value,
        source: field.saveSource ?? field.source,
      };
      const previousFixture = fixture;
      const optimisticFixture = applyOptimisticFixtureFieldEdit(
        fixture,
        payload,
        evidencePageForField(fixture, field),
        field
      );
      onFixtureUpdated(optimisticFixture);

      const response = await fetch(
        `/api/fixture-intake/fixtures/${encodeURIComponent(fixture.fixtureId)}/canonical-fields`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fields: [payload],
            page: evidencePageForField(fixture, field),
          }),
        }
      );
      const data = (await response.json().catch(() => null)) as
        | FixtureSeed
        | { error?: unknown }
        | null;

      if (!response.ok) {
        onFixtureUpdated(previousFixture);
        const error =
          data && typeof data === "object" && "error" in data
            ? data.error
            : "Could not save fixture field.";
        throw new Error(typeof error === "string" ? error : "Could not save fixture field.");
      }

      onFixtureUpdated(data as FixtureSeed);
    },
    [onFixtureUpdated]
  );
  const columns = React.useMemo(
    () =>
      createFixtureSeedColumns({
        tableFields,
        tableContext,
        fixtureIds: visibleFixtureIds,
        selectionStore,
        onToggleSelectAllLineItems,
        onToggleFixtureSelection,
        specFindResults,
        modelConfigureResults,
        runningSpecFindFixtureIds,
        queuedSpecFindFixtureIds,
        returnTo,
        onSaveField: onFixtureUpdated ? handleSaveField : undefined,
        onModelConfigureUpdated,
        getRowExpansionState: getEffectiveRowExpansionState,
        onToggleRowExpansion,
      }),
    [
      tableFields,
      tableContext,
      visibleFixtureIds,
      selectionStore,
      onToggleSelectAllLineItems,
      onToggleFixtureSelection,
      specFindResults,
      modelConfigureResults,
      runningSpecFindFixtureIds,
      queuedSpecFindFixtureIds,
      returnTo,
      onFixtureUpdated,
      handleSaveField,
      onModelConfigureUpdated,
      getEffectiveRowExpansionState,
      onToggleRowExpansion,
    ]
  );
  const renderExpandedSubRows = React.useCallback(
    (fixture: FixtureSeed): DataTableSubRow[] => {
      if (!getExpandedRows) return [];
      const expansion = getEffectiveRowExpansionState(fixture);
      if (!expansion?.expanded) return [];

      const expandedRows = getExpandedRows(fixture);

      return expandedRows.map((expandedRow) => {
        const saveExpandedField: SaveFixtureTableField | undefined = expandedRow.onSaveField
          ? async (fixtureToSave, field, value) => {
              const previousFixture = fixtureToSave;
              const optimisticFixture = applyOptimisticFixtureFieldEdit(
                fixtureToSave,
                {
                  key: field.saveKey ?? field.key,
                  label: field.label,
                  value,
                  source: field.saveSource ?? field.source,
                },
                evidencePageForField(fixtureToSave, field),
                field
              );
              expandedRow.onFixtureUpdated?.(optimisticFixture);
              try {
                await expandedRow.onSaveField?.(fixtureToSave, field, value);
              } catch (error) {
                expandedRow.onFixtureUpdated?.(previousFixture);
                throw error;
              }
            }
          : undefined;

        return {
          id: expandedRow.id,
          tabIndex: expandedRow.onOpen ? 0 : undefined,
          className: cn(
            "border-t border-primary/10 align-middle",
            expandedRow.onOpen && "cursor-pointer",
            expandedRow.className
          ),
          onClick: expandedRow.onOpen,
          onKeyDown: expandedRow.onOpen
            ? (event) => handleExpandedRowKeyDown(event, expandedRow.onOpen!)
            : undefined,
          onDragEnter: expandedRow.dropTarget?.onDragEnter,
          onDragLeave: expandedRow.dropTarget?.onDragLeave,
          onDragOver: expandedRow.dropTarget?.onDragOver,
          onDrop: expandedRow.dropTarget?.onDrop,
          cellClassName: () => cn(FIXTURE_TABLE_BID_ROW_FILL, "py-1.5"),
          renderCell: (columnId) => {
            if (columnId === "select" || columnId === FIXTURE_TABLE_ROW_REORDER_COLUMN_ID) {
              return null;
            }
            const field = tableFieldsById.get(columnId);
            if (!field) return null;
            const expandedContext = expandedRowTableContext(expandedRow, tableContext);

            if (columnId === "tag") {
              return (
                <FixtureTagTableCell
                  fixture={expandedRow.fixture}
                  field={field}
                  value={field.getValue(expandedRow.fixture, expandedContext)}
                  specFind={expandedRow.specFindResult ?? undefined}
                  modelConfigure={expandedRow.modelConfigureResult ?? undefined}
                  running={false}
                  queued={false}
                  returnTo={returnTo}
                  onSave={saveExpandedField}
                  validationAction={expandedRow.validationAction}
                  selectionAction={expandedRow.selectionAction}
                  dragAction={expandedRow.dragAction}
                />
              );
            }

            return (
              <EditableFixtureFieldCell
                fixture={expandedRow.fixture}
                field={field}
                value={field.getValue(expandedRow.fixture, expandedContext)}
                onSave={saveExpandedField}
              />
            );
          },
        };
      });
    },
    [
      getEffectiveRowExpansionState,
      getExpandedRows,
      returnTo,
      tableContext,
      tableFieldsById,
    ]
  );

  if (fixtures.length === 0) {
    return (
      <FixtureSeedsEmptyState
        hasUploads={hasUploads}
        completedWithoutFixtures={completedWithoutFixtures}
        extractionWarnings={extractionWarnings}
        isLoadingHistory={isLoadingHistory}
        isExtracting={isExtracting}
        extractionError={extractionError}
        needsExtraction={needsExtraction}
        onExtract={onExtract}
      />
    );
  }

  return (
    <MemoizedDataTable
      className="h-full max-h-full bg-muted/10"
      tableClassName="table-fixed"
      headerCellClassName={FIXTURE_TABLE_HEAD_FILL}
      bodyCellClassName="bg-background"
      fillHeight={false}
      columns={columns}
      data={orderedFixtures}
      emptyMessage={hasActiveRowFilters ? "No rows match these filters." : undefined}
      stickyHeader
      selectedRowId={selectedFixtureId}
      highlightSelectedRow={false}
      getRowId={getFixtureRowId}
      getRowAriaExpanded={(fixture) => getEffectiveRowExpansionState(fixture)?.expanded}
      renderSubRows={getExpandedRows ? renderExpandedSubRows : undefined}
      getRowDropProps={getRowDropTarget}
      columnVisibility={columnVisibility}
      onColumnVisibilityChange={onColumnVisibilityChange}
      enableRowReorder
      showRowReorderColumn={false}
      onRowOrderChange={handleRowOrderChange}
      rowReorderLabel={getFixtureRowReorderLabel}
      enableColumnReorder
      columnOrder={normalizedColumnOrder}
      onColumnOrderChange={setColumnOrder}
      lockedColumnIds={FIXTURE_TABLE_LOCKED_COLUMN_IDS}
    />
  );
}

export const FixtureSeedsTable = React.memo(
  FixtureSeedsTableImpl,
  areFixtureSeedsTablePropsEqual
);

function areFixtureSeedsTablePropsEqual(
  previous: FixtureSeedsTableProps,
  next: FixtureSeedsTableProps
): boolean {
  return (
    previous.fixtures === next.fixtures &&
    previous.tableFieldFixtures === next.tableFieldFixtures &&
    previous.hasUploads === next.hasUploads &&
    previous.completedWithoutFixtures === next.completedWithoutFixtures &&
    previous.extractionWarnings === next.extractionWarnings &&
    previous.isLoadingHistory === next.isLoadingHistory &&
    previous.isExtracting === next.isExtracting &&
    previous.extractionError === next.extractionError &&
    previous.needsExtraction === next.needsExtraction &&
    previous.selectedFixtureId === next.selectedFixtureId &&
    previous.selectedFixtureIds === next.selectedFixtureIds &&
    previous.documentId === next.documentId &&
    previous.specFindResults === next.specFindResults &&
    previous.modelConfigureResults === next.modelConfigureResults &&
    previous.runningSpecFindFixtureIds === next.runningSpecFindFixtureIds &&
    previous.queuedSpecFindFixtureIds === next.queuedSpecFindFixtureIds &&
    previous.columnVisibility === next.columnVisibility &&
    previous.rowFilters === next.rowFilters &&
    previous.getRowExpansionState === next.getRowExpansionState &&
    previous.getExpandedRows === next.getExpandedRows &&
    previous.getRowDropTarget === next.getRowDropTarget
  );
}
