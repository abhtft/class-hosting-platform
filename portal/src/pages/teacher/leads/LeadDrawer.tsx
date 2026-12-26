// One lead in a side panel (address #/admin/leads/<id>): how to reach them, their status, where they came from, and your tags and notes.
import { Mail, MessageCircle, Phone, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { ask } from '@/lib/ask';
import { dateTime } from '@/lib/format';
import { CHANNEL, historyWords, LEAD_WORDS, LEVEL, TAP_WORDS, tappedWords } from '@/lib/lead-words';
import { STATUSES, parseTags, sourceOf, whatsappLink, type Lead, type Status } from '@/lib/leads';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';

const D = S.leads.drawer;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function LeadDrawer({ lead, open, onClose, onStatus, onDelete, onSave }: {
  lead: Lead | undefined; open: boolean; onClose: () => void; onStatus: (s: Status) => void; onDelete?: () => void; onSave: (tags: string[], notes: string) => Promise<void>;
}) {
  const stored = { id: lead?.id, tags: (lead?.tags ?? []).join(', '), notes: lead?.notes ?? '' };
  const [tags, setTags] = useState(stored.tags);
  const [notes, setNotes] = useState(stored.notes);
  const [busy, setBusy] = useState(false);
  const seen = useRef(stored);
  // the list refreshes every minute: another lead refills the boxes, a refresh of the same lead changes only a box nobody has typed in
  useEffect(() => {
    const was = seen.current;
    seen.current = stored;
    setTags((v) => (was.id !== stored.id || v === was.tags ? stored.tags : v));
    setNotes((v) => (was.id !== stored.id || v === was.notes ? stored.notes : v));
  }, [stored.id, stored.tags, stored.notes]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !!lead && (tags !== stored.tags || notes !== stored.notes);
  const close = async () => {
    if (dirty && !(await ask({ title: D.unsavedTitle, text: D.unsavedText, confirm: D.unsavedOk, danger: true }))) return;
    onClose();
  };
  const wa = lead ? whatsappLink(lead, D.greeting(lead.name, lead.interests?.[0] ?? lead.interest ?? '')) : null;

  const save = async () => {
    setBusy(true);
    try {
      const list = parseTags(tags);
      await onSave(list, notes);
      setTags(list.join(', '));
      toast(S.leads.toast.saved, { tone: 'success' });
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) close(); }}>
      <DialogContent side="right" title={lead?.name ?? S.leads.title} description={lead ? `${lead.slug} · ${dateTime(lead.created_at)}` : undefined}>
        {!lead ? <p className="m-0 text-sm text-muted">{D.notFound}</p> : (
          <div className="flex flex-col gap-6">
            <div className="flex flex-wrap gap-2">
              {lead.phone ? <Button asChild size="sm"><a href={`tel:${lead.phone}`}><Phone />{D.call}</a></Button> : null}
              {wa ? <Button asChild size="sm"><a href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle />{D.whatsapp}</a></Button> : null}
              {lead.email ? <Button asChild size="sm"><a href={`mailto:${lead.email}`}><Mail />{D.email}</a></Button> : null}
            </div>

            <Label>
              {D.status}
              <Select value={lead.status} onChange={(e) => onStatus(e.target.value as Status)}>
                {STATUSES.map((s) => <option key={s} value={s}>{S.leads.statuses[s]}</option>)}
              </Select>
            </Label>

            <dl className="m-0 divide-y divide-border">
              <Fact label={D.contact}>{[lead.phone, lead.email].filter(Boolean).join(' · ')}</Fact>
              {(lead.interests ?? []).length ? <Fact label={D.interests}>{lead.interests!.join(', ')}</Fact> : null}
              {(lead.history?.length ?? 0) > 1 ? (
                <Fact label={D.messages}>
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {[...lead.history!].reverse().map((m, i) => <li key={`${m.at}-${i}`}>{historyWords(m)} <span className="block text-xs text-muted">{dateTime(m.at)} · {CHANNEL[m.channel] ?? m.channel}</span></li>)}
                  </ul>
                </Fact>
              ) : lead.note ? <Fact label={D.message}>“{lead.note}”</Fact> : null}
              {lead.level ? <Fact label={LEAD_WORDS.columns.level}>{LEVEL[lead.level] ?? lead.level}</Fact> : null}
              {lead.channel ? <Fact label={LEAD_WORDS.columns.channel}>{CHANNEL[lead.channel] ?? lead.channel}</Fact> : null}
              {lead.missed_call ? <Fact label={LEAD_WORDS.columns.missedCall}>✓</Fact> : null}
              {lead.needs_reply ? <Fact label={LEAD_WORDS.columns.needsReply}>✓</Fact> : null}
              <Fact label={D.source}>{sourceOf(lead)}</Fact>
              {lead.page ? <Fact label={D.page}>{lead.page}</Fact> : null}
              {lead.tapped?.length ? <Fact label={TAP_WORDS.tapped}>{tappedWords(lead.tapped)}</Fact> : null}
              <Fact label={D.visits}>{lead.visits ?? 1}</Fact>
              <Fact label={D.received}>{dateTime(lead.created_at)}</Fact>
              {lead.updated_at && lead.updated_at !== lead.created_at ? <Fact label={D.updated}>{dateTime(lead.updated_at)}</Fact> : null}
              {lead.marketing ? <Fact label={D.offers}>✓</Fact> : null}
            </dl>

            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <Label>
                {D.tags}
                <Input value={tags} onChange={(e) => setTags(e.target.value)} maxLength={330} aria-describedby="lead-tags-hint" />
                <span id="lead-tags-hint" className="text-xs font-normal text-muted">{D.tagsHint}</span>
              </Label>
              <Label>
                {D.notes}
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={4} aria-describedby="lead-notes-hint" />
                <span id="lead-notes-hint" className="text-xs font-normal text-muted">{D.notesHint}</span>
              </Label>
              <div className="flex items-center justify-between gap-2">
                <Button type="submit" variant="primary" disabled={!dirty || busy}>{VERBS.save}</Button>
                {onDelete ? <Button type="button" variant="ghost" className="text-danger" onClick={onDelete}><Trash2 />{D.delete}</Button> : null}
              </div>
            </form>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
