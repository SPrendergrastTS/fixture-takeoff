"use client";

/* eslint-disable react-hooks/refs, react-hooks/incompatible-library -- dnd-kit and TanStack Table expose ref callbacks/listeners and non-memoizable table APIs by design; this wrapper opts out of React Compiler memoization at those integration points. */

import * as React from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type Column,
  type ColumnDef,
  type OnChangeFn,
  type Row,
  type VisibilityState,
} from "@tanstack/react-table";
import { GripVerticalIcon } from "lucide-react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

const ROW_REORDER_COLUMN_ID = "__row_reorder";
const EMPTY_COLUMN_IDS: string[] = [];

type ColumnMeta = {
  headClassName?: string;
  cellClassName?: string;
  lockedWidth?: number;
};

type DataTableProps<TData, TValue> = {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  className?: string;
  tableClassName?: string;
  headerCellClassName?: string;
  bodyCellClassName?: string;
  fillHeight?: boolean;
  stickyHeader?: boolean;
  selectedRowId?: string | null;
  highlightSelectedRow?: boolean;
  getRowId?: (row: TData) => string;
  getRowAriaExpanded?: (row: TData) => boolean | undefined;
  onRowClick?: (row: TData) => void;
  renderRowDetails?: (row: TData) => React.ReactNode;
  rowDetailsClassName?: string;
  renderSubRows?: (row: TData) => DataTableSubRow[];
  emptyMessage?: React.ReactNode;
  columnVisibility?: VisibilityState;
  onColumnVisibilityChange?: OnChangeFn<VisibilityState>;
  enableRowReorder?: boolean;
  showRowReorderColumn?: boolean;
  onRowOrderChange?: (rowOrder: string[]) => void;
  rowReorderLabel?: (row: TData) => string;
  getRowDropProps?: (row: TData) => DataTableRowDropProps | null;
  enableColumnReorder?: boolean;
  columnOrder?: string[];
  onColumnOrderChange?: (columnOrder: string[]) => void;
  lockedColumnIds?: string[];
};

export type DataTableRowDropProps = {
  className?: string;
  onDragEnter?: React.DragEventHandler<HTMLTableRowElement>;
  onDragLeave?: React.DragEventHandler<HTMLTableRowElement>;
  onDragOver?: React.DragEventHandler<HTMLTableRowElement>;
  onDrop?: React.DragEventHandler<HTMLTableRowElement>;
};

export type DataTableSubRow = {
  id: string;
  className?: string;
  tabIndex?: number;
  onClick?: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLTableRowElement>;
  onDragEnter?: React.DragEventHandler<HTMLTableRowElement>;
  onDragLeave?: React.DragEventHandler<HTMLTableRowElement>;
  onDragOver?: React.DragEventHandler<HTMLTableRowElement>;
  onDrop?: React.DragEventHandler<HTMLTableRowElement>;
  cellClassName?: (columnId: string) => string | undefined;
  renderCell: (columnId: string) => React.ReactNode;
};

type RowDragContextValue = Pick<
  ReturnType<typeof useSortable>,
  "attributes" | "isDragging" | "listeners" | "setActivatorNodeRef"
>;

const RowDragContext = React.createContext<RowDragContextValue | null>(null);

function arraysEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function mergeOrder(
  preferredOrder: string[] | undefined,
  allIds: string[],
  pinnedStartIds: string[] = []
): string[] {
  const allIdSet = new Set(allIds);
  const pinned = pinnedStartIds.filter((id) => allIdSet.has(id));
  const pinnedSet = new Set(pinned);

  if (!preferredOrder?.length) {
    return [...pinned, ...allIds.filter((id) => !pinnedSet.has(id))];
  }

  const ordered = preferredOrder.filter((id) => allIdSet.has(id) && !pinnedSet.has(id));
  const orderedSet = new Set(ordered);
  const missing = allIds.filter((id) => !pinnedSet.has(id) && !orderedSet.has(id));
  return [...pinned, ...ordered, ...missing];
}

function columnDefId<TData, TValue>(
  column: ColumnDef<TData, TValue>,
  fallbackIndex: number
): string {
  if (column.id != null) return String(column.id);

  const accessorKey = (column as { accessorKey?: unknown }).accessorKey;
  if (accessorKey != null) return String(accessorKey);

  return String(fallbackIndex);
}

