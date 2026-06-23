"use client";

import * as React from "react";
import { GripVerticalIcon, MoreVertical, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";

import { FixtureManufacturerDocLinkCell } from "@/components/drawings/fixture-manufacturer-doc-link-cell";
import { FixtureManufacturerEnrichmentCell } from "@/components/drawings/fixture-manufacturer-enrichment-cell";
import { FixtureProductImageCell } from "@/components/drawings/fixture-product-image-cell";
import {
  extraFieldDisplay,
  OEM_REVIEW_FIELD_CLASS,
  OEM_REVIEW_FIELD_TITLE,
  scheduleFieldDisplay,
} from "@/lib/services/fixtureScheduleFieldProvenance.service";
import {
  canonicalFieldFromHeader,
  canonicalExtraFieldKey,
  extraFieldColumnDisplayLabel,
  FIXTURE_SCHEDULE_FIELD_LABELS,
} from "@/schemas/fixtureScheduleColumns";
import {
  sanitizeFixtureIdentifier,
  splitScheduleProductNameAndModel,
  trimManufacturerInput,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import type { DocumentExtractionPlan } from "@/schemas/fixtureScheduleAgent";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function oemFieldInputProps(fromOem: boolean): {
  className?: string;
  title?: string;
} {
  if (!fromOem) return {};
  return {
    className: OEM_REVIEW_FIELD_CLASS,
    title: OEM_REVIEW_FIELD_TITLE,
  };
}

/** Per-column width caps (table-fixed); scroll only if viewport is narrower than sum of mins. */
const ICON_COL = "w-8 max-w-8";
const ICON_HIT_TARGET =
  "inline-flex size-8 shrink-0 items-center justify-center";

const COL = {
  rowNum: "w-10 max-w-10",
  type: "w-14 max-w-16",
  qty: "w-12 max-w-14",
  description: "w-64 max-w-80",
  location: "w-48 max-w-56",
  manufacturer: "w-48 max-w-56",
  product: "w-48 max-w-56",
  model: "w-40 max-w-48",
  mounting: "w-36 max-w-44",
  sm: "w-24 max-w-28",
  xs: "w-20 max-w-24",
  extra: "w-28 max-w-36",
  mfrWeb: ICON_COL,
  productPage: ICON_COL,
  specSheet: ICON_COL,
  productImg: ICON_COL,
  action: ICON_COL,
} as const;

type SpecFieldColumn = {
  key: keyof FixtureScheduleLineDraft;
  label: string;
  colClass: string;
};

/** Identity columns immediately after Qty (specifier workflow). */
const SPEC_FIELDS_AFTER_QTY: SpecFieldColumn[] = [
  { key: "manufacturer", label: FIXTURE_SCHEDULE_FIELD_LABELS.manufacturer!, colClass: COL.manufacturer },
  { key: "productName", label: FIXTURE_SCHEDULE_FIELD_LABELS.productName!, colClass: COL.product },
  { key: "model", label: FIXTURE_SCHEDULE_FIELD_LABELS.model!, colClass: COL.model },
];

const SPEC_FIELDS_AFTER_IDENTITY: SpecFieldColumn[] = [
  // The schedule's DESCRIPTION column — verbatim text, no LLM rewrites.
  { key: "scheduleDescription", label: FIXTURE_SCHEDULE_FIELD_LABELS.scheduleDescription!, colClass: COL.description },
  { key: "roomOrArea", label: FIXTURE_SCHEDULE_FIELD_LABELS.roomOrArea!, colClass: COL.location },
];

/** Columns after Model # — display order is computed from row fill rate. */
const SPEC_FIELDS_AFTER_MODEL: SpecFieldColumn[] = [
  { key: "lampType", label: FIXTURE_SCHEDULE_FIELD_LABELS.lampType!, colClass: COL.sm },
  { key: "wattage", label: FIXTURE_SCHEDULE_FIELD_LABELS.wattage!, colClass: COL.xs },
  { key: "load", label: FIXTURE_SCHEDULE_FIELD_LABELS.load!, colClass: COL.xs },
  { key: "wattsPerFoot", label: FIXTURE_SCHEDULE_FIELD_LABELS.wattsPerFoot!, colClass: COL.xs },
  { key: "voltage", label: FIXTURE_SCHEDULE_FIELD_LABELS.voltage!, colClass: COL.xs },
  { key: "mounting", label: FIXTURE_SCHEDULE_FIELD_LABELS.mounting!, colClass: COL.mounting },
  { key: "dimming", label: FIXTURE_SCHEDULE_FIELD_LABELS.dimming!, colClass: COL.xs },
  { key: "colorTemp", label: FIXTURE_SCHEDULE_FIELD_LABELS.colorTemp!, colClass: COL.xs },
  { key: "lumens", label: FIXTURE_SCHEDULE_FIELD_LABELS.lumens!, colClass: COL.xs },
  { key: "driver", label: FIXTURE_SCHEDULE_FIELD_LABELS.driver!, colClass: COL.sm },
];

function specFieldFillCount(
  lines: FixtureScheduleLineDraft[],
  key: keyof FixtureScheduleLineDraft
): number {
  let n = 0;
  for (const line of lines) {
    const v = line[key];
    if (typeof v === "string" && v.trim()) n++;
  }
  return n;
}

function specFieldColumnVisible(
  lines: FixtureScheduleLineDraft[],
  key: keyof FixtureScheduleLineDraft
): boolean {
  if (key === "productName") return true;
  return specFieldFillCount(lines, key) > 0;
}

function extraFieldColumnVisible(
  lines: FixtureScheduleLineDraft[],
  columnKey: string
): boolean {
  return lines.some((line) => extraFieldDisplay(line, columnKey).value.trim().length > 0);
}

const headCell = (colClass: string) =>
  cn("max-w-0 overflow-hidden px-1 py-1.5 text-xs font-medium", colClass);

function ScheduleColumnHead({
  label,
  colClass,
  className,
}: {
  label: string;
  colClass: string;
  className?: string;
}) {
  return (
    <TableHead className={cn(headCell(colClass), className)} title={label}>
      <span className="block min-w-0 truncate">{label}</span>
    </TableHead>
  );
}

const bodyCell = (colClass: string) =>
  cn("overflow-hidden p-1 align-middle", colClass);

const bodyCellIcon = (colClass: string) =>
  cn("p-0 align-middle text-center", colClass);

const bodyCellRowNum = (colClass: string) =>
  cn("p-0.5 align-middle text-center tabular-nums text-muted-foreground", colClass);

function clampInputScroll(el: HTMLInputElement): void {
  if (el.scrollLeft !== 0) el.scrollLeft = 0;
}

function ScheduleInput({
  className,
  value,
  type,
  onFocus,
  onScroll,
  onInput,
  ...props
}: React.ComponentProps<typeof Input>) {
  const text = value != null ? String(value) : "";
  const lockScroll = type !== "number";

  return (
    <Input
      {...props}
      type={type}
      value={value}
      title={text.length > 0 ? text : undefined}
      className={cn(
        "h-7 w-full min-w-0 max-w-full overflow-x-hidden truncate px-1.5 text-xs",
        className
      )}
      onFocus={(e) => {
        if (lockScroll) clampInputScroll(e.currentTarget);
        onFocus?.(e);
      }}
      onScroll={(e) => {
        if (lockScroll) clampInputScroll(e.currentTarget);
        onScroll?.(e);
      }}
      onInput={(e) => {
        if (lockScroll) clampInputScroll(e.currentTarget);
        onInput?.(e);
      }}
    />
  );
}

function emptyLine(): FixtureScheduleLineDraft {
  return { tag: "", quantity: 1 };
}

const SPEC_FIELDS_AFTER_MODEL_LOOKUP: Record<string, SpecFieldColumn> = Object.fromEntries(
  [
    ...SPEC_FIELDS_AFTER_IDENTITY,
    ...SPEC_FIELDS_AFTER_MODEL,
  ].map((field) => [field.key, field])
);

const IDENTITY_CANONICAL_FIELDS = new Set([
  "tag",
  "quantity",
  "manufacturer",
  "productName",
  "model",
  "catalogNumber",
]);

function collectDataBackedExtraFieldColumns(lines: FixtureScheduleLineDraft[]): string[] {
  const keys = new Set<string>();

  const add = (key: string) => {
    const trimmed = key.trim();
    if (!trimmed) return;
    const duplicateIdentity = canonicalFieldFromHeader(trimmed);
    if (duplicateIdentity && IDENTITY_CANONICAL_FIELDS.has(duplicateIdentity)) return;
    keys.add(canonicalExtraFieldKey(trimmed));
  };

  for (const line of lines) {
    for (const key of Object.keys(line.extraFields ?? {})) add(key);
    for (const key of Object.keys(line.manufacturerEnrichment?.filledExtraFields ?? {})) add(key);
    for (const key of Object.keys(line.manufacturerEnrichment?.oemAdditionalFields ?? {})) add(key);
  }

  return [...keys].sort((a, b) => a.localeCompare(b));
}

/**
 * Split the agent-declared schema into the three column buckets the table
 * renders (identity / model / extras), preserving the schema's order while
 * placing canonical fields in their natural cells.
 */
export function splitSchemaColumns(
  schema: import("@/schemas/fixtureScheduleAgent").DocumentExtractionPlan,
  lines: FixtureScheduleLineDraft[]
): {
  specFieldsAfterIdentity: SpecFieldColumn[];
  specFieldsAfterModel: SpecFieldColumn[];
  sortedExtraFieldColumns: string[];
} {
  const identity: SpecFieldColumn[] = [];
  const afterModel: SpecFieldColumn[] = [];
  const extras: string[] = [];
  const identityKeys = new Set(SPEC_FIELDS_AFTER_IDENTITY.map((f) => f.key));
  const seenCanonical = new Set<string>();
  const seenExtra = new Set<string>();

  for (const column of schema.optionalColumns) {
    if (column.kind === "canonical") {
      const known = SPEC_FIELDS_AFTER_MODEL_LOOKUP[column.key];
      if (!known || seenCanonical.has(column.key)) continue;
      seenCanonical.add(column.key);
      if (identityKeys.has(known.key)) identity.push(known);
      else afterModel.push(known);
      continue;
    }
    const duplicateIdentity = canonicalFieldFromHeader(column.key);
    if (duplicateIdentity && IDENTITY_CANONICAL_FIELDS.has(duplicateIdentity)) {
      continue;
    }
    const extraKey = canonicalExtraFieldKey(column.key);
    if (!seenExtra.has(extraKey)) {
      seenExtra.add(extraKey);
      extras.push(extraKey);
    }
  }
  for (const extraKey of collectDataBackedExtraFieldColumns(lines)) {
    if (seenExtra.has(extraKey)) continue;
    seenExtra.add(extraKey);
    extras.push(extraKey);
  }

  // Hide columns that ended up with zero non-empty values (e.g. the agent
  // declared them based on per-row evidence that got filtered out later).
  const visibleIdentity = identity.filter((f) => specFieldColumnVisible(lines, f.key));
  const visibleAfterModel = afterModel.filter((f) =>
    specFieldColumnVisible(lines, f.key)
  );
  const visibleExtras = extras.filter((key) => extraFieldColumnVisible(lines, key));

  return {
    specFieldsAfterIdentity: visibleIdentity,
    specFieldsAfterModel: visibleAfterModel,
    sortedExtraFieldColumns: visibleExtras,
  };
}

function setExtraFieldValue(
  line: FixtureScheduleLineDraft,
  columnKey: string,
  value: string
): FixtureScheduleLineDraft {
  const canonical = canonicalExtraFieldKey(columnKey);
  const extras = { ...(line.extraFields ?? {}) };
  for (const k of Object.keys(extras)) {
    if (canonicalExtraFieldKey(k) === canonical) delete extras[k];
  }
  const v = value.trim();
  if (v) extras[canonical] = v;
  const extraFields = Object.keys(extras).length > 0 ? extras : undefined;
  return { ...line, extraFields };
}

export type FixtureScheduleReviewSortMode =
  | "schedule"
  | "tag-asc"
  | "tag-desc"
  | "mfr-asc"
  | "model-asc";

export function FixtureScheduleReviewTable({
  lines: initialLines,
  onChange,
  disabled,
  extractionRunId,
  drawingUploadId,
  footer,
  onSortModeChange,
  documentSchema,
}: {
  lines: FixtureScheduleLineDraft[];
  onChange: (lines: FixtureScheduleLineDraft[]) => void;
  disabled?: boolean;
  extractionRunId?: string;
  /** Required for the agent-zone proof image (renders a PDF region on demand). */
  drawingUploadId?: string;
  /** Actions aligned to the right of the Add row button (e.g. Save). */
  footer?: React.ReactNode;
  onSortModeChange?: (mode: FixtureScheduleReviewSortMode) => void;
  /** Document extraction plan from Synthesize — drives optional column layout. */
  documentSchema?: DocumentExtractionPlan | null;
}) {
  const [lines, setLines] = React.useState(initialLines);
  const [filterText, setFilterText] = React.useState("");
  const [sortMode, setSortMode] = React.useState<FixtureScheduleReviewSortMode>("schedule");
  const [dragFromDisplayIndex, setDragFromDisplayIndex] = React.useState<number | null>(null);
  const [dragOverDisplayIndex, setDragOverDisplayIndex] = React.useState<number | null>(null);

  React.useEffect(() => {
    setLines(initialLines);
  }, [initialLines]);

  const displayLineIndices = React.useMemo(() => {
    const q = filterText.trim().toLowerCase();
    let indices = lines.map((_, i) => i);
    if (q) {
      indices = indices.filter((i) => {
        const row = lines[i]!;
        const blob = [
          row.tag,
          row.description,
          row.roomOrArea,
          row.manufacturer,
          row.model,
          row.catalogNumber,
          row.lampType,
          row.wattage,
          row.load,
          row.mounting,
          ...Object.values(row.extraFields ?? {}),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return blob.includes(q);
      });
    }
    const sorted = [...indices];
    sorted.sort((a, b) => {
      const ra = lines[a]!;
      const rb = lines[b]!;
      if (sortMode === "schedule") {
        const ka = ra.scheduleRowIndex ?? a;
        const kb = rb.scheduleRowIndex ?? b;
        return ka - kb || a - b;
      }
      const pick = (key: "tag" | "manufacturer" | "model") =>
        (ra[key] ?? "").localeCompare(rb[key] ?? "", undefined, { sensitivity: "base" });
      if (sortMode === "tag-desc") return pick("tag") * -1;
      if (sortMode === "mfr-asc") return pick("manufacturer");
      if (sortMode === "model-asc") return pick("model");
      return pick("tag");
    });
    indices = sorted;
    return indices;
  }, [lines, filterText, sortMode]);

  function emit(next: FixtureScheduleLineDraft[]) {
    setLines(next);
    onChange(next);
  }

  function updateRow(index: number, patch: Partial<FixtureScheduleLineDraft>) {
    const next = lines.map((row, i) => (i === index ? { ...row, ...patch } : row));
    emit(next);
  }

  function replaceRow(index: number, row: FixtureScheduleLineDraft) {
    emit(lines.map((r, i) => (i === index ? row : r)));
  }

  function removeRow(index: number) {
    emit(lines.filter((_, i) => i !== index));
  }

  function addRow() {
    emit([...lines, emptyLine()]);
  }

  const canDragRows =
    sortMode === "schedule" && !filterText.trim() && !disabled && lines.length > 1;

  function moveRowByDisplayIndex(fromDisplay: number, toDisplay: number) {
    if (fromDisplay === toDisplay) return;
    const order = [...displayLineIndices];
    const [moved] = order.splice(fromDisplay, 1);
    if (moved == null) return;
    order.splice(toDisplay, 0, moved);
    const next = order.map((lineIndex, scheduleRowIndex) => ({
      ...lines[lineIndex]!,
      scheduleRowIndex,
    }));
    emit(next);
  }

  function handleSortModeChange(mode: FixtureScheduleReviewSortMode) {
    setSortMode(mode);
    onSortModeChange?.(mode);
  }

  const specFieldsAfterQty = React.useMemo(
    () =>
      SPEC_FIELDS_AFTER_QTY.filter((f) => specFieldColumnVisible(lines, f.key)),
    [lines]
  );

  /**
   * Optional columns come from the document schema (Synthesize phase) when
   * present — declared column order is the agent's choice and stays stable
   * across polling refreshes. We still gate on visibility so empty columns
   * don't waste horizontal space.
   */
  const { specFieldsAfterIdentity, specFieldsAfterModel, sortedExtraFieldColumns } =
    React.useMemo(() => {
      if (documentSchema && documentSchema.optionalColumns.length > 0) {
        return splitSchemaColumns(documentSchema, lines);
      }
      // No schema yet (e.g. queued run, mid-extraction merge) — show nothing
      // beyond required columns rather than guessing.
      return {
        specFieldsAfterIdentity: [] as SpecFieldColumn[],
        specFieldsAfterModel: [] as SpecFieldColumn[],
        sortedExtraFieldColumns: [] as string[],
      };
    }, [documentSchema, lines]);

  const displaySpecFields = React.useMemo(
    () => [...specFieldsAfterQty, ...specFieldsAfterIdentity, ...specFieldsAfterModel],
    [specFieldsAfterQty, specFieldsAfterIdentity, specFieldsAfterModel]
  );

  const tableColSpan =
    9 + displaySpecFields.length + sortedExtraFieldColumns.length;

  const duplicateTags = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of lines) {
      const t = l.tag.trim().toUpperCase();
      if (!t) continue;
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return new Set(
      [...counts.entries()].filter(([, c]) => c > 1).map(([t]) => t)
    );
  }, [lines]);

  return (
    <div className="flex flex-col gap-3">
      {lines.some((l) => !l.tag.trim()) ? (
        <ErrorState
          variant="inline"
          title="Missing fixture types"
          description="Some rows are missing a fixture type (TYPE column). Fill types before saving or retry extraction."
          actions={[]}
        />
      ) : null}
      {duplicateTags.size > 0 ? (
        <ErrorState
          variant="inline"
          title="Duplicate types"
          description={`Duplicate types: ${[...duplicateTags].join(", ")}. Merge or edit before saving.`}
          actions={[]}
        />
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-sm flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter rows…"
            className="h-8 pl-8 text-sm"
            disabled={disabled}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Sort:</span>
          <select
            value={sortMode}
            onChange={(e) =>
              handleSortModeChange(e.target.value as FixtureScheduleReviewSortMode)
            }
            disabled={disabled}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="schedule">Schedule order</option>
            <option value="tag-asc">Type (A→Z)</option>
            <option value="tag-desc">Type (Z→A)</option>
            <option value="mfr-asc">Manufacturer</option>
            <option value="model-asc">Model #</option>
          </select>
          {sortMode !== "schedule" ? (
            <span className="text-xs text-muted-foreground">
              View only — save keeps your schedule row order
            </span>
          ) : canDragRows ? (
            <span className="text-xs text-muted-foreground">Drag rows to set schedule order</span>
          ) : null}
        </div>
      </div>
      {filterText.trim() && displayLineIndices.length === 0 && lines.length > 0 ? (
        <p className="text-sm text-muted-foreground">No rows match your filter.</p>
      ) : null}
      <div className="overflow-x-auto rounded-md border">
        <Table className="w-full min-w-0 table-fixed text-xs">
          <TableHeader>
            <TableRow>
              <TableHead className={cn(headCell(COL.rowNum), "text-center")} aria-label="Row" />
              <TableHead
                className={cn(headCell(COL.mfrWeb), "text-center")}
                aria-label="Manufacturer web"
              />
              <TableHead
                className={cn(headCell(COL.productPage), "text-center")}
                aria-label="Product page"
              />
              <TableHead
                className={cn(headCell(COL.specSheet), "text-center")}
                aria-label="Spec sheet"
              />
              <TableHead
                className={cn(headCell(COL.productImg), "text-center")}
                aria-label="Product image"
              />
              <ScheduleColumnHead label={FIXTURE_SCHEDULE_FIELD_LABELS.tag!} colClass={COL.type} />
              <ScheduleColumnHead label={FIXTURE_SCHEDULE_FIELD_LABELS.quantity!} colClass={COL.qty} />
              {displaySpecFields.map((f) => (
                <ScheduleColumnHead
                  key={f.key}
                  label={f.label}
                  colClass={f.colClass}
                />
              ))}
              {sortedExtraFieldColumns.map((key) => (
                <ScheduleColumnHead
                  key={`extra-${key}`}
                  label={extraFieldColumnDisplayLabel(key)}
                  colClass={COL.extra}
                />
              ))}
              <TableHead className={headCell(COL.action)} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={tableColSpan}
                  className="text-center text-muted-foreground"
                >
                  No fixture rows yet. Add rows manually or wait for extraction.
                </TableCell>
              </TableRow>
            ) : (
              displayLineIndices.map((lineIndex, displayIndex) => {
                const row = lines[lineIndex]!;
                const tagKey = row.tag.trim().toUpperCase();
                const dup = tagKey && duplicateTags.has(tagKey);
                return (
                  <TableRow
                    key={lineIndex}
                    data-fixture-tag={row.tag}
                    className={cn(
                      dup ? "bg-destructive/5" : undefined,
                      dragOverDisplayIndex === displayIndex ? "bg-muted/60" : undefined
                    )}
                    onDragOver={(e) => {
                      if (!canDragRows) return;
                      e.preventDefault();
                      setDragOverDisplayIndex(displayIndex);
                    }}
                    onDragLeave={() => {
                      if (dragOverDisplayIndex === displayIndex) {
                        setDragOverDisplayIndex(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!canDragRows) return;
                      e.preventDefault();
                      if (dragFromDisplayIndex != null) {
                        moveRowByDisplayIndex(dragFromDisplayIndex, displayIndex);
                      }
                      setDragFromDisplayIndex(null);
                      setDragOverDisplayIndex(null);
                    }}
                  >
                    <TableCell className={bodyCellRowNum(COL.rowNum)}>
                      {canDragRows ? (
                        <div className="flex items-center justify-center gap-1">
                          <span
                            draggable
                            onDragStart={(e) => {
                              setDragFromDisplayIndex(displayIndex);
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => {
                              setDragFromDisplayIndex(null);
                              setDragOverDisplayIndex(null);
                            }}
                            className={cn(
                              ICON_HIT_TARGET,
                              "cursor-grab text-muted-foreground active:cursor-grabbing"
                            )}
                            aria-label={`Drag row ${displayIndex + 1}`}
                          >
                            <GripVerticalIcon className="size-4" aria-hidden />
                          </span>
                          <span className="min-w-[1.25rem]">{displayIndex + 1}</span>
                        </div>
                      ) : (
                        <span>{displayIndex + 1}</span>
                      )}
                    </TableCell>
                    <TableCell className={bodyCellIcon(COL.mfrWeb)}>
                      <FixtureManufacturerEnrichmentCell
                        line={row}
                        tag={row.tag}
                        enrichment={row.manufacturerEnrichment}
                        extractionRunId={extractionRunId}
                        drawingUploadId={drawingUploadId}
                        disabled={disabled}
                        onLineUpdated={(updated) => replaceRow(lineIndex, updated)}
                      />
                    </TableCell>
                    <TableCell className={bodyCellIcon(COL.productPage)}>
                      <FixtureManufacturerDocLinkCell
                        kind="product"
                        tag={row.tag}
                        enrichment={row.manufacturerEnrichment}
                      />
                    </TableCell>
                    <TableCell className={bodyCellIcon(COL.specSheet)}>
                      <FixtureManufacturerDocLinkCell
                        kind="spec"
                        tag={row.tag}
                        enrichment={row.manufacturerEnrichment}
                      />
                    </TableCell>
                    <TableCell className={bodyCellIcon(COL.productImg)}>
                      <FixtureProductImageCell
                        tag={row.tag}
                        line={row}
                        enrichment={row.manufacturerEnrichment}
                        drawingUploadId={drawingUploadId}
                      />
                    </TableCell>
                    <TableCell className={bodyCell(COL.type)}>
                      <ScheduleInput
                        value={row.tag}
                        disabled={disabled}
                        onChange={(e) =>
                          updateRow(lineIndex, { tag: e.target.value.toUpperCase() })
                        }
                        className="font-mono"
                        placeholder="L2A"
                      />
                    </TableCell>
                    <TableCell className={bodyCell(COL.qty)}>
                      <ScheduleInput
                        type="number"
                        min={0}
                        value={row.quantity ?? 1}
                        disabled={disabled}
                        onChange={(e) =>
                          updateRow(lineIndex, {
                            quantity: Number.parseInt(e.target.value, 10) || 0,
                          })
                        }
                      />
                    </TableCell>
                    {displaySpecFields.map((f) => (
                      <TableCell key={f.key} className={bodyCell(f.colClass)}>
                        {(() => {
                          const display =
                            f.key === "manufacturer"
                              ? { value: row.manufacturer ?? "", fromOem: false }
                              : scheduleFieldDisplay(
                                  row,
                                  f.key as Parameters<typeof scheduleFieldDisplay>[1]
                                );
                          return (
                            <ScheduleInput
                              value={display.value}
                              disabled={disabled}
                              {...oemFieldInputProps(display.fromOem)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (f.key === "manufacturer") {
                                  updateRow(lineIndex, {
                                    manufacturer: trimManufacturerInput(raw),
                                  });
                                  return;
                                }
                                if (f.key === "model") {
                                  const split = splitScheduleProductNameAndModel(raw);
                                  const model =
                                    split.model ??
                                    sanitizeFixtureIdentifier(raw) ??
                                    (raw || null);
                                  const patch: Partial<FixtureScheduleLineDraft> = { model };
                                  if (split.productName && !row.productName?.trim()) {
                                    patch.productName = split.productName;
                                  }
                                  updateRow(lineIndex, patch);
                                  return;
                                }
                                updateRow(lineIndex, {
                                  [f.key]: raw || null,
                                } as Partial<FixtureScheduleLineDraft>);
                              }}
                            />
                          );
                        })()}
                      </TableCell>
                    ))}
                    {sortedExtraFieldColumns.map((key) => (
                      <TableCell key={`extra-${key}`} className={bodyCell(COL.extra)}>
                        {(() => {
                          const display = extraFieldDisplay(row, key);
                          return (
                            <ScheduleInput
                              value={display.value}
                              disabled={disabled}
                              {...oemFieldInputProps(display.fromOem)}
                              onChange={(e) =>
                                replaceRow(
                                  lineIndex,
                                  setExtraFieldValue(row, key, e.target.value)
                                )
                              }
                            />
                          );
                        })()}
                      </TableCell>
                    ))}
                    <TableCell className={bodyCellIcon(COL.action)}>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={disabled}
                              className="size-8 shrink-0"
                              aria-label={
                                row.tag.trim()
                                  ? `Row actions — ${row.tag}`
                                  : "Row actions"
                              }
                            />
                          }
                        >
                          <MoreVertical className="size-4" aria-hidden />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" sideOffset={4}>
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={disabled}
                            onClick={() => removeRow(lineIndex)}
                          >
                            <Trash2Icon className="size-4" aria-hidden />
                            Remove row
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          disabled={disabled}
          onClick={addRow}
        >
          <PlusIcon className="mr-2 size-4" />
          Add row
        </Button>
        {footer ? <div className="flex shrink-0 items-center gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

export function validateLinesForCommit(lines: FixtureScheduleLineDraft[]): string | null {
  if (lines.length === 0) return "Add at least one fixture row.";
  const tags = new Set<string>();
  for (const l of lines) {
    const t = l.tag.trim().toUpperCase();
    if (!t) return "Every row needs a type (TYPE column).";
    if (tags.has(t)) return `Duplicate type "${t}".`;
    tags.add(t);
  }
  return null;
}
