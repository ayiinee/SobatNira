import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { ChevronRight, Download, Inbox } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { downloadCsv, toCsv } from '../lib/csv';
import { Button, EmptyState } from '../ui';
import './DataTable.css';

interface Props<T> {
  rows: T[];
  // Optional `meta: { title }` becomes the header tooltip.
  // Column ids come from `id` or `accessorKey`; `header` must be a string so it doubles as the CSV header.
  columns: ColumnDef<T, any>[];
  csvName: string;
  empty: string;
  onRowClick?: (row: T) => void;
  emptyIcon?: LucideIcon;
  highlightId?: (row: T) => boolean;
}

export function DataTable<T>({ rows, columns, csvName, empty, onRowClick, emptyIcon = Inbox, highlightId }: Props<T>) {
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() });
  const exportCsv = () => {
    const cols = table.getAllLeafColumns().map((c) => ({
      header: String(c.columnDef.header),
      // Export raw cell values (the accessor), not rendered JSX.
      value: (row: T) => (c.accessorFn ? c.accessorFn(row, 0) : ''),
    }));
    downloadCsv(csvName, toCsv(rows, cols));
  };
  return (
    <div className="dt">
      <div className="dt-bar">
        <Button variant="ghost" size="sm" icon={Download} onClick={exportCsv} disabled={rows.length === 0}>Ekspor CSV</Button>
      </div>
      {rows.length === 0 ? <EmptyState icon={emptyIcon} title={empty} /> : (
        <table>
          <thead>
            {table.getHeaderGroups().map((g) => (
              <tr key={g.id}>
                {g.headers.map((h) => <th key={h.id} title={(h.column.columnDef.meta as { title?: string } | undefined)?.title}>{flexRender(h.column.columnDef.header, h.getContext())}</th>)}
                {onRowClick && <th aria-hidden />}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((r) => (
              <tr key={r.id} className={highlightId?.(r.original) ? 'dt-hl' : undefined}
                onClick={onRowClick ? () => onRowClick(r.original) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(r.original); } : undefined}
                style={onRowClick ? { cursor: 'pointer' } : undefined}>
                {r.getVisibleCells().map((c) => <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}
                {onRowClick && <td className="dt-chev"><ChevronRight size={16} aria-hidden /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
