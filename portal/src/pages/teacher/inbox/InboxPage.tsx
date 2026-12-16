// The Inbox (decision 5): every request and open feedback in one list, oldest first, with chips to show one kind. Most answers happen
// here; the few that need the classic screen (extras, changing a project request, taking a reported site offline) open it in a side panel.
import { Inbox as InboxIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { useCommands } from '@/lib/commands';
import { INBOX_KINDS, acceptAccess, feedbackDone, filterInbox, reportStatus, reviewTarget, type InboxRow } from '@/lib/inbox';
import { setQuery, useRoute } from '@/lib/router';
import { S } from '@/lib/strings';
import { inboxFrom, useTeacher } from '@/lib/teacher-data';
import { withUndo } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { AnswerDialog, type DialogMode } from './dialogs';
import { InboxRowView, detailOf, type RowHandlers } from './InboxRows';

const I = S.inbox;

export function InboxPage() {
  const route = useRoute();
  const teacher = useTeacher();
  const kind = route.query.get('kind') ?? 'all';
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ row: InboxRow; mode: DialogMode } | null>(null);
  const [review, setReview] = useState<InboxRow | null>(null);

  const all = useMemo(() => inboxFrom(teacher.data).filter((r) => !hidden.has(r.key)), [teacher.data, hidden]);
  const rows = filterInbox(all, kind);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length };
    for (const r of all) c[r.kind] = (c[r.kind] || 0) + 1;
    return c;
  }, [all]);

  const hide = (key: string, on: boolean) => setHidden((h) => { const n = new Set(h); if (on) n.add(key); else n.delete(key); return n; });
  const later = (row: InboxRow, message: string, send: (keepalive: boolean) => Promise<unknown>) => withUndo({
    message,
    apply: () => hide(row.key, true),
    revert: () => hide(row.key, false),
    commit: async ({ keepalive }) => {
      await send(!!keepalive);
      if (!keepalive) await teacher.reload();
      hide(row.key, false);
    },
  });

  const handlers: RowHandlers = {
    onDialog: (row, mode) => setDialog({ row, mode }),
    onReview: (row) => setReview(row),
    onAccept: (row) => later(row, I.accepted(row.who), (k) => acceptAccess(row.source.id, k)),
    onDone: (row) => later(row, I.feedback.marked, (k) => feedbackDone(row.source.id, k)),
    onReport: (row, status) => later(row, status === 'acted' ? I.reportActed : I.reportDismissed, (k) => reportStatus(row.source.id, status, k)),
  };

  useCommands('inbox-kinds', INBOX_KINDS.map((k) => ({
    id: `inbox:${k.key}`, group: 'pages' as const, label: `${I.title}: ${I.kinds[k.key]}`, run: () => setQuery({ kind: k.key }),
  })), []);

  const target = review ? reviewTarget(review) : null;
  const chips = [{ key: 'all', label: I.all }, ...INBOX_KINDS.map((k) => ({ key: k.key, label: I.kinds[k.key] }))];

  return (
    <>
      <PageHeader title={I.title} description={I.description} />
      <div role="group" aria-label={I.filter} className="mb-4 flex flex-wrap gap-2">
        {chips.map((c) => {
          const on = kind === c.key;
          const n = counts[c.key] || 0;
          return (
            <button key={c.key} type="button" aria-pressed={on} onClick={() => setQuery({ kind: c.key === 'all' ? undefined : c.key })}
              className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
                on ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface hover:bg-soft', !n && !on && 'text-muted')}>
              {c.label}<span className="tabular-nums text-xs opacity-80">{n}</span>
            </button>
          );
        })}
      </div>

      {teacher.error && !teacher.data ? <ErrorState error={teacher.error} onRetry={teacher.reload} />
        : !teacher.data ? <Loading />
        : rows.length === 0 ? (
          <Empty icon={<InboxIcon />} title={I.empty.title}>{kind === 'all' ? I.empty.text : I.empty.kind}</Empty>
        ) : (
          <Card>
            <ul className="m-0 list-none divide-y divide-border p-0" aria-label={I.title}>
              {rows.map((r) => <InboxRowView key={r.key} row={r} handlers={handlers} />)}
            </ul>
          </Card>
        )}

      {dialog ? <AnswerDialog row={dialog.row} mode={dialog.mode} onClose={() => setDialog(null)} onDone={() => teacher.reload()} /> : null}

      <Dialog open={!!review} onOpenChange={(v) => { if (!v) { setReview(null); teacher.reload(); } }}>
        {review && target ? (
          <DialogContent side="right" title={I.reviewTitle(detailOf(review), review.who)} description={review.slug || undefined}>
            <LegacyFrame target={{ page: 'teacher', embed: target.embed, id: target.id }} title={I.reviewTitle(detailOf(review), review.who)}
              onClose={() => { setReview(null); teacher.reload(); }} minHeight={360} />
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}
