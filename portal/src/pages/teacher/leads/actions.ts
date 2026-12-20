// The changes a teacher makes to leads, all with Undo (decision S17): the screen changes at once, the server hears about it a few seconds
// later, and Undo in the toast puts it back. Bulk and single changes share the same code.
import { deleteLead, updateLead, type Lead, type LeadsData, type Status } from '@/lib/leads';
import type { Resource } from '@/lib/resource';
import { S } from '@/lib/strings';
import { withUndo } from '@/lib/toast';

type Res = Resource<LeadsData>;

const patch = (res: Res, change: (leads: Lead[]) => Lead[]) => res.set((d) => (d ? { ...d, leads: change(d.leads) } : (d as unknown as LeadsData)));

export function setStatus(res: Res, ids: string[], status: Status) {
  const before = new Map((res.data?.leads ?? []).filter((l) => ids.includes(l.id)).map((l) => [l.id, l.status]));
  if (!before.size) return;
  const one = res.data?.leads.find((l) => l.id === ids[0]);
  const label = S.leads.statuses[status];
  withUndo({
    message: ids.length === 1 && one ? S.leads.toast.moved(one.name, label) : S.leads.toast.movedMany(ids.length, label),
    apply: () => patch(res, (ls) => ls.map((l) => (before.has(l.id) ? { ...l, status } : l))),
    revert: () => patch(res, (ls) => ls.map((l) => (before.has(l.id) ? { ...l, status: before.get(l.id)! } : l))),
    commit: async ({ keepalive }) => {
      await Promise.all([...before.keys()].map((id) => updateLead(id, { status }, keepalive)));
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
