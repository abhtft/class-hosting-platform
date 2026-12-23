// The board (decision 6): one column per status, a card per lead. Drag a card by its handle to change its status, or use the card's menu
// (the keyboard and screen-reader way). Clicking a card opens the lead.
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { GripVertical, MoreHorizontal, Repeat } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/components/ui/dropdown';
import { ago } from '@/lib/format';
import { BOARD, sourceOf, type Lead, type Status } from '@/lib/lead-model';
import { LEAD_WORDS } from '@/lib/lead-words';
import { cn } from '@/lib/utils';

type Props = {
  leads: Lead[]; onMove: (id: string, status: Status) => void; onOpen: (id: string) => void;
  /** How a lead's site and source are written; the client app shows the business's own names. */
  siteLabel?: (lead: Lead) => string; sourceLabel?: (lead: Lead) => string;
};

function Card({ lead, onMove, onOpen, siteLabel = (l) => l.slug, sourceLabel = sourceOf }: { lead: Lead } & Omit<Props, 'leads'>) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: lead.id, data: { status: lead.status } });
  return (
    <li
      ref={setNodeRef}
      className={cn('group rounded-md border border-border bg-surface p-3 shadow-sm', isDragging && 'relative z-10 opacity-80 shadow-md')}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined} // inline-style-ok: the drag position
    >
      <div className="flex items-start gap-1.5">
        <button type="button" className="-ml-1 mt-0.5 cursor-grab rounded p-0.5 text-muted hover:text-fg active:cursor-grabbing" aria-label={`${LEAD_WORDS.board.moveTo}: ${lead.name}`} {...attributes} {...listeners}>
          <GripVertical className="size-4" />
        </button>
        <button type="button" onClick={() => onOpen(lead.id)} className="min-w-0 flex-1 cursor-pointer text-left">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{lead.name}</span>
            {(lead.visits ?? 1) > 1 ? <span className="inline-flex items-center gap-0.5 text-xs text-muted" title={LEAD_WORDS.board.visits(lead.visits!)}><Repeat className="size-3" />{lead.visits}</span> : null}
          </div>
          <div className="mt-0.5 truncate text-xs text-muted">{siteLabel(lead)} · {ago(lead.created_at)}</div>
          {(lead.interests ?? []).length ? <div className="mt-1.5 truncate text-xs">{lead.interests!.join(', ')}</div> : null}
          <div className="mt-1.5 flex flex-wrap gap-1">
            <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{sourceLabel(lead)}</span>
            {(lead.tags ?? []).map((t) => <span key={t} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px]">#{t}</span>)}
          </div>
        </button>
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7 opacity-60 group-hover:opacity-100" aria-label={`${LEAD_WORDS.board.moveTo}…`}><MoreHorizontal className="size-4" /></Button>
          </MenuTrigger>
          <MenuContent>
            <MenuLabel>{LEAD_WORDS.board.moveTo}</MenuLabel>
            {BOARD.filter((s) => s !== lead.status).map((s) => <MenuItem key={s} onSelect={() => onMove(lead.id, s)}>{LEAD_WORDS.statuses[s]}</MenuItem>)}
          </MenuContent>
        </Menu>
      </div>
    </li>
  );
}

function Column({ status, leads, ...rest }: { status: Status } & Props) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} aria-label={LEAD_WORDS.statuses[status]} className={cn('flex min-h-40 flex-col rounded-lg border border-border bg-surface-2/60 p-2 transition-colors', isOver && 'border-focus bg-surface-2')}>
      <header className="flex items-center justify-between px-1.5 pb-2 pt-1">
        <h3 className="m-0 text-sm font-semibold">{LEAD_WORDS.statuses[status]}</h3>
        <span className="rounded-full bg-surface px-2 text-xs tabular-nums text-muted">{leads.length}</span>
      </header>
      {leads.length ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">{leads.map((l) => <Card key={l.id} lead={l} {...rest} />)}</ul>
      ) : (
        <p className="m-0 rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted">{LEAD_WORDS.board.empty}</p>
      )}
    </section>
  );
}

export function LeadsBoard({ leads, ...rest }: Props) {
  const { onMove } = rest;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor));
  const columns = BOARD.filter((s) => s !== 'spam' || leads.some((l) => l.status === 'spam'));
  const onDragEnd = (e: DragEndEvent) => {
    const to = e.over?.id as Status | undefined;
    if (to && to !== e.active.data.current?.status) onMove(String(e.active.id), to);
  };
  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd} accessibility={{ screenReaderInstructions: { draggable: LEAD_WORDS.board.drag } }}>
      <p className="sr-only">{LEAD_WORDS.board.drag}</p>
      <div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
        {columns.map((s) => <Column key={s} status={s} leads={leads.filter((l) => l.status === s)} {...rest} />)}
      </div>
    </DndContext>
  );
}
