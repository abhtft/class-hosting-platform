// Copy to dev on a live project (docs/COPY_TO_DEV.md): what goes, which backend keys may use their live value, then a link to the other portal that
// works once. The live project is only read. CopiedFrom is the note on the copy itself.
import { CopyPlus, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Loading } from '@/components/ui/states';
import { bringInLink, loadOffer, startCopy, type Offer, type Started } from '@/lib/copies';
import { S, VERBS } from '@/lib/strings';

const C = S.copyToDev;
const host = (url: string) => url.replace('https://', '');

export function CopyToDevButton({ id, slug }: { id: string; slug: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><CopyPlus />{C.button}…</Button>
      {open ? <CopyDialog id={id} slug={slug} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function CopyDialog({ id, slug, onClose }: { id: string; slug: string; onClose: () => void }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [started, setStarted] = useState<Started | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { loadOffer(id).then(setOffer).catch((e: Error) => setError(e.message)); }, [id]);
  const pack = async () => {
    setBusy(true);
    setError('');
    try { setStarted(await startCopy(id, ticked)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const risky = (offer?.keys ?? []).some((k) => k.outside && ticked.includes(k.name));
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent title={C.title(slug)} description={started ? undefined : C.text}>
        <div className="flex flex-col gap-4 text-sm">
          {error ? <p role="alert" className="m-0 text-danger">{error}</p> : null}
          {started ? (
            <>
              <p className="m-0">{C.ready(offer?.minutes ?? 10)}</p>
              <div className="flex justify-end gap-2">
                <DialogClose asChild><Button variant="ghost">{VERBS.close}</Button></DialogClose>
                <Button asChild variant="primary"><a href={bringInLink(started)} target="_blank" rel="noopener noreferrer"><ExternalLink />{C.openOther}</a></Button>
              </div>
            </>
          ) : !offer ? (error ? null : <Loading />) : (
            <>
              <p className="m-0 text-muted">{C.goesTo(host(offer.to))}</p>
              {offer.keys.length ? (
                <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                  <legend className="mb-1 p-0 font-medium">{C.keys}</legend>
                  <span className="text-xs text-muted">{C.keysText}</span>
                  {offer.keys.map((k) => (
                    <label key={k.name} className="flex cursor-pointer items-center gap-2">
                      <Checkbox checked={ticked.includes(k.name)} onCheckedChange={(on) => setTicked((now) => (on === true ? [...now, k.name] : now.filter((n) => n !== k.name)))} />
                      <code className="break-all text-xs">{k.name}</code>
                      {k.outside ? <span className="text-xs text-warning">{C.outside}</span> : null}
                    </label>
                  ))}
                </fieldset>
              ) : <p className="m-0 text-muted">{C.noKeys}</p>}
              {risky ? <p role="alert" className="m-0 text-warning">{C.realData}</p> : null}
              <div className="flex justify-end gap-2">
                <DialogClose asChild><Button variant="ghost">{VERBS.cancel}</Button></DialogClose>
                <Button variant="primary" disabled={busy} onClick={pack}>{busy ? C.packing : C.pack}</Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export type CopyView = { can_send?: boolean; of?: { slug: string; at: number; missing?: string[] } } | null | undefined;

export function CopiedFrom({ copy }: { copy: CopyView }) {
  if (!copy?.of) return null;
  return (
    <p className="m-0 text-sm text-muted">
      {C.copyOf(copy.of.slug, new Date(copy.of.at * 1000).toLocaleString('en-IN'))}
      {copy.of.missing?.length ? <> {C.missing} <code className="text-xs">{copy.of.missing.join(', ')}</code></> : null}
    </p>
  );
}
