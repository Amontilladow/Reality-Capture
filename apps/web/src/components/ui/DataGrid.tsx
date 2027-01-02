import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type ColumnSizingState, type Row, type SortingState, type VisibilityState,
} from '@tanstack/react-table';
import { Listbox } from './Listbox';
import { RegisterList } from './Register';
import { SearchIcon } from './icons';
import { compareValues, toCsv, type GridValue } from '../../lib/data-grid';

export type { GridValue };

// One data grid for every register (drawings, RFIs, submittals,
// transmittals): sort by any column, search the rows on screen, show or
// hide columns, drag a column edge to resize it, switch row density and
// export what is shown to CSV. The header stays in view while the rows
// scroll, and the first column stays pinned while the rest scroll sideways.
//
// Built on TanStack Table (headless) so it sits on the app's own React 18
// and Tailwind tokens. BoardUI's data grid was the reference for what a
// register grid should offer; none of its code is used.
//
// Phones keep the register rows (one dense row per record, user test
// 19 Dec 2026). The grid still sorts and searches them there, through a
// Sort picker in the toolbar, since a phone has no column headers to tap.
//
// Lists stay paged on the server; the grid sorts and searches the page it
// was given. The page's own filters (status, discipline...) keep searching
// the whole register.

export interface DataGridColumn<T> {
  id: string;
  header: string;
  /** The plain value used to sort, search and export this column. */
  value?: (row: T) => GridValue;
  /** What the cell shows; the plain value when left out. */
  cell?: (row: T) => ReactNode;
  /** Starting width in pixels (the person can drag it wider or narrower). */
  size?: number;
  minSize?: number;
  /** Defaults to true when the column has a value. */
  sortable?: boolean;
  /** False keeps the column on screen (the number and the title). */
  hideable?: boolean;
  /** Starts hidden; the person can turn it on under Columns. */
  defaultHidden?: boolean;
  /** The cell holds its own controls: a tap there doesn't open the row. */
  interactive?: boolean;
  /** Extra classes for the cell. */
  className?: string;
  /** Right-aligns numbers. */
  align?: 'left' | 'right';
}

export interface DataGridSelection {
  selectedIds: Set<string>;
  onChange: (next: Set<string>) => void;
}

type Density = 'compact' | 'comfortable';

interface SavedView {
  visibility?: VisibilityState;
  sizing?: ColumnSizingState;
  sorting?: SortingState;
  density?: Density;
}

const SELECT_ID = '__select';
const SELECT_WIDTH = 48;

function storageKey(id: string) {
  return `m4os.grid.${id}.v1`;
}
function readView(id: string): SavedView {
  try {
    const raw = localStorage.getItem(storageKey(id));
    return raw ? (JSON.parse(raw) as SavedView) : {};
  } catch {
    return {};
  }
}
function writeView(id: string, view: SavedView) {
  try { localStorage.setItem(storageKey(id), JSON.stringify(view)); } catch { /* storage unavailable: the view just is not remembered */ }
}

