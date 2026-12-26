// The table (decision 6): sortable columns, a checkbox per row for bulk changes (decision S18), and a click on a name opens the lead.
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type RowSelectionState, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { ago, dateTime } from '@/lib/format';
import { STATUSES, sourceOf, type Lead } from '@/lib/lead-model';
import { LEAD_WORDS, LEVEL } from '@/lib/lead-words';
import { StatusBadge } from './StatusBadge';

const C = LEAD_WORDS.columns;

export function LeadsTable({ leads, selection, onSelection, onOpen, siteLabel = (l) => l.slug, sourceLabel = sourceOf, siteHeader = C.site, hideSite }: {
  leads: Lead[];
  /** Leave out for a table nobody can open a lead from (a user's own site, read only). */
  onOpen?: (id: string) => void;
  /** One site only: no column for it. */
  hideSite?: boolean;
  /** Ticking rows for bulk changes; leave both out for a table without ticks (the client app). */
  selection?: RowSelectionState; onSelection?: (next: RowSelectionState) => void;
  siteLabel?: (lead: Lead) => string; sourceLabel?: (lead: Lead) => string; siteHeader?: string;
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
      cell: ({ row }) => {
        const inside = (
          <>
            {row.original.name || '—'}
            {row.original.missed_call ? <span className="ml-2 text-xs font-normal text-danger">{C.missedCall}</span> : null}
            {row.original.needs_reply ? <span className="ml-2 text-xs font-normal text-danger">{C.needsReply}</span> : null}
            {(row.original.tags ?? []).length ? <span className="ml-2 text-xs font-normal text-muted">{row.original.tags!.map((t) => `#${t}`).join(' ')}</span> : null}
          </>
        );
        return onOpen ? <button type="button" className="cursor-pointer text-left font-medium hover:underline" onClick={() => onOpen(row.original.id)}>{inside}</button> : <span className="font-medium">{inside}</span>;
      },
    },
    { id: 'slug', header: siteHeader, accessorFn: siteLabel },
    { id: 'contact', header: C.contact, accessorFn: (l) => l.phone || l.email || '', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.phone || row.original.email}</span> },
    { id: 'interests', header: C.interests, accessorFn: (l) => (l.interests ?? []).join(', ') },
    { id: 'level', header: C.level, accessorFn: (l) => LEVEL[l.level ?? ''] ?? '' },
    { id: 'source', header: C.source, accessorFn: sourceLabel, cell: ({ getValue }) => <span className="text-muted">{String(getValue())}</span> },
    { accessorKey: 'status', header: C.status, sortingFn: (a, b) => STATUSES.indexOf(a.original.status) - STATUSES.indexOf(b.original.status), cell: ({ row }) => <StatusBadge status={row.original.status} /> },
  ], [onOpen, siteLabel, sourceLabel, siteHeader]);
  const shownColumns = useMemo(() => columns.filter((c) => (onSelection || c.id !== 'select') && !(hideSite && c.id === 'slug')), [columns, !onSelection, hideSite]); // eslint-disable-line react-hooks/exhaustive-deps

  const table = useReactTable({
    data: leads, columns: shownColumns, getRowId: (l) => l.id,
    state: { sorting, rowSelection: selection ?? {} },
    onSortingChange: setSorting,
    onRowSelectionChange: (u) => onSelection?.(typeof u === 'function' ? u(selection ?? {}) : u),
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
