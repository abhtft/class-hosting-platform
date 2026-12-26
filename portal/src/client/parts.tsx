// One lead as a row (Today, and the list on a phone), and the lead opened with everything that can be changed.
import { Mail, MessageCircle, Phone } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Label, Select, Textarea } from '@/components/ui/input';
import { ago, dateTime } from '@/lib/format';
import { historyWords, LEAD_WORDS, TAP_WORDS, tappedWords } from '@/lib/lead-words';
import { StatusBadge } from '@/pages/teacher/leads/StatusBadge';
import { CHANNEL, LEVEL, LEVELS, sourceName, type ClientLead } from './data';
import { WORDS } from './words';

export type Change = (id: string, fields: Record<string, unknown>) => Promise<boolean>;

export function Chips({ lead }: { lead: ClientLead }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={lead.level === 'hot' ? 'warning' : lead.level === 'interested' ? 'success' : 'outline'}>{LEVEL[lead.level]}</Badge>
      <StatusBadge status={lead.status} />
      {lead.missed_call ? <Badge tone="danger">{LEAD_WORDS.columns.missedCall}</Badge> : null}
      {lead.needs_reply ? <Badge tone="danger">Needs reply</Badge> : null}
      {lead.returned ? <Badge tone="outline">Came back</Badge> : null}
      {lead.unanswered ? <Badge tone="danger">Bot could not answer{lead.unanswered > 1 ? ` × ${lead.unanswered}` : ''}</Badge> : null}
    </span>
  );
}

export function Contact({ lead }: { lead: ClientLead }) {
  const digits = String(lead.phone || '').replace(/[^0-9]/g, '');
  const link = 'inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-sm no-underline hover:bg-surface-2';
  return (
    <span className="flex flex-wrap gap-2">
      {digits ? <a className={link} href={`tel:+${digits}`}><Phone className="size-4" />Call</a> : null}
      {digits ? <a className={link} href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="size-4" />WhatsApp</a> : null}
      {lead.email ? <a className={link} href={`mailto:${encodeURIComponent(lead.email).replace(/%40/g, '@')}`}><Mail className="size-4" />E-mail</a> : null}
    </span>
  );
}

export function LeadRow({ lead, site, onOpen }: { lead: ClientLead; site: string; onOpen: () => void }) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
      <button type="button" onClick={onOpen} className="flex cursor-pointer flex-col gap-1 text-left">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate font-medium">{lead.name || '(no name)'}</span>
          <span className="shrink-0 text-xs text-muted">{ago(lead.last_at || lead.created_at)}</span>
        </span>
        <span className="truncate text-xs text-muted">{[(lead.interests ?? []).join(', '), sourceName(lead), site].filter(Boolean).join(' · ')}</span>
        <Chips lead={lead} />
      </button>
      <Contact lead={lead} />
    </li>
  );
}

export function LeadDialog({ lead, site, statuses, message, onChange, onClose }: {
  lead: ClientLead | undefined; site: string; statuses: string[]; message: string; onChange: Change; onClose: () => void;
}) {
  return (
    <Dialog open={!!lead} onOpenChange={(open) => { if (!open) onClose(); }}>
      {lead ? (
        <DialogContent title={lead.name || '(no name)'} description={`${sourceName(lead)} · ${site}`}>
          <Details key={lead.id} lead={lead} statuses={statuses} onChange={onChange} />
          <p role="status" className="m-0 mt-3 text-sm text-muted empty:hidden">{message}</p>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function Details({ lead, statuses, onChange }: { lead: ClientLead; statuses: string[]; onChange: Change }) {
  const [notes, setNotes] = useState(lead.notes || '');
  const facts = [['Phone', lead.phone], ['E-mail', lead.email], ['Interested in', (lead.interests ?? []).join(', ')], ['They wrote', (lead.history?.length ?? 0) > 1 ? '' : lead.note],
    [TAP_WORDS.tapped, tappedWords(lead.tapped)], ['Page', lead.page], ['Bot', lead.bot], ['Received', dateTime(lead.created_at)], ['Last message', dateTime(lead.last_at)], ['Visits', String(lead.visits ?? 1)]].filter(([, v]) => v);
  return (
    <div className="flex flex-col gap-4">
      <Chips lead={lead} />
      <Contact lead={lead} />
      <dl className="m-0 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
        {facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="m-0 break-words">{v}</dd></div>)}
      </dl>
      {(lead.history?.length ?? 0) > 1 ? (
        <section aria-label="Their messages" className="flex flex-col gap-1.5 text-sm">
          <h3 className="m-0 text-sm font-semibold">Their messages</h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {[...lead.history!].reverse().map((m, i) => (
              <li key={`${m.at}-${i}`} className="break-words">{historyWords(m)} <span className="block text-xs text-muted">{dateTime(m.at)} · {CHANNEL[m.channel] || m.channel}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <Label>Level
          <Select value={lead.level} onChange={(e) => onChange(lead.id, { level: e.target.value })}>{LEVELS.map((v) => <option key={v} value={v}>{LEVEL[v]}</option>)}</Select>
        </Label>
        <Label>Status
          <Select value={lead.status} onChange={(e) => onChange(lead.id, { status: e.target.value })}>{statuses.map((v) => <option key={v} value={v}>{LEAD_WORDS.statuses[v] ?? v}</option>)}</Select>
        </Label>
      </div>
      {lead.needs_reply || lead.missed_call ? <Button variant="outline" onClick={() => onChange(lead.id, { needs_reply: false })}>{WORDS.markReplied}</Button> : null}
      <Label>Notes
        <Textarea value={notes} maxLength={1000} placeholder="Your team and the platform team can see these" onChange={(e) => setNotes(e.target.value)} />
      </Label>
      <Button variant="primary" onClick={() => onChange(lead.id, { notes })}>Save notes</Button>
    </div>
  );
}
