// Add a lead by hand, and (for the owner) who else may see the business's leads.
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { call } from './api';
import { HOW, LEVEL, LEVELS, type ListData } from './data';
import { WORDS } from './words';

type Base = { open: boolean; onClose: () => void; client: ListData['client'] };
const q = (client: ListData['client']) => `?client=${encodeURIComponent(client.id)}`;

export function AddLead({ open, onClose, client, onAdded }: Base & { onAdded: (message: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const interests = [...new Set(client.site_info.flatMap((s) => s.interests))];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget).entries());
    setBusy(true);
    setError('');
    try {
      const out = await call<{ outcome: string }>(`/api/client/leads${q(client)}`, body);
      onAdded(out.outcome === 'new' ? 'Lead added.' : 'This person was already here. Their lead is updated.');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { setError(''); onClose(); } }}>
      <DialogContent title="Add a lead" description="A call, e-mail or visit. Give a phone number or an e-mail; someone already in this project is updated, not added twice.">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
          {client.sites.length > 1 ? (
            <Label>Project
              <Select name="site" required>{client.site_info.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}</Select>
            </Label>
          ) : <input type="hidden" name="site" value={client.sites[0] ?? ''} />}
          <Label>{WORDS.how}
            <Select name="how">{Object.entries(HOW).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</Select>
          </Label>
          <Label>Name<Input name="name" maxLength={80} /></Label>
          <Label>Phone number<Input name="phone" type="tel" maxLength={20} /></Label>
          <Label>E-mail<Input name="email" type="email" maxLength={120} /></Label>
          <Label>Interested in<Input name="interest" maxLength={40} list="add-interests" /></Label>
          <datalist id="add-interests">{interests.map((v) => <option key={v} value={v} />)}</datalist>
          <Label>Level
            <Select name="level" defaultValue="interested">{LEVELS.map((v) => <option key={v} value={v}>{LEVEL[v]}</option>)}</Select>
          </Label>
          <Label>{WORDS.asked}<Input name="note" maxLength={300} /></Label>
          {error ? <p role="alert" className="m-0 text-sm text-danger sm:col-span-2">{error}</p> : null}
          <Button type="submit" variant="primary" className="sm:col-span-2" disabled={busy}>Add lead</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Member = { email: string; role: string };

export function Team({ open, onClose, client }: Base) {
  const [members, setMembers] = useState<Member[]>([]);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    setMembers([]);
    setMessage('');
    call<{ members: Member[] }>(`/api/client/members${q(client)}`).then((d) => { if (live) setMembers(d.members); }).catch((e: Error) => { if (live) setMessage(e.message); });
    return () => { live = false; };
  }, [open, client.id]);
  async function change(path: string, who: string, done: string) {
    setMessage('');
    try {
      setMembers((await call<{ members: Member[] }>(`${path}${q(client)}`, { email: who })).members);
      setMessage(done);
      setEmail('');
    } catch (e) {
      setMessage((e as Error).message);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent title="Team" description="Who can see these leads. Staff can change level, status and notes; they cannot download or change the team.">
        <ul className="m-0 mb-3 list-none p-0 text-sm">
          {members.map((m) => (
            <li key={m.email} className="flex items-center justify-between gap-2 border-b border-border py-2">
              <span className="break-all">{m.email}{m.role === 'owner' ? ' (owner)' : ''}</span>
              {m.role !== 'owner' ? (
                <Button size="sm" variant="outline" onClick={() => { if (window.confirm(`Remove ${m.email}? They lose access at once.`)) change('/api/client/members/remove', m.email, 'Removed.'); }}>Remove</Button>
              ) : null}
            </li>
          ))}
        </ul>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); change('/api/client/members', email.trim(), 'Added. Ask them to sign in here with that Google account.'); }}>
          <Input type="email" required maxLength={120} aria-label="Staff member's Google e-mail" placeholder="Staff member's Google e-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit" variant="primary">Add</Button>
        </form>
        {message ? <p role="status" className="m-0 mt-2 text-sm text-muted">{message}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