function downloadCsv(fileName: string, csv: string) {
  // A byte-order mark, so Excel reads Arabic and other non-Latin text as UTF-8.
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function DataGrid<T>({
  id, label, rows, columns, getRowId, onRowClick, rowFlagged, selection, mobileRow,
  exportFileName, exportable = true, emptyMessage, toolbarEnd, search, searchPlaceholder = 'Search these rows…',
}: {
  /** Names the grid's saved view (columns, widths, sort, density) on this device. */
  id: string;
  /** Accessible name of the table, e.g. "RFIs". */
  label: string;
  rows: T[];
  columns: DataGridColumn<T>[];
  getRowId: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Marks a row (overdue, cost or time impact) with a warning edge. */
  rowFlagged?: (row: T) => boolean;
  /** Turns on the checkbox column; the page keeps the chosen ids. */
  selection?: DataGridSelection;
  /** A phone row (a RegisterRow) for one record, with its selection state. */
  mobileRow?: (row: T, ctx: { selected: boolean; toggle: () => void }) => ReactNode;
  /** File name for Export CSV, without the date or extension. */
  exportFileName?: string;
  /** False hides Export CSV (a page with its own full-register export). */
  exportable?: boolean;
  emptyMessage?: ReactNode;
  /** Counts or notes shown at the end of the toolbar. */
  toolbarEnd?: ReactNode;
  /** A search the page runs on the server instead (the whole register). */
  search?: { value: string; onChange: (value: string) => void; placeholder?: string };
  searchPlaceholder?: string;
}) {
  const saved = useMemo(() => readView(id), [id]);
  const [sorting, setSorting] = useState<SortingState>(saved.sorting ?? []);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(() => {
    const defaults: VisibilityState = {};
    for (const c of columns) if (c.defaultHidden) defaults[c.id] = false;
    return { ...defaults, ...(saved.visibility ?? {}) };
  });
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>(saved.sizing ?? {});
  const [density, setDensity] = useState<Density>(saved.density ?? 'compact');
  const [globalFilter, setGlobalFilter] = useState('');

  useEffect(() => {
    writeView(id, { sorting, visibility: columnVisibility, sizing: columnSizing, density });
  }, [id, sorting, columnVisibility, columnSizing, density]);

  const byId = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);

  const columnDefs = useMemo<ColumnDef<T>[]>(() => {
    const defs: ColumnDef<T>[] = columns.map((c) => ({
      id: c.id,
      header: c.header,
      // Empty values read as undefined, so sortUndefined keeps them at the
      // bottom whichever way the column sorts.
      accessorFn: c.value ? (row: T) => { const v = c.value!(row); return v === '' || v === null ? undefined : v; } : undefined,
      cell: ({ row }) => {
        if (c.cell) return c.cell(row.original);
        const v = c.value?.(row.original);
        return v === '' || v === null || v === undefined ? '—' : v;
      },
      size: c.size ?? 160,
      minSize: c.minSize ?? 72,
      enableSorting: c.sortable ?? Boolean(c.value),
      enableHiding: c.hideable ?? true,
      enableGlobalFilter: Boolean(c.value),
      sortingFn: (a, b, colId) => compareValues(a.getValue(colId) as GridValue, b.getValue(colId) as GridValue),
      sortUndefined: 'last',
    }));
    if (selection) {
      defs.unshift({ id: SELECT_ID, header: '', size: SELECT_WIDTH, minSize: SELECT_WIDTH, maxSize: SELECT_WIDTH, enableSorting: false, enableHiding: false, enableResizing: false });
    }
    return defs;
  }, [columns, selection]);

  const table = useReactTable({
    data: rows,
    columns: columnDefs,
    getRowId: (row) => getRowId(row),
    state: { sorting, columnVisibility, columnSizing, globalFilter: search ? '' : globalFilter },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onColumnSizingChange: setColumnSizing,
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: (row, columnId, filterValue: string) => {
      const v = row.getValue(columnId);
      return v !== null && v !== undefined && String(v).toLowerCase().includes(filterValue.trim().toLowerCase());
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    columnResizeMode: 'onChange',
    enableSortingRemoval: true,
    // First click sorts A to Z (or low to high), second Z to A, third clears.
    sortDescFirst: false,
  });

  const shownRows = table.getRowModel().rows;
  const selectedIds = selection?.selectedIds ?? new Set<string>();
  const shownIds = shownRows.map((r) => r.id);
  const shownSelected = shownIds.filter((rid) => selectedIds.has(rid)).length;
  const allShownSelected = shownIds.length > 0 && shownSelected === shownIds.length;

  function toggleRow(rid: string) {
    if (!selection) return;
    const next = new Set(selection.selectedIds);
    if (next.has(rid)) next.delete(rid); else next.add(rid);
    selection.onChange(next);
  }
  function toggleAllShown() {
    if (!selection) return;
    const next = new Set(selection.selectedIds);
    if (allShownSelected) for (const rid of shownIds) next.delete(rid);
    else for (const rid of shownIds) next.add(rid);
    selection.onChange(next);
  }

  function exportCsv() {
    const cols = table.getVisibleLeafColumns().filter((c) => c.id !== SELECT_ID && byId.get(c.id)?.value);
    const source = shownSelected > 0 ? shownRows.filter((r) => selectedIds.has(r.id)) : shownRows;
    const csv = toCsv(
      cols.map((c) => byId.get(c.id)!.header),
      source.map((r) => cols.map((c) => byId.get(c.id)!.value!(r.original))),
    );
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(`${(exportFileName ?? id).replace(/[^a-z0-9-]+/gi, '-')}-${date}.csv`, csv);
  }

  const sortableColumns = columns.filter((c) => c.sortable ?? Boolean(c.value));
  const activeSort = sorting[0];
  const filtered = !search && globalFilter.trim() !== '';
  const cellPad = density === 'compact' ? 'py-2' : 'py-4';

  // The pinned columns: the checkbox (if any) and the first data column.
  const firstDataColumnId = table.getVisibleLeafColumns().find((c) => c.id !== SELECT_ID)?.id;
  function pinStyle(colId: string) {
    if (colId === SELECT_ID) return { left: 0 };
    if (colId === firstDataColumnId) return { left: selection ? SELECT_WIDTH : 0 };
    return undefined;
  }
  const isPinned = (colId: string) => colId === SELECT_ID || colId === firstDataColumnId;

  function rowKeyDown(e: KeyboardEvent<HTMLTableRowElement>, row: Row<T>) {
    if (e.target !== e.currentTarget || !onRowClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onRowClick(row.original);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap" role="toolbar" aria-label={`${label} view`}>
        <label className="relative flex-1 min-w-48">
          <span className="sr-only">{search ? (search.placeholder ?? 'Search') : `Search ${label}`}</span>
          <SearchIcon aria-hidden="true" className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-ink-500 pointer-events-none" />
          <input
            type="search"
            value={search ? search.value : globalFilter}
            onChange={(e) => (search ? search.onChange(e.target.value) : setGlobalFilter(e.target.value))}
            placeholder={search?.placeholder ?? searchPlaceholder}
            className="field-input !pl-10"
          />
        </label>

        {sortableColumns.length > 0 && (
          <div className="flex items-center gap-2 md:hidden">
            <Listbox
              aria-label="Sort by"
              className="field-input w-auto"
              value={activeSort?.id ?? ''}
              onChange={(e) => setSorting(e.target.value ? [{ id: e.target.value, desc: activeSort?.desc ?? false }] : [])}
            >
              <option value="">Sort: default</option>
              {sortableColumns.map((c) => <option key={c.id} value={c.id}>{`Sort: ${c.header}`}</option>)}
            </Listbox>
            {activeSort && (
              <button
                type="button"
                className="btn-secondary !px-4"
                onClick={() => setSorting([{ id: activeSort.id, desc: !activeSort.desc }])}
                aria-label={activeSort.desc ? 'Sorted descending, switch to ascending' : 'Sorted ascending, switch to descending'}
              >
                <span aria-hidden="true">{activeSort.desc ? '↓' : '↑'}</span>
              </button>
            )}
          </div>
        )}

        <div className="hidden md:flex items-center gap-2">
          <button
            type="button"
            className="btn-secondary"
            aria-pressed={density === 'comfortable'}
            onClick={() => setDensity(density === 'compact' ? 'comfortable' : 'compact')}
            title="Switch between compact and roomy rows"
          >
            {density === 'compact' ? 'Roomy rows' : 'Compact rows'}
          </button>
          <ColumnsPicker table={table} byId={byId} />
        </div>

        {exportable && (
          <button type="button" className="btn-secondary" onClick={exportCsv} disabled={shownRows.length === 0} title="Download the rows shown here as a CSV file for Excel">
            {shownSelected > 0 ? `Export ${shownSelected} selected` : 'Export CSV'}
          </button>
        )}

        {toolbarEnd && <div className="ml-auto">{toolbarEnd}</div>}
      </div>

      {filtered && (
        <p className="text-xs text-ink-500" aria-live="polite">
          {shownRows.length} of {rows.length} rows on this page match
        </p>
      )}

      {shownRows.length === 0 ? (
        <div className="panel p-8 text-center text-sm text-ink-500">
          {filtered ? 'No rows on this page match your search.' : (emptyMessage ?? 'Nothing to show yet.')}
        </div>
      ) : (
        <>
          {/* Phones: the register rows, in the grid's sort and search order. */}
          {mobileRow && (
            <div className="md:hidden">
              <RegisterList label={label}>
                {shownRows.map((r) => (
                  <Fragment key={r.id}>{mobileRow(r.original, { selected: selectedIds.has(r.id), toggle: () => toggleRow(r.id) })}</Fragment>
                ))}
              </RegisterList>
            </div>
          )}

          <div className={`data-grid panel overflow-hidden ${mobileRow ? 'hidden md:block' : ''}`}>
            <div className="overflow-auto max-h-[70vh]" tabIndex={0} role="region" aria-label={`${label} table`}>
              <table aria-label={label} className="text-sm table-fixed border-separate border-spacing-0" style={{ width: Math.max(table.getTotalSize(), 0), minWidth: '100%' }}>
                <colgroup>
                  {table.getVisibleLeafColumns().map((c) => <col key={c.id} style={{ width: c.getSize() }} />)}
                </colgroup>
                <thead>
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      {hg.headers.map((h) => {
                        const sortDir = h.column.getIsSorted();
                        const col = byId.get(h.column.id);
                        return (
                          <th
                            key={h.id}
                            scope="col"
                            aria-sort={sortDir === 'asc' ? 'ascending' : sortDir === 'desc' ? 'descending' : h.column.getCanSort() ? 'none' : undefined}
                            className={`grid-th relative px-4 py-2 text-xs text-ink-500 font-medium border-b border-base-600 ${col?.align === 'right' ? 'text-right' : 'text-left'} ${isPinned(h.column.id) ? 'grid-pin z-20' : 'z-10'}`}
                            style={pinStyle(h.column.id)}
                          >
                            {h.column.id === SELECT_ID ? (
                              <SelectAllBox
                                checked={allShownSelected}
                                indeterminate={shownSelected > 0 && !allShownSelected}
                                onChange={toggleAllShown}
                                disabled={shownIds.length === 0}
                              />
                            ) : h.column.getCanSort() ? (
                              <button
                                type="button"
                                onClick={h.column.getToggleSortingHandler()}
                                className={`inline-flex items-center gap-2 max-w-full hover:text-ink-100 ${sortDir ? 'text-ink-100' : ''}`}
                                title={sortDir === 'asc' ? 'Sorted A to Z. Click for Z to A' : sortDir === 'desc' ? 'Sorted Z to A. Click to clear' : 'Click to sort'}
                              >
                                <span className="truncate">{flexRender(h.column.columnDef.header, h.getContext())}</span>
                                <SortArrow dir={sortDir} />
                              </button>
                            ) : (
                              <span className="truncate block">{flexRender(h.column.columnDef.header, h.getContext())}</span>
                            )}
                            {h.column.getCanResize() && (
                              <ResizeHandle
                                header={col?.header ?? h.column.id}
                                width={h.column.getSize()}
                                resizing={h.column.getIsResizing()}
                                onPointerStart={h.getResizeHandler()}
                                onReset={() => h.column.resetSize()}
                                onStep={(delta) => setColumnSizing((s) => ({ ...s, [h.column.id]: Math.max(h.column.columnDef.minSize ?? 72, h.column.getSize() + delta) }))}
                              />
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {shownRows.map((r) => {
                    const flagged = rowFlagged?.(r.original) ?? false;
                    const selected = selectedIds.has(r.id);
                    return (
                      <tr
                        key={r.id}
                        onClick={onRowClick ? () => onRowClick(r.original) : undefined}
                        onKeyDown={(e) => rowKeyDown(e, r)}
                        tabIndex={onRowClick ? 0 : undefined}
                        className={`grid-row ${onRowClick ? 'cursor-pointer' : ''} ${flagged ? 'is-flagged' : ''} ${selected ? 'is-selected' : ''}`}
                      >
                        {r.getVisibleCells().map((cell) => {
                          const colId = cell.column.id;
                          const col = byId.get(colId);
                          const stop = colId === SELECT_ID || col?.interactive;
                          return (
                            <td
                              key={cell.id}
                              onClick={stop ? (e) => e.stopPropagation() : undefined}
                              className={`px-4 ${cellPad} align-middle border-b border-base-700/60 break-words ${stop ? '' : 'overflow-hidden'} ${col?.align === 'right' ? 'text-right tabular-nums' : ''} ${isPinned(colId) ? 'grid-pin' : ''} ${col?.className ?? ''}`}
                              style={pinStyle(colId)}
                            >
                              {colId === SELECT_ID ? (
                                <input type="checkbox" checked={selected} onChange={() => toggleRow(r.id)} aria-label={`Select row ${r.index + 1}`} />
                              ) : (
                                flexRender(cell.column.columnDef.cell, cell.getContext())
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function SortArrow({ dir }: { dir: false | 'asc' | 'desc' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 12 12" className={`w-3 h-3 shrink-0 ${dir ? 'text-blueprint' : 'opacity-40'}`} fill="currentColor">
      {dir !== 'desc' && <path d="M6 2 9.5 6h-7z" />}
      {dir !== 'asc' && <path d="M6 10 2.5 6h7z" />}
    </svg>
  );
}

function SelectAllBox({ checked, indeterminate, onChange, disabled }: { checked: boolean; indeterminate: boolean; onChange: () => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={onChange} disabled={disabled} aria-label="Select all rows shown" />;
}

/** The drag handle on a column's right edge. Arrow keys resize it from the
 * keyboard; a double click puts it back to its starting width. */
function ResizeHandle({ header, width, resizing, onPointerStart, onReset, onStep }: {
  header: string; width: number; resizing: boolean;
  onPointerStart: (e: unknown) => void; onReset: () => void; onStep: (delta: number) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${header} column`}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels`}
      aria-valuemin={0}
      aria-valuemax={Math.max(2000, width)}
      tabIndex={0}
      onMouseDown={onPointerStart}
      onTouchStart={onPointerStart}
      onDoubleClick={onReset}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); onStep(-16); }
        if (e.key === 'ArrowRight') { e.preventDefault(); onStep(16); }
      }}
      className={`grid-resize absolute top-0 right-0 h-full w-2 cursor-col-resize touch-none select-none ${resizing ? 'is-resizing' : ''}`}
    />
  );
}

/** The Columns button: a short list of checkboxes, one per column that can
 * be hidden, and a way back to the starting columns. */
function ColumnsPicker<T>({ table, byId }: { table: ReturnType<typeof useReactTable<T>>; byId: Map<string, DataGridColumn<T>> }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const hideable = table.getAllLeafColumns().filter((c) => c.getCanHide());

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        wrapRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (hideable.length === 0) return null;
  const hiddenCount = hideable.filter((c) => !c.getIsVisible()).length;

  return (
    <div ref={wrapRef} className="relative">
      <button type="button" className="btn-secondary" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        Columns{hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ''} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div id={panelId} role="group" aria-label="Show or hide columns" className="absolute right-0 top-full mt-2 z-30 w-64 panel !bg-base-800 shadow-lg p-2 max-h-[60vh] overflow-auto">
          {hideable.map((c) => (
            <label key={c.id} className="flex items-center gap-2 px-2 py-2 rounded-lg text-sm text-ink-100 hover:bg-base-700 cursor-pointer">
              <input type="checkbox" checked={c.getIsVisible()} onChange={c.getToggleVisibilityHandler()} />
              {byId.get(c.id)?.header ?? c.id}
            </label>
          ))}
          <div className="border-t border-base-600 mt-2 pt-2">
            <button
              type="button"
              className="btn-ghost w-full !justify-start"
              onClick={() => {
                const defaults: VisibilityState = {};
                for (const [cid, def] of byId) if (def.defaultHidden) defaults[cid] = false;
                table.setColumnVisibility(defaults);
                table.resetColumnSizing(true);
              }}
            >
              Reset columns
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
