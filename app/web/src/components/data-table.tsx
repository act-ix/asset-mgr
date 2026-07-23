import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
} from '@tanstack/react-table';
import { cn } from '@/lib/utils';

/**
 * Shared DataTable (D§11.4, TanStack Table): server-driven sort and
 * pagination — the table renders state owned by the page, which serializes
 * it to URL query params (FR-137). Optional row multi-select feeds the
 * bulk-actions bar (FR-112 #2).
 */
export interface SortState {
  column: string;
  direction: 'asc' | 'desc';
}

export interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  getRowId: (row: T) => string;
  sort?: SortState;
  onSortChange?: (sort: SortState) => void;
  /** Column ids allowed for sorting (the server whitelist, D§6.1). */
  sortableColumns?: readonly string[];
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: (state: RowSelectionState) => void;
  emptyMessage?: string;
  isLoading?: boolean;
}

export function DataTable<T>({
  columns,
  data,
  getRowId,
  sort,
  onSortChange,
  sortableColumns = [],
  rowSelection,
  onRowSelectionChange,
  emptyMessage = 'No results.',
  isLoading = false,
}: DataTableProps<T>) {
  const table = useReactTable({
    data,
    columns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    state: { rowSelection: rowSelection ?? {} },
    enableRowSelection: Boolean(onRowSelectionChange),
    onRowSelectionChange: (updater) => {
      if (!onRowSelectionChange) return;
      onRowSelectionChange(typeof updater === 'function' ? updater(rowSelection ?? {}) : updater);
    },
  });

  const toggleSort = (columnId: string): void => {
    if (!onSortChange || !sortableColumns.includes(columnId)) return;
    const direction = sort?.column === columnId && sort.direction === 'asc' ? 'desc' : 'asc';
    onSortChange({ column: columnId, direction });
  };

  return (
    <div className="overflow-x-auto rounded-lg border border-border-token bg-surface">
      <table className="w-full text-left text-sm">
        {/* Header text uses the full text token: muted-on-raised is ~4.3:1
            in the light palette, just under WCAG AA (NFR-211, P8-07). */}
        <thead className="border-b border-border-token bg-surface-raised text-xs uppercase tracking-wide text-text">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                const sortable = sortableColumns.includes(header.column.id);
                const active = sort?.column === header.column.id;
                return (
                  <th key={header.id} scope="col" className="px-3 py-2 font-medium">
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(header.column.id)}
                        aria-sort={
                          active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'
                        }
                        className={cn(
                          'inline-flex items-center gap-1 uppercase tracking-wide hover:text-text',
                          active && 'text-text',
                        )}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        <span aria-hidden="true">
                          {active ? (sort.direction === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-border-token text-text">
          {table.getRowModel().rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-3 py-8 text-center text-text-muted">
                {isLoading ? 'Loading…' : emptyMessage}
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                data-state={row.getIsSelected() ? 'selected' : undefined}
                className={cn(
                  'hover:bg-surface-raised',
                  row.getIsSelected() && 'bg-surface-raised',
                )}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-3 py-2">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Pagination footer shared by list pages (D§11.4). */
export function TablePagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between text-sm text-text-muted"
    >
      <span>
        {totalItems === 0
          ? 'No items'
          : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, totalItems)} of ${totalItems}`}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="rounded-md border border-border-token px-3 py-1 hover:bg-surface-raised disabled:opacity-40"
        >
          Previous
        </button>
        <span>
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          className="rounded-md border border-border-token px-3 py-1 hover:bg-surface-raised disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </nav>
  );
}
