import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { downloadCsv, toCsv } from '../lib/csv';

interface Props<T> {
  rows: T[];
  // Optional `meta: { title }` becomes the header tooltip.
  // Column ids come from `id` or `accessorKey`; `header` must be a string so it doubles as the CSV header.
  columns: ColumnDef<T, any>[];
  csvName: string;
  empty: string;
  onRowClick?: (row: T) => void;
}

export function DataTable<T>({ rows, columns, csvName, empty, onRowClick }: Props<T>) {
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
    <div>
      <button onClick={exportCsv} disabled={rows.length === 0}>Ekspor CSV</button>
      {rows.length === 0 ? <p className="muted">{empty}</p> : (
        <table>
          <thead>
            {table.getHeaderGroups().map((g) => (
              <tr key={g.id}>
                {g.headers.map((h) => <th key={h.id} title={(h.column.columnDef.meta as { title?: string } | undefined)?.title}>{flexRender(h.column.columnDef.header, h.getContext())}</th>)}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((r) => (
              <tr key={r.id} onClick={onRowClick ? () => onRowClick(r.original) : undefined}
                style={onRowClick ? { cursor: 'pointer' } : undefined}>
                {r.getVisibleCells().map((c) => <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
