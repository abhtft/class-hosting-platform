// Take sites offline or bring them back, with Undo (decision S17): the screen changes at once and the server hears about it a few
// seconds later. Offline archives the files (nothing is deleted), so it is reversible either way.
import { bringOnline, takeOffline } from '@/lib/projects';
import type { Resource } from '@/lib/resource';
import { S } from '@/lib/strings';
import type { TeacherData, Token } from '@/lib/teacher-data';
import { withUndo } from '@/lib/toast';

type Res = Resource<TeacherData>;
const patch = (res: Res, ids: Set<string>, change: (t: Token) => Token) =>
  res.set((d) => (d ? { ...d, tokens: d.tokens.map((t) => (ids.has(t.id) ? change(t) : t)) } : (d as unknown as TeacherData)));

export function setOffline(res: Res, projects: Token[], offline: boolean) {
  const targets = projects.filter((t) => t.status !== 'revoked' && !!t.archived !== offline);
  if (!targets.length) return;
  const ids = new Set(targets.map((t) => t.id));
  const before = new Map(targets.map((t) => [t.id, t.archived]));
  withUndo({
    message: offline ? S.projects.offline.toast(targets.length) : S.projects.offline.back(targets.length),
    apply: () => patch(res, ids, (t) => ({ ...t, archived: offline })),
    revert: () => patch(res, ids, (t) => ({ ...t, archived: before.get(t.id) })),
    commit: async ({ keepalive }) => {
      await Promise.all(targets.map((t) => (offline ? takeOffline(t.id, keepalive) : bringOnline(t.id, keepalive))));
      if (!keepalive) await res.reload();
    },
  });
}