function pixelWidthFromClassName(className?: string): number | null {
  if (!className) return null;
  const explicit = className.match(/(?:^|\s)w-\[(\d+)px\]/);
  if (explicit?.[1]) return Number(explicit[1]);
  const minWidth = className.match(/(?:^|\s)min-w-\[(\d+)px\]/);
  return minWidth?.[1] ? Number(minWidth[1]) : null;
}

function lockedColumnWidth<TData, TValue>(column: Column<TData, TValue>): number {
  const meta = column.columnDef.meta as ColumnMeta | undefined;
  if (meta?.lockedWidth && Number.isFinite(meta.lockedWidth)) return meta.lockedWidth;
  return (
    pixelWidthFromClassName(meta?.cellClassName) ??
    pixelWidthFromClassName(meta?.headClassName) ??
    column.getSize()
  );
}

export function DataTableRowDragHandle({ label }: { label: string }) {
  "use no memo";

  const drag = React.useContext(RowDragContext);
  if (!drag) return null;

  return (
    <button
      ref={drag.setActivatorNodeRef}
      type="button"
      aria-label={label}
      title={label}
      className="inline-flex size-5 cursor-default items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onClick={(event) => event.stopPropagation()}
      {...drag.attributes}
      {...drag.listeners}
    >
      <GripVerticalIcon className="size-3" />
    </button>
  );
}

function SortableTableRow({
  children,
  className,
  onClick,
  ariaExpanded,
  rowId,
  selected,
  dropProps,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
  ariaExpanded?: boolean;
  rowId: string;
  selected: boolean;
  dropProps?: DataTableRowDropProps | null;
}) {
  "use no memo";

  const sortable = useSortable({ id: rowId });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
  };

  const dragContext = React.useMemo<RowDragContextValue>(
    () => ({
      attributes: sortable.attributes,
      isDragging: sortable.isDragging,
      listeners: sortable.listeners,
      setActivatorNodeRef: sortable.setActivatorNodeRef,
    }),
    [
      sortable.attributes,
      sortable.isDragging,
      sortable.listeners,
      sortable.setActivatorNodeRef,
    ]
  );

  return (
    <RowDragContext.Provider value={dragContext}>
      <TableRow
        ref={sortable.setNodeRef}
        data-state={selected ? "selected" : undefined}
        aria-expanded={ariaExpanded}
        className={cn(
          className,
          dropProps?.className,
          sortable.isDragging && "relative z-20 bg-muted shadow-sm"
        )}
        style={style}
        onClick={onClick}
        onDragEnter={dropProps?.onDragEnter}
        onDragLeave={dropProps?.onDragLeave}
        onDragOver={dropProps?.onDragOver}
        onDrop={dropProps?.onDrop}
      >
        {children}
      </TableRow>
    </RowDragContext.Provider>
  );
}

function SortableHeaderCell({
  children,
  className,
  draggable,
  header,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  draggable: boolean;
  header: { column: { id: string } };
  style?: React.CSSProperties;
}) {
  if (!draggable) {
    return (
      <TableHead className={className} style={style}>
        {children}
      </TableHead>
    );
  }

  return (
    <DraggableHeaderCell
      className={className}
      header={header}
      style={style}
    >
      {children}
    </DraggableHeaderCell>
  );
}

function DraggableHeaderCell({
  children,
  className,
  header,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  header: { column: { id: string } };
  style?: React.CSSProperties;
}) {
  "use no memo";

  const sortable = useSortable({
    id: header.column.id,
  });
  const dragStyle: React.CSSProperties = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  };

  return (
    <TableHead
      ref={sortable.setNodeRef}
      className={cn(className, sortable.isDragging && "relative z-20 bg-muted shadow-sm")}
      style={{ ...style, ...dragStyle }}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <button
          ref={sortable.setActivatorNodeRef}
          type="button"
          aria-label={`Drag ${header.column.id} column`}
          title="Drag column"
          className="mt-0.5 inline-flex size-5 shrink-0 cursor-default items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onClick={(event) => event.stopPropagation()}
          {...sortable.attributes}
          {...sortable.listeners}
        >
          <GripVerticalIcon className="size-3" />
        </button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </TableHead>
  );
}

