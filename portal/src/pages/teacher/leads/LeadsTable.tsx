// The table (decision 6): sortable columns, a checkbox per row for bulk changes (decision S18), and a click on a name opens the lead.
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type RowSelectionState, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { ago, dateTime } from '@/lib/format';
import { STATUSES, sourceOf, type Lead } from '@/lib/leads';
import { S } from '@/lib/strings';
import { StatusBadge } from './StatusBadge';

const C = S.leads.columns;

export function LeadsTable({ leads, selection, onSelection, onOpen }: {
  leads: Lead[]; selection: RowSelectionState; onSelection: (next: RowSelectionState) => void; onOpen: (id: string) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([{ id: 'created_at', desc: true }]);
  const columns = useMemo<ColumnDef<Lead>[]>(() => [
    {
      id: 'select',
      enableSorting: false,
      header: ({ table }) => (
        <Checkbox aria-label={C.selectAll} checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? 'indeterminate' : false}
          onCheckedChange={(v) => table.toggleAllRowsSelected(!!v)} />
      ),
      cell: ({ row }) => <Checkbox aria-label={`${C.select} ${row.original.name}`} checked={row.getIsSelected()} onCheckedChange={(v) => row.toggleSelected(!!v)} />,
    },
    { accessorKey: 'created_at', header: C.when, cell: ({ row }) => <span className="whitespace-nowrap text-muted" title={dateTime(row.original.created_at)}>{ago(row.original.created_at)}</span> },
    {
      accessorKey: 'name', header: C.name,
      cell: ({ row }) => (
        <button type="button" className="cursor-pointer text-left font-medium hover:underline" onClick={() => onOpen(row.original.id)}>
          {row.original.name}
          {(row.original.tags ?? []).length ? <span className="ml-2 text-xs font-normal text-muted">{row.original.tags!.map((t) => `#${t}`).join(' ')}</span> : null}
        </button>
      ),
    },
    { accessorKey: 'slug', header: C.site },
    { id: 'contact', header: C.contact, accessorFn: (l) => l.phone || l.email || '', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.phone || row.original.email}</span> },
    { id: 'interests', header: C.interests, accessorFn: (l) => (l.interests ?? []).join(', ') },
    { id: 'source', header: C.source, accessorFn: sourceOf, cell: ({ getValue }) => <span className="text-muted">{String(getValue())}</span> },
    { accessorKey: 'status', header: C.status, sortingFn: (a, b) => STATUSES.indexOf(a.original.status) - STATUSES.indexOf(b.original.status), cell: ({ row }) => <StatusBadge status={row.original.status} /> },
  ], [onOpen]);

  const table = useReactTable({
    data: leads, columns, getRowId: (l) => l.id,
    state: { sorting, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: (u) => onSelection(typeof u === 'function' ? u(selection) : u),
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-surface-2/70 text-left text-xs text-muted">
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id}>
              {g.headers.map((h) => {
                const sorted = h.column.getIsSorted();
                return (
                  <th key={h.id} scope="col" className="whitespace-nowrap px-3 py-2 font-medium" aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {h.column.getCanSort() ? (
                      <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-fg" onClick={h.column.getToggleSortingHandler()}>
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {sorted === 'asc' ? <ArrowUp className="size-3" /> : sorted === 'desc' ? <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-50" />}
                      </button>
                    ) : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((r) => (
            <tr key={r.id} className="border-t border-border hover:bg-surface-2/50 data-[selected=true]:bg-soft" data-selected={r.getIsSelected()}>
              {r.getVisibleCells().map((c) => <td key={c.id} className="px-3 py-2 align-middle">{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
