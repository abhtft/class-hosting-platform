// The Store section of a project's details (docs/STORE_LIST.md): the tag, the card, the agreement and the Show on store tick. The owner
// changes them; an admin sees them. The server says in words what still keeps a project off the store.
import { useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ask } from '@/lib/ask';
import { cardFields, cardFrom, storeOf, TAGS, type Tag } from '@/lib/store';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { Act, Buttons, Facts, Section, Small, type Ctx } from './parts';

const W = S.details.store;
const TAG = S.projects.tags;

export function StoreSection({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const id = useId();
  const [busy, setBusy] = useState(false);
  const owner = useTeacher().data?.staff.role !== 'admin';
  if (!t.store) return null; // a platform from before the tag
  const s = storeOf(t);
  const can = owner && live && !busy;
  const save = async (body: unknown, message: string) => {
    setBusy(true);
    try { await post(`/api/admin/tokens/${t.id}/store`, body, message); } finally { setBusy(false); }
  };
  const retag = async (tag: Tag) => {
    if (!can || tag === s.tag) return;
    if (s.show && !(await ask({ title: W.retagTitle(t.slug), text: W.retagText, confirm: W.retagOk }))) return;
    await save({ tag }, W.tagged(t.slug, TAG[tag]));
    const card = t.leads as { available?: boolean; enabled?: boolean } | undefined;
    // A client's or our own site should not lose an enquiry: offer its lead card once, now. Nothing is switched on without this click.
    if ((tag !== 'client' && tag !== 'internal') || !card?.available || card.enabled) return;
    if (await ask({ title: W.offerTitle(t.slug), text: W.offerText, confirm: W.offerOk })) await post(`/api/admin/tokens/${t.id}/leads`, { enabled: true }, S.details.leads.on(t.slug));
  };
  const edit = async () => {
    const answer = await ask({ title: W.cardTitle(t.slug), text: W.cardText, confirm: VERBS.save, fields: cardFields(s.tag, s.card, W) });
    if (answer) await save({ card: cardFrom(answer) }, W.saved);
  };
  const kind = W.kinds.find(([k]) => k === (s.card.kind ?? 'website'))?.[1] ?? '';
  return (
    <Section title={W.title} hint={W.hint} aside={owner ? null : <Small>{W.ownerOnly}</Small>}>
      {owner && live
        ? <Segmented label={W.tag} value={s.tag} onChange={retag} options={TAGS.map((v) => ({ value: v, label: TAG[v] }))} className="self-start" />
        : <Facts rows={[[W.tag, TAG[s.tag]]]} />}
      {s.tag === 'test' || s.tag === 'internal' ? null : (
        <>
          <Facts rows={[[W.name, s.card.name || W.notYet], [W.kind, kind], [W.category, s.card.category || W.notYet], [W.line, s.card.line || W.notYet], [W.address, String(t.url ?? '')]]} />
          {owner && live ? <Buttons><Act onClick={edit} disabled={busy}>{W.edit}</Act></Buttons> : null}
          {s.tag === 'client' ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm" htmlFor={`${id}-agreed`}>
              <Checkbox id={`${id}-agreed`} checked={s.agreed} disabled={!can} onCheckedChange={(v) => save({ agreed: v === true }, v === true ? W.agreedSaved : W.agreedRemoved)} />{W.agreed}
            </label>
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="text-sm font-medium" id={`${id}-show`}>{W.show}</span>
              <Small>{s.show && s.blocked ? W.away(s.blocked) : s.blocked || W.showHint}</Small>
            </div>
            <Switch aria-labelledby={`${id}-show`} checked={s.show} disabled={!can || (!s.show && Boolean(s.blocked))} onCheckedChange={(v) => save({ show: v }, v ? W.shown(t.slug) : W.hidden(t.slug))} />
          </div>
        </>
      )}
    </Section>
  );
}