export function DataTable<TData, TValue>({
  columns,
  data,
  className,
  tableClassName,
  headerCellClassName,
  bodyCellClassName,
  fillHeight = true,
  stickyHeader = false,
  selectedRowId,
  highlightSelectedRow = true,
  getRowId,
  getRowAriaExpanded,
  onRowClick,
  renderRowDetails,
  rowDetailsClassName,
  renderSubRows,
  emptyMessage = "No results.",
  columnVisibility,
  onColumnVisibilityChange,
  enableRowReorder = false,
  showRowReorderColumn = true,
  onRowOrderChange,
  rowReorderLabel,
  getRowDropProps,
  enableColumnReorder = false,
  columnOrder,
  onColumnOrderChange,
  lockedColumnIds = EMPTY_COLUMN_IDS,
}: DataTableProps<TData, TValue>) {
  "use no memo";

  const [dndReady, setDndReady] = React.useState(false);

  React.useEffect(() => {
    if (!enableColumnReorder && !enableRowReorder) {
      setDndReady(false);
      return;
    }
    if (typeof window === "undefined") return;

    let cancelled = false;
    const activate = () => {
      if (cancelled) return;
      React.startTransition(() => setDndReady(true));
    };
    setDndReady(false);

    if (window.requestIdleCallback) {
      const idleId = window.requestIdleCallback(activate, { timeout: 1000 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
      };
    }

    const timeoutId = window.setTimeout(activate, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [enableColumnReorder, enableRowReorder]);

  const rowDragColumn = React.useMemo<ColumnDef<TData, TValue>>(
    () => ({
      id: ROW_REORDER_COLUMN_ID,
      header: () => <span className="sr-only">Reorder rows</span>,
      cell: ({ row }) => (
        <DataTableRowDragHandle
          label={`Drag ${rowReorderLabel?.(row.original) ?? "row"}`}
        />
      ),
      enableHiding: false,
      enableSorting: false,
      meta: {
        cellClassName: "w-[24px] px-0.5 py-1",
        headClassName: "w-[24px] px-0.5 py-1",
      },
    }),
    [rowReorderLabel]
  );
  const rowReorderColumnEnabled = enableRowReorder && showRowReorderColumn;
  const tableColumns = React.useMemo(
    () => {
      if (!rowReorderColumnEnabled) return columns;

      const selectColumnIndex = columns.findIndex(
        (column, index) => columnDefId(column, index) === "select"
      );
      if (selectColumnIndex < 0) return [rowDragColumn, ...columns];

      return [
        ...columns.slice(0, selectColumnIndex + 1),
        rowDragColumn,
        ...columns.slice(selectColumnIndex + 1),
      ];
    },
    [columns, rowDragColumn, rowReorderColumnEnabled]
  );
  const allColumnIds = React.useMemo(
    () => tableColumns.map((column, index) => columnDefId(column, index)),
    [tableColumns]
  );
  const pinnedStartColumnIds = React.useMemo(() => {
    const pinned = [
      allColumnIds.includes("select") ? "select" : null,
      rowReorderColumnEnabled ? ROW_REORDER_COLUMN_ID : null,
      ...lockedColumnIds,
    ].filter((id): id is string => Boolean(id));

    return [...new Set(pinned)];
  }, [allColumnIds, lockedColumnIds, rowReorderColumnEnabled]);
  const effectiveColumnOrder = React.useMemo(
    () => mergeOrder(columnOrder, allColumnIds, pinnedStartColumnIds),
    [allColumnIds, columnOrder, pinnedStartColumnIds]
  );
  const table = useReactTable({
    data,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId,
    state: {
      ...(columnVisibility ? { columnVisibility } : {}),
      ...(enableColumnReorder || columnOrder ? { columnOrder: effectiveColumnOrder } : {}),
    },
    onColumnVisibilityChange,
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const rowIds = table.getRowModel().rows.map((row) => row.id);
  const lockedColumnIdSet = React.useMemo(
    () =>
      new Set([
        ...(rowReorderColumnEnabled ? [ROW_REORDER_COLUMN_ID] : []),
        ...lockedColumnIds,
      ]),
    [lockedColumnIds, rowReorderColumnEnabled]
  );
  const visibleLeafColumns = table.getVisibleLeafColumns();
  const lockedColumnOffsets = new Map<
    string,
    { left: number; last: boolean; width: number }
  >();
  let nextLockedLeft = 0;
  const visibleLockedColumns = visibleLeafColumns.filter((column) =>
    pinnedStartColumnIds.includes(column.id)
  );
  for (const [index, column] of visibleLockedColumns.entries()) {
    const width = lockedColumnWidth(column);
    lockedColumnOffsets.set(column.id, {
      left: nextLockedLeft,
      last: index === visibleLockedColumns.length - 1,
      width,
    });
    nextLockedLeft += width;
  }
  const draggableColumnIds = visibleLeafColumns
    .map((column) => column.id)
    .filter((columnId) => !lockedColumnIdSet.has(columnId));
  const canReorderColumns =
    dndReady && enableColumnReorder && draggableColumnIds.length > 0;
  const canReorderRows = dndReady && enableRowReorder && rowIds.length > 0;
  const handleRowDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      if (!onRowOrderChange || !event.over || event.active.id === event.over.id) return;

      const currentRowIds = table.getRowModel().rows.map((row) => row.id);
      const oldIndex = currentRowIds.indexOf(String(event.active.id));
      const newIndex = currentRowIds.indexOf(String(event.over.id));
      if (oldIndex < 0 || newIndex < 0) return;

      onRowOrderChange(arrayMove(currentRowIds, oldIndex, newIndex));
    },
    [onRowOrderChange, table]
  );
  const handleColumnDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      if (!onColumnOrderChange || !event.over || event.active.id === event.over.id) return;

      const activeId = String(event.active.id);
      const overId = String(event.over.id);
      const oldIndex = effectiveColumnOrder.indexOf(activeId);
      const newIndex = effectiveColumnOrder.indexOf(overId);
      if (oldIndex < 0 || newIndex < 0) return;

      const nextOrder = arrayMove(effectiveColumnOrder, oldIndex, newIndex);
      if (!arraysEqual(nextOrder, effectiveColumnOrder)) {
        onColumnOrderChange(nextOrder);
      }
    },
    [effectiveColumnOrder, onColumnOrderChange]
  );
  const handleDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      const activeId = String(event.active.id);
      const overId = event.over ? String(event.over.id) : null;
      if (!overId) return;

      if (rowIds.includes(activeId) && rowIds.includes(overId)) {
        handleRowDragEnd(event);
        return;
      }

      if (effectiveColumnOrder.includes(activeId) && effectiveColumnOrder.includes(overId)) {
        handleColumnDragEnd(event);
      }
    },
    [effectiveColumnOrder, handleColumnDragEnd, handleRowDragEnd, rowIds]
  );

  function lockedColumnClassName(
    columnId: string,
    header: boolean
  ): string | undefined {
    const lock = lockedColumnOffsets.get(columnId);
    if (!lock) return undefined;
    return cn(
      "sticky overflow-hidden bg-clip-padding",
      header ? "z-40" : "z-20 bg-background",
      lock.last && "border-r shadow-[2px_0_0_hsl(var(--border))]"
    );
  }

  function lockedColumnStyle(columnId: string): React.CSSProperties | undefined {
    const lock = lockedColumnOffsets.get(columnId);
    return lock
      ? {
          left: lock.left,
          maxWidth: lock.width,
          minWidth: lock.width,
          width: lock.width,
        }
      : undefined;
  }

  function columnWidthStyle(
    column: Column<TData, unknown>
  ): React.CSSProperties | undefined {
    const lockedStyle = lockedColumnStyle(column.id);
    if (lockedStyle) return lockedStyle;

    const meta = column.columnDef.meta as ColumnMeta | undefined;
    if (!meta?.lockedWidth || !Number.isFinite(meta.lockedWidth)) return undefined;

    return {
      maxWidth: meta.lockedWidth,
      minWidth: meta.lockedWidth,
      width: meta.lockedWidth,
    };
  }

  function renderHeader() {
    return (
      <TableHeader className={cn(stickyHeader && "sticky top-0 z-30 bg-background shadow-sm")}>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => {
              const meta = header.column.columnDef.meta as ColumnMeta | undefined;
              const draggable =
                canReorderColumns && !lockedColumnIdSet.has(header.column.id);
              return (
                <SortableHeaderCell
                  key={header.id}
                  header={header}
                  draggable={draggable}
                  className={cn(
                    headerCellClassName,
                    meta?.headClassName,
                    lockedColumnClassName(header.column.id, true)
                  )}
                  style={columnWidthStyle(header.column)}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </SortableHeaderCell>
              );
            })}
          </TableRow>
        ))}
      </TableHeader>
    );
  }

  function renderCells(row: Row<TData>) {
    return row.getVisibleCells().map((cell) => {
      const meta = cell.column.columnDef.meta as ColumnMeta | undefined;
      return (
        <TableCell
          key={cell.id}
          className={cn(
            bodyCellClassName,
            meta?.cellClassName,
            lockedColumnClassName(cell.column.id, false)
          )}
          style={columnWidthStyle(cell.column)}
        >
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </TableCell>
      );
    });
  }

  function renderSubRowCells(subRow: DataTableSubRow) {
    return visibleLeafColumns.map((column) => {
      const meta = column.columnDef.meta as ColumnMeta | undefined;
      return (
        <TableCell
          key={`${subRow.id}-${column.id}`}
          className={cn(
            bodyCellClassName,
            meta?.cellClassName,
            lockedColumnClassName(column.id, false),
            "align-middle",
            subRow.cellClassName?.(column.id)
          )}
          style={columnWidthStyle(column)}
        >
          {subRow.renderCell(column.id)}
        </TableCell>
      );
    });
  }

  function renderRowsAfter(row: Row<TData>) {
    const rowDetails = renderRowDetails?.(row.original);
    const subRows = renderSubRows?.(row.original) ?? [];

    return (
      <>
        {subRows.map((subRow) => (
          <TableRow
            key={`${row.id}-${subRow.id}`}
            className={subRow.className}
            tabIndex={subRow.tabIndex}
            onClick={subRow.onClick}
            onKeyDown={subRow.onKeyDown}
            onDragEnter={subRow.onDragEnter}
            onDragLeave={subRow.onDragLeave}
            onDragOver={subRow.onDragOver}
            onDrop={subRow.onDrop}
          >
            {renderSubRowCells(subRow)}
          </TableRow>
        ))}
        {rowDetails ? (
          <TableRow>
            <TableCell
              colSpan={visibleLeafColumns.length}
              className={cn(
                bodyCellClassName,
                "p-0 whitespace-normal",
                rowDetailsClassName
              )}
            >
              {rowDetails}
            </TableCell>
          </TableRow>
        ) : null}
      </>
    );
  }

  function renderBody() {
    return (
      <TableBody>
        {table.getRowModel().rows.length ? (
          table.getRowModel().rows.map((row) => {
            const rowId = getRowId?.(row.original);
            const selected = rowId != null && rowId === selectedRowId;
            const ariaExpanded = getRowAriaExpanded?.(row.original);
            const showSelectedFill = highlightSelectedRow && selected;
            const rowClassName = onRowClick ? "cursor-pointer" : undefined;
            const rowClick = onRowClick ? () => onRowClick(row.original) : undefined;
            const rowDropProps = getRowDropProps?.(row.original) ?? null;

            if (canReorderRows) {
              return (
                <React.Fragment key={row.id}>
                  <SortableTableRow
                    rowId={row.id}
                    selected={showSelectedFill}
                    ariaExpanded={ariaExpanded}
                    className={rowClassName}
                    onClick={rowClick}
                    dropProps={rowDropProps}
                  >
                    {renderCells(row)}
                  </SortableTableRow>
                  {renderRowsAfter(row)}
                </React.Fragment>
              );
            }

            return (
              <React.Fragment key={row.id}>
                <TableRow
                  data-state={showSelectedFill ? "selected" : undefined}
                  aria-expanded={ariaExpanded}
                  className={cn(rowClassName, rowDropProps?.className)}
                  onClick={rowClick}
                  onDragEnter={rowDropProps?.onDragEnter}
                  onDragLeave={rowDropProps?.onDragLeave}
                  onDragOver={rowDropProps?.onDragOver}
                  onDrop={rowDropProps?.onDrop}
                >
                  {renderCells(row)}
                </TableRow>
                {renderRowsAfter(row)}
              </React.Fragment>
            );
          })
        ) : (
          <TableRow>
            <TableCell
              colSpan={tableColumns.length}
              className={cn(bodyCellClassName, "h-24 text-center")}
            >
              {emptyMessage}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    );
  }

  const tableHeader =
    canReorderColumns ? (
      <SortableContext items={draggableColumnIds} strategy={horizontalListSortingStrategy}>
        {renderHeader()}
      </SortableContext>
    ) : (
      renderHeader()
    );
  const tableBody =
    canReorderRows ? (
      <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
        {renderBody()}
      </SortableContext>
    ) : (
      renderBody()
    );
  const tableMarkup = (
    <Table
      className={tableClassName}
      containerClassName={stickyHeader ? "overflow-visible" : undefined}
    >
      {tableHeader}
      {tableBody}
    </Table>
  );
  const tableContent =
    canReorderColumns || canReorderRows ? (
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        {tableMarkup}
      </DndContext>
    ) : (
      tableMarkup
    );

  return (
    <div className={cn("overflow-hidden rounded-md border", className)}>
      <div
        className={cn(
          "relative min-h-0 w-full",
          fillHeight || stickyHeader ? "h-full max-h-full" : "h-fit max-h-full",
          stickyHeader && "overflow-auto"
        )}
      >
        {tableContent}
      </div>
    </div>
  );
}
