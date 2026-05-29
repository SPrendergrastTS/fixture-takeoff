"use client";

import * as React from "react";
import type { ColumnDef, OnChangeFn, VisibilityState } from "@tanstack/react-table";
import {
  Columns3Icon,
  FileTextIcon,
  Loader2Icon,
  TriangleAlertIcon,
} from "lucide-react";

import { DataTable } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ErrorState } from "@/components/ui/error-state";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import { cn } from "@/lib/utils";
import { resolveSpecSheetDisplayUrl, specSheetOpenUrl } from "@/lib/services/spec-searcher/order-code-builder";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";

export type FixtureSeedsTableProps = {
  fixtures: FixtureSeed[];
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
  onToggleSelectAllSearchable: (checked: boolean) => void;
  searchableCount: number;
  onSelect: (fixtureId: string) => void;
  specFindResults: SpecFindResult[];
  searchResults: ResolvedFixture[];
  runningSpecFindFixtureIds: Set<string>;
  queuedSpecFindFixtureIds: string[];
  columnVisibility?: VisibilityState;
  onColumnVisibilityChange?: OnChangeFn<VisibilityState>;
};

const FIXTURE_SEED_COLUMN_OPTIONS = [
  { id: "tag", label: "Tag" },
  { id: "manufacturer", label: "Manufacturer" },
  { id: "modelNumber", label: "Model" },
  { id: "quantity", label: "Qty" },
  { id: "specSheet", label: "Spec Sheet" },
  { id: "modelStatus", label: "Model" },
] as const;

