// The changes a teacher makes to leads, all with Undo (decision S17): the screen changes at once, the server hears about it a few seconds
// later, and Undo in the toast puts it back. Bulk and single changes share the same code.
import { deleteLead, updateLead, type Lead, type LeadsData, type Status } from '@/lib/leads';
import type { Resource } from '@/lib/resource';
import { S } from '@/lib/strings';
import { withUndo } from '@/lib/toast';

type Res = Resource<LeadsData>;

const patch = (res: Res, change: (leads: Lead[]) => Lead[]) => res.set((d) => (d ? { ...d, leads: change(d.leads) } : (d as unknown as LeadsData)));

// Status changes still waiting for their Undo time: a list loaded in those seconds holds the old status and must not show it.
const waiting = new Map<string, Status>();
export const withWaiting = (leads: Lead[]) => (waiting.size ? leads.map((l) => (waiting.has(l.id) ? { ...l, status: waiting.get(l.id)! } : l)) : leads);

/** `open` is the lead in the side panel: it stays right even when the filtered list no longer holds it. */
export function setStatus(res: Res, ids: string[], status: Status, open?: { current: Lead | undefined }) {
  const before = new Map((res.data?.leads ?? []).filter((l) => ids.includes(l.id)).map((l) => [l.id, l.status]));
  const held = open?.current && ids.includes(open.current.id) ? open.current : undefined;
  if (held && !before.has(held.id)) before.set(held.id, held.status);
  if (!before.size) return;
  const one = res.data?.leads.find((l) => l.id === ids[0]) ?? held;
  const label = S.leads.statuses[status];
  const show = (of: (id: string) => Status) => {
    if (open?.current && before.has(open.current.id)) open.current = { ...open.current, status: of(open.current.id) };
    patch(res, (ls) => ls.map((l) => (before.has(l.id) ? { ...l, status: of(l.id) } : l)));
  };
  const settle = () => before.forEach((_, id) => { if (waiting.get(id) === status) waiting.delete(id); });
  withUndo({
    message: ids.length === 1 && one ? S.leads.toast.moved(one.name, label) : S.leads.toast.movedMany(ids.length, label),
    apply: () => { before.forEach((_, id) => waiting.set(id, status)); show(() => status); },
    revert: () => { settle(); show((id) => before.get(id)!); },
    commit: async ({ keepalive }) => {
      await Promise.all([...before.keys()].map((id) => updateLead(id, { status }, keepalive)));
      show((id) => waiting.get(id) ?? status);
      settle();
      if (!keepalive) res.reload();
    },
  });
}

export function addTag(res: Res, ids: string[], tag: string) {
  const before = new Map((res.data?.leads ?? []).filter((l) => ids.includes(l.id)).map((l) => [l.id, l.tags ?? []]));
  if (!before.size || !tag) return;
  const withTag = (tags: string[]) => (tags.includes(tag) ? tags : [...tags, tag]);
  withUndo({
    message: S.leads.toast.tagged(before.size, tag),
    apply: () => patch(res, (ls) => ls.map((l) => (before.has(l.id) ? { ...l, tags: withTag(l.tags ?? []) } : l))),
    revert: () => patch(res, (ls) => ls.map((l) => (before.has(l.id) ? { ...l, tags: before.get(l.id) } : l))),
    commit: ({ keepalive }) => Promise.all([...before].map(([id, tags]) => updateLead(id, { tags: withTag(tags) }, keepalive))),
  });
}

export function remove(res: Res, ids: string[], after?: () => void) {
  const gone = (res.data?.leads ?? []).filter((l) => ids.includes(l.id));
  if (!gone.length) return;
  withUndo({
    message: S.leads.toast.deleted(gone.length),
    apply: () => { patch(res, (ls) => ls.filter((l) => !ids.includes(l.id))); after?.(); },
    revert: () => patch(res, (ls) => [...ls, ...gone].sort((a, b) => b.created_at - a.created_at)),
    commit: async ({ keepalive }) => {
      await Promise.all(gone.map((l) => deleteLead(l.id, keepalive)));
      if (!keepalive) res.reload();
    },
  });
}

/** Notes and tags are typed edits: saved at once with the Save button, no Undo needed. */
export async function saveNotes(res: Res, id: string, tags: string[], notes: string) {
  const { lead } = await updateLead(id, { tags, notes });
  patch(res, (ls) => ls.map((l) => (l.id === id ? { ...l, ...lead } : l)));
}
