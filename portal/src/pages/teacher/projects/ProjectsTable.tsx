// The table view: sortable columns and a checkbox per row for bulk actions (decision S18). A name opens the project.
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type RowSelectionState, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { ago, dateTime, day } from '@/lib/format';
import { featuresOf, projectState } from '@/lib/projects';
import { href } from '@/lib/router';
import { S } from '@/lib/strings';
import type { Token } from '@/lib/teacher-data';
import { Features, StateBadge } from './parts';

const C = S.projects.columns;
const ORDER = ['ending', 'active', 'expired', 'offline', 'revoked'];

export function ProjectsTable({ rows, selection, onSelection, query }: { rows: Token[]; selection: RowSelectionState; onSelection: (s: RowSelectionState) => void; query?: Record<string, string> }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const columns = useMemo<ColumnDef<Token>[]>(() => [
    {
      id: 'select', enableSorting: false,
      header: ({ table }) => <Checkbox aria-label={C.selectAll} checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? 'indeterminate' : false} onCheckedChange={(v) => table.toggleAllRowsSelected(!!v)} />,
      cell: ({ row }) => <Checkbox aria-label={`${C.select} ${row.original.student_name || row.original.slug}`} checked={row.getIsSelected()} onCheckedChange={(v) => row.toggleSelected(!!v)} />,
    },
    {
      id: 'name', header: C.name, accessorFn: (t) => (t.student_name || t.slug).toLowerCase(),
      cell: ({ row }) => <a className="font-medium text-fg underline-offset-4 hover:underline" href={href(`/teacher/projects/${row.original.id}`, query)}>{row.original.student_name || row.original.slug}</a>,
    },
    { accessorKey: 'slug', header: C.site, cell: ({ row }) => <span className="text-muted">{row.original.slug}</span> },
    { id: 'status', header: C.status, accessorFn: (t) => ORDER.indexOf(projectState(t)), cell: ({ row }) => <StateBadge t={row.original} /> },
    { id: 'ends', header: C.ends, accessorFn: (t) => t.expires_at ?? 0, cell: ({ row }) => <span className="whitespace-nowrap">{day(row.original.expires_at)}</span> },
    {
      id: 'deploy', header: C.deploy, accessorFn: (t) => t.last_deploy_at ?? 0,
      cell: ({ row }) => <span className="whitespace-nowrap text-muted" title={dateTime(row.original.last_deploy_at)}>{row.original.last_deploy_at ? ago(row.original.last_deploy_at) : S.projects.neverDeployed}</span>,
    },
    { id: 'features', header: C.features, accessorFn: (t) => featuresOf(t).length, cell: ({ row }) => <Features t={row.original} /> },
  ], [query]);
  const table = useReactTable({
    data: rows, columns, getRowId: (t) => t.id,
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