export function FixtureSeedsColumnVisibilityMenu({
  columnVisibility,
  onColumnVisibilityChange,
  showQuantityColumn,
}: {
  columnVisibility: VisibilityState;
  onColumnVisibilityChange: OnChangeFn<VisibilityState>;
  showQuantityColumn: boolean;
}) {
  const options = FIXTURE_SEED_COLUMN_OPTIONS.filter(
    (option) => option.id !== "quantity" || showQuantityColumn
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="sm" aria-label="Show or hide columns" />}
      >
        <Columns3Icon />
        Columns
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {options.map((option) => (
            <DropdownMenuCheckboxItem
              key={option.id}
              checked={columnVisibility[option.id] !== false}
              onCheckedChange={(checked) => {
                onColumnVisibilityChange((previous) => ({
                  ...previous,
                  [option.id]: checked === true,
                }));
              }}
            >
              {option.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function isSpecFindIncomplete(result: SpecFindResult | undefined): boolean {
  if (!result) return false;
  return (
    result.status === "partial" ||
    result.status === "needs_review" ||
    result.status === "not_found"
  );
}

function SpecSheetStatusSlot({
  children,
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("mx-auto flex size-7 shrink-0 items-center justify-center", className)}
      {...props}
    >
      {children}
    </div>
  );
}

function SpecFindStatusCell({
  result,
  isRunning,
  isQueued,
}: {
  result: SpecFindResult | undefined;
  isRunning: boolean;
  isQueued: boolean;
}) {
  const specSheetUrl = resolveSpecSheetDisplayUrl(result?.specSheetUrl);
  const specSheetHref = specSheetOpenUrl(result?.specSheetUrl);
  const hasSpecSheet = result?.status === "found" && Boolean(specSheetHref);
  const incomplete = isSpecFindIncomplete(result);

  if (isRunning || isQueued) {
    return (
      <SpecSheetStatusSlot
        aria-label={isQueued ? "Queued for spec find" : "Finding spec sheet"}
        title={isQueued ? "Queued for spec find" : "Finding spec sheet"}
      >
        <Loader2Icon className="size-4 animate-spin text-primary" />
      </SpecSheetStatusSlot>
    );
  }

  if (hasSpecSheet && specSheetHref) {
    return (
      <SpecSheetStatusSlot>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 shrink-0"
          nativeButton={false}
          render={
            <a
              href={specSheetHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open spec sheet"
              title={specSheetUrl ? `Open spec sheet (${specSheetUrl})` : "Open spec sheet"}
            />
          }
        >
          <FileTextIcon className="size-4" />
        </Button>
      </SpecSheetStatusSlot>
    );
  }

  if (incomplete) {
    const label =
      result?.status === "partial"
        ? "Spec find incomplete — partial match"
        : result?.status === "needs_review"
          ? "Spec find needs review"
          : "Spec sheet not found";
    return (
      <SpecSheetStatusSlot aria-label={label} title={label}>
        <TriangleAlertIcon className="size-4 text-destructive" />
      </SpecSheetStatusSlot>
    );
  }

  return (
    <SpecSheetStatusSlot>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7 shrink-0"
        disabled
        aria-label="Spec sheet not found"
        title="Spec sheet not found"
      >
        <FileTextIcon className="size-4 text-muted-foreground" />
      </Button>
    </SpecSheetStatusSlot>
  );
}

function PhaseStatusBadge({ status }: { status: string }) {
  const variant =
    status === "found" ||
    status === "resolved" ||
    status === "ready_for_search" ||
    status === "approved_for_search"
      ? "default"
      : status === "partial" || status === "resolved_partial"
        ? "secondary"
        : status === "not_found" || status === "conflicting_data" || status === "error"
          ? "destructive"
          : "outline";
  const label =
    status === "pending" ? "Pending" : status.replaceAll("_", " ");
  return <Badge variant={variant}>{label}</Badge>;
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

function createFixtureSeedColumns(options: {
  showQuantityColumn: boolean;
  allSearchableSelected: boolean;
  onToggleSelectAllSearchable: (checked: boolean) => void;
  selectedFixtureIds: Set<string>;
  onToggleFixtureSelection: (fixtureId: string, checked: boolean) => void;
  specFindResults: SpecFindResult[];
  searchResults: ResolvedFixture[];
  runningSpecFindFixtureIds: Set<string>;
  queuedSpecFindFixtureIds: string[];
}): ColumnDef<FixtureSeed>[] {
  const columns: ColumnDef<FixtureSeed>[] = [
    {
      id: "select",
      header: () => (
        <Checkbox
          checked={options.allSearchableSelected}
          onCheckedChange={(checked) => options.onToggleSelectAllSearchable(checked === true)}
          aria-label="Select all searchable fixtures"
        />
      ),
      cell: ({ row }) => {
        const searchable = isFixtureSearchable(row.original);
        return (
          <div onClick={(event) => event.stopPropagation()}>
            <Checkbox
              checked={options.selectedFixtureIds.has(row.original.fixtureId)}
              disabled={!searchable}
              onCheckedChange={(checked) =>
                options.onToggleFixtureSelection(row.original.fixtureId, checked === true)
              }
              aria-label={`Select ${row.original.tag || row.original.fixtureId}`}
            />
          </div>
        );
      },
      enableSorting: false,
      enableHiding: false,
      meta: { headClassName: "w-[40px]", cellClassName: "w-[40px]" },
    },
    {
      accessorKey: "tag",
      header: "Tag",
      cell: ({ row }) => <span className="font-medium">{row.original.tag || "-"}</span>,
      meta: { headClassName: "w-[90px]" },
    },
    {
      id: "manufacturer",
      header: "Manufacturer",
      cell: ({ row }) => (
        <span className="block max-w-[220px] truncate">{row.original.manufacturerRaw || "-"}</span>
      ),
    },
    {
      id: "modelNumber",
      header: "Model",
      cell: ({ row }) => (
        <span className="block max-w-[340px] truncate">
          {row.original.modelNumberRaw || "-"}
        </span>
      ),
    },
  ];

  if (options.showQuantityColumn) {
    columns.push({
      id: "quantity",
      header: "Qty",
      cell: ({ row }) => row.original.quantity ?? "-",
      meta: { headClassName: "w-[90px]" },
    });
  }

  columns.push(
    {
      id: "specSheet",
      header: () => <div className="text-center">Spec Sheet</div>,
      cell: ({ row }) => {
        const specFind = options.specFindResults.find(
          (result) => result.fixtureId === row.original.fixtureId
        );
        return (
          <div className="flex justify-center" onClick={(event) => event.stopPropagation()}>
            <SpecFindStatusCell
              result={specFind}
              isRunning={options.runningSpecFindFixtureIds.has(row.original.fixtureId)}
              isQueued={options.queuedSpecFindFixtureIds.includes(row.original.fixtureId)}
            />
          </div>
        );
      },
      enableSorting: false,
      meta: { headClassName: "w-[110px] text-center", cellClassName: "h-10 px-2 py-0" },
    },
    {
      id: "modelStatus",
      header: () => <div className="text-center">Model</div>,
      cell: ({ row }) => {
        const modelResult = options.searchResults.find(
          (result) => result.fixtureId === row.original.fixtureId
        );
        return (
          <div className="flex justify-center">
            <PhaseStatusBadge status={modelResult?.status ?? "pending"} />
          </div>
        );
      },
      enableSorting: false,
      meta: { headClassName: "w-[110px] text-center" },
    }
  );

  return columns;
}

export function FixtureSeedsTable(props: FixtureSeedsTableProps) {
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
    onToggleSelectAllSearchable,
    searchableCount,
    onSelect,
    specFindResults,
    searchResults,
    runningSpecFindFixtureIds,
    queuedSpecFindFixtureIds,
    columnVisibility,
    onColumnVisibilityChange,
  } = props;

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

  const showQuantityColumn = fixtures.some((fixture) => fixture.quantity != null);
  const allSearchableSelected =
    searchableCount > 0 &&
    fixtures
      .filter((fixture) => isFixtureSearchable(fixture))
      .every((fixture) => selectedFixtureIds.has(fixture.fixtureId));

  const columns = React.useMemo(
    () =>
      createFixtureSeedColumns({
        showQuantityColumn,
        allSearchableSelected,
        onToggleSelectAllSearchable,
        selectedFixtureIds,
        onToggleFixtureSelection,
        specFindResults,
        searchResults,
        runningSpecFindFixtureIds,
        queuedSpecFindFixtureIds,
      }),
    [
      showQuantityColumn,
      allSearchableSelected,
      onToggleSelectAllSearchable,
      selectedFixtureIds,
      onToggleFixtureSelection,
      specFindResults,
      searchResults,
      runningSpecFindFixtureIds,
      queuedSpecFindFixtureIds,
    ]
  );

  return (
    <DataTable
      className="rounded-none border-0 shadow-none"
      columns={columns}
      data={fixtures}
      stickyHeader
      selectedRowId={selectedFixtureId}
      getRowId={(fixture) => fixture.fixtureId}
      onRowClick={(fixture) => onSelect(fixture.fixtureId)}
      columnVisibility={columnVisibility}
      onColumnVisibilityChange={onColumnVisibilityChange}
    />
  );
}
