// One Inbox row: what kind it is, who asked, what for, when, the student's own words, and the buttons that answer it here.
import { Clock, ExternalLink, Flag, FolderPlus, MessageSquare, Rocket, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ago, dateTime, num } from '@/lib/format';
import { nativeActions, quoteOf, reviewTarget, type InboxKind, type InboxRow } from '@/lib/inbox';
import { S, VERBS } from '@/lib/strings';
import type { DialogMode } from './dialogs';

const I = S.inbox;
export const KIND_ICON: Record<InboxKind, ReactNode> = {
  time: <Clock />, setting: <SlidersHorizontal />, extras: <Sparkles />, project: <FolderPlus />, live: <Rocket />, feedback: <MessageSquare />,
};

/** The one line under the name: what exactly is asked (the change for a setting, the parts for Make live, the site for a report). */
export function detailOf(row: InboxRow): string {
  const s = row.source ?? {};
  const unit = s.unit ? ` ${s.unit}` : '';
  switch (row.kind) {
    case 'setting': return s.kind === 'switch' ? `${row.what}: ${I.setting.switchOn}` : `${row.what}: ${I.setting.change(`${num(s.current)}${unit}`, `${num(s.request?.value)}${unit}`)}`;
    case 'live': return I.live.asked(Array.isArray(s.release?.request?.parts) && s.release.request.parts.length ? s.release.request.parts.join(', ') : I.live.thePreview);
    case 'project': return s.kind === 'new_site' ? I.project.newSite(Number(s.requested?.days) || 30) : I.project.join(String(s.requested?.project || row.slug));
    case 'feedback': return s.page === 'report' && s.status ? I.reportedSite(String(s.site || row.slug)) : row.what;
    default: return row.what;
  }
}

function Wrap({ link, children }: { link?: string; children: ReactNode }) {
  return link
    ? <a href={link} className="flex min-w-0 items-start gap-3 px-4 py-3 text-fg no-underline hover:bg-surface-2">{children}</a>
    : <div className="flex min-w-0 flex-1 items-start gap-3">{children}</div>;
}

export type RowHandlers = {
  onDialog: (row: InboxRow, mode: DialogMode) => void;
  onReview: (row: InboxRow) => void;
  onAccept: (row: InboxRow) => void;
  onDone: (row: InboxRow) => void;
  onReport: (row: InboxRow, status: 'acted' | 'dismissed') => void;
};

/** A row with its buttons, or, with `link`, a compact row that opens the Inbox (Home's "Needs you" list). */
export function InboxRowView({ row, handlers, link }: { row: InboxRow; handlers?: RowHandlers; link?: string }) {
  const compact = !!link;
  const s = row.source ?? {};
  const actions = nativeActions(row);
  const review = reviewTarget(row);
  const quote = compact ? '' : quoteOf(row);
  const isReport = row.kind === 'feedback' && s.page === 'report' && s.status;
  const preview = row.kind === 'live' ? s.release?.preview_url : undefined;
  return (
    <li className={link ? undefined : 'flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center'} data-kind={row.kind}>
      <Wrap link={link}>
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-surface-2 text-muted [&_svg]:size-4" aria-hidden>{isReport ? <Flag /> : KIND_ICON[row.kind]}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{row.who}</span>
            {row.slug && row.slug !== row.who ? <span className="text-xs text-muted">{row.slug}</span> : null}
            <Badge tone="outline">{I.kinds[row.kind]}</Badge>
          </div>
          <div className="text-sm">{detailOf(row)}</div>
          {quote ? <div className="mt-0.5 truncate text-sm text-muted">“{quote}”</div> : null}
          <div className="text-xs text-muted" title={dateTime(row.at)}>{I.asked(ago(row.at))}</div>
        </div>
      </Wrap>
      {compact || !handlers ? null : (
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {preview ? <Button asChild size="sm" variant="ghost"><a href={preview} target="_blank" rel="noopener noreferrer"><ExternalLink />{I.preview}</a></Button> : null}
          {actions.includes('approve') ? (
            row.kind === 'project'
              ? <Button size="sm" onClick={() => handlers.onAccept(row)}>{I.approve}</Button>
              : <Button size="sm" onClick={() => handlers.onDialog(row, 'approve')}>{row.kind === 'live' ? VERBS.makeLive : I.approveWith}</Button>
          ) : null}
          {actions.includes('reply') ? <Button size="sm" onClick={() => handlers.onDialog(row, 'reply')}>{I.reply}</Button> : null}
          {actions.includes('acted') ? <Button size="sm" variant="secondary" onClick={() => handlers.onReport(row, 'acted')}>{I.acted}</Button> : null}
          {actions.includes('dismiss') ? <Button size="sm" variant="ghost" onClick={() => handlers.onReport(row, 'dismissed')}>{I.dismiss}</Button> : null}
          {actions.includes('done') ? <Button size="sm" variant="secondary" onClick={() => handlers.onDone(row)}>{I.done}</Button> : null}
          {review ? <Button size="sm" variant="outline" onClick={() => handlers.onReview(row)}>{I.review}</Button> : null}
          {actions.includes('decline') ? <Button size="sm" variant="ghost" onClick={() => handlers.onDialog(row, 'decline')}>{I.decline}</Button> : null}
        </div>
      )}
    </li>
  );
}
