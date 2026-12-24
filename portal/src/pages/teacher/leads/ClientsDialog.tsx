// Lead clients dialog (#/admin/leads?clients=1): manage businesses, their assigned sites, and Google e-mails (owner / staff) with access.
import { Copy, Plus, Trash2, Users } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Empty, ErrorState, Skeleton } from '@/components/ui/states';
import { ask } from '@/lib/ask';
import type { LeadSite } from '@/lib/leads';
import {
  clientAppLink, deleteLeadClient, loadLeadClients, saveLeadClient, suggestClientId, updateLeadClient,
  ownerOf, withOwner, type LeadClient,
} from '@/lib/lead-clients';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';

const C = S.leads.clients;
const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

type Mode = { kind: 'list' } | { kind: 'edit'; editing: LeadClient | null };

function ClientForm({ initial, existing, sites, sitesOnly, onCancel, onSaved }: {
  sitesOnly: boolean; initial: LeadClient | null; existing: LeadClient[]; sites: LeadSite[]; onCancel: () => void; onSaved: () => void;
}) {
  const isNew = !initial;
  const [name, setName] = useState(initial?.name ?? '');
  const [id, setId] = useState(initial?.id ?? '');
  const [idEdited, setIdEdited] = useState(false);
  const [selectedSites, setSelectedSites] = useState<string[]>(initial?.sites ?? []);
  const [owner, setOwner] = useState(initial ? ownerOf(initial) : '');
  const [staff, setStaff] = useState(initial?.members.filter((m) => m.role === 'staff') ?? []);
  const [links, setLinks] = useState(initial?.links ?? []);
  const [busy, setBusy] = useState(false);

  const onNameChange = (value: string) => {
    setName(value);
    if (isNew && !idEdited) setId(suggestClientId(value, existing));
  };

  const toggleSite = (slug: string, checked: boolean) => {
    setSelectedSites((prev) => (checked ? [...prev.filter((s) => s !== slug), slug] : prev.filter((s) => s !== slug)));
  };

  const editLink = (at: number, part: Partial<{ title: string; url: string }>) => setLinks((prev) => prev.map((l, i) => (i === at ? { ...l, ...part } : l)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanId = id.trim().toLowerCase();
    if (!cleanName) { toast(C.needName, { tone: 'danger' }); return; }
    if (isNew && !ID_RE.test(cleanId)) { toast(C.needId, { tone: 'danger' }); return; }
    const cleanOwner = owner.trim().toLowerCase();
    if (!sitesOnly && !cleanOwner.includes('@')) { toast(C.needOwner, { tone: 'danger' }); return; }
    const members = withOwner(staff, cleanOwner);
    const filled = links.filter((l) => l.title.trim() || l.url.trim()); // an untouched row is not a link
    setBusy(true);
    try {
      if (isNew) await saveLeadClient({ id: cleanId, name: cleanName, sites: selectedSites, members, links: filled });
      else if (sitesOnly) await updateLeadClient(initial.id, { sites: selectedSites });
      else await updateLeadClient(initial.id, { name: cleanName, sites: selectedSites, members, links: filled });
      toast(C.saved(cleanName), { tone: 'success' });
      onSaved();
    } catch (err) {
      toast((err as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">{isNew ? C.newTitle : C.editTitle(initial.name)}</h3>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{C.back}</Button>
      </div>

      <Label>
        {C.name}
        <Input value={name} onChange={(e) => onNameChange(e.target.value)} maxLength={80} placeholder={C.namePlaceholder} disabled={sitesOnly} required autoFocus />
      </Label>

      <Label>
        {C.id}
        <Input value={id} onChange={(e) => { setIdEdited(true); setId(e.target.value); }} maxLength={40} placeholder={C.idPlaceholder} disabled={!isNew} required />
        <span className="text-xs font-normal text-muted">{C.idHint}</span>
      </Label>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{C.sites}</span>
        {!sites.length ? <p className="m-0 text-xs text-muted">{C.sitesEmpty}</p> : (
          <div className="grid max-h-40 gap-1.5 overflow-y-auto rounded-md border border-border p-2.5">
            {sites.map((s) => {
              const takenBy = existing.find((c) => c.id !== initial?.id && c.sites.includes(s.slug))?.name;
              const checked = selectedSites.includes(s.slug);
              return (
                <label key={s.slug} className="flex cursor-pointer items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2">
                    <Checkbox checked={checked} disabled={!checked && Boolean(takenBy)} onCheckedChange={(v) => toggleSite(s.slug, v === true)} />
                    <span className="font-medium">{s.slug}</span>
                  </span>
                  <span className="text-xs text-muted">{takenBy ? C.takenBy(takenBy) : s.enabled ? C.cardOn : C.cardOff}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {sitesOnly ? <p className="m-0 text-xs text-muted">{C.sitesOnly}</p> : (
        <div className="flex flex-col gap-2">
          <Label>
            {C.owner}
            <Input type="email" value={owner} placeholder={C.emailPlaceholder} maxLength={120} onChange={(e) => setOwner(e.target.value)} required />
            <span className="text-xs font-normal text-muted">{C.ownerHint}</span>
          </Label>
          {staff.length ? <span className="text-sm font-medium">{C.staffList}</span> : null}
          {staff.map((m) => (
            <div key={m.email} className="flex items-center justify-between gap-2 text-sm">
              <span className="break-all">{m.email}</span>
              <Button type="button" size="sm" variant="ghost" aria-label={C.removeMember}
                onClick={() => setStaff((prev) => prev.filter((x) => x.email !== m.email))}>
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {sitesOnly ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">{C.links}</span>
          <span className="text-xs text-muted">{C.linksHint}</span>
          {links.map((l, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Input className="flex-1" aria-label={C.linkTitle} placeholder={C.linkTitle} maxLength={80} value={l.title} onChange={(e) => editLink(i, { title: e.target.value })} />
              <Input className="flex-[2]" aria-label={C.linkUrl} placeholder={C.linkUrl} type="url" maxLength={500} value={l.url} onChange={(e) => editLink(i, { url: e.target.value })} />
              <Button type="button" size="sm" variant="ghost" aria-label={C.removeLink} onClick={() => setLinks((prev) => prev.filter((_, n) => n !== i))}>
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
          {links.length < 10 ? (
            <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setLinks((prev) => [...prev, { title: '', url: '' }])}><Plus />{C.addLink}</Button>
          ) : null}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>{VERBS.cancel}</Button>
        <Button type="submit" disabled={busy}>{VERBS.save}</Button>
      </div>
    </form>
  );
}

export function ClientsDialog({ open, onOpenChange, sites }: { open: boolean; onOpenChange: (v: boolean) => void; sites: LeadSite[] }) {
  const platformOwner = useTeacher().data?.staff.role === 'owner';
  const [clients, setClients] = useState<LeadClient[]>([]);
  const [appUrl, setAppUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: 'list' });

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await loadLeadClients();
      setClients(res.clients ?? []);
      setAppUrl(res.app_url ?? '');
    } catch (e) {
      setError(e as Error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) { setMode({ kind: 'list' }); reload(); }
  }, [open]);

  const link = clientAppLink(appUrl);
  const copyLink = async () => {
    await navigator.clipboard.writeText(link);
    toast(C.linkCopied, { ms: 2000 });
  };

  const copyInvite = async (client: LeadClient) => {
    await navigator.clipboard.writeText(C.invite(client.name, link, ownerOf(client)));
    toast(C.inviteCopied, { ms: 3000 });
  };

  const remove = async (client: LeadClient) => {
    const ok = await ask({ title: C.removeTitle(client.name), text: C.removeText, confirm: C.remove, danger: true });
    if (!ok) return;
    try {
      await deleteLeadClient(client.id);
      toast(C.deleted(client.name), { tone: 'success' });
      reload();
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" title={C.title} description={C.description}>
        <div className="mb-4 rounded-lg border border-border bg-soft p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs text-muted">{C.linkLabel}</div>
              <code className="break-all text-xs">{link}</code>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={copyLink}><Copy />{C.copyLink}</Button>
          </div>
          <p className="m-0 mt-1.5 text-xs text-muted">{C.fallbackNote}</p>
        </div>

        {loading && !clients.length ? (
          <Skeleton className="h-36" />
        ) : error && !clients.length ? (
          <ErrorState error={error} onRetry={reload} />
        ) : mode.kind === 'edit' ? (
          <ClientForm
            initial={mode.editing} existing={clients} sites={sites} sitesOnly={!platformOwner}
            onCancel={() => setMode({ kind: 'list' })}
            onSaved={() => { setMode({ kind: 'list' }); reload(); }}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {platformOwner ? (
              <div className="flex justify-end">
                <Button type="button" size="sm" onClick={() => setMode({ kind: 'edit', editing: null })}><Plus />{C.add}</Button>
              </div>
            ) : null}
            {!clients.length ? (
              <Empty icon={<Users />} title={C.empty} />
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                {clients.map((c) => (
                  <li key={c.id} className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{c.name}</span>
                          <code className="text-xs text-muted">{c.id}</code>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {c.sites.map((s) => <Badge key={s} tone="outline">{s}</Badge>)}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ownerOf(c) ? <Button type="button" size="sm" variant="outline" onClick={() => copyInvite(c)}><Copy />{C.copyInvite}</Button> : null}
                        <Button type="button" size="sm" variant="outline" onClick={() => setMode({ kind: 'edit', editing: c })}>{C.edit}</Button>
                        {platformOwner ? <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => remove(c)}>{C.remove}</Button> : null}
                      </div>
                    </div>
                    <p className="m-0 mt-2 text-xs text-muted">{ownerOf(c) ? C.ready(c.sites.length, (c.links ?? []).length) : C.noOwner}</p>
                    {c.members.length ? (
                      <ul className="m-0 mt-2.5 flex list-none flex-wrap gap-2 border-t border-border pt-2 p-0 text-xs">
                        {c.members.map((m) => (
                          <li key={m.email} className="flex items-center gap-1.5">
                            <span>{m.email}</span>
                            <Badge tone={m.role === 'owner' ? 'strong' : 'neutral'}>{C.roleLabel(m.role)}</Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-end pt-1">
              <DialogClose asChild><Button type="button" variant="ghost">{VERBS.close}</Button></DialogClose>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
