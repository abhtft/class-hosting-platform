// Upload by hand (the classic deploy card, native): pick a build folder or a .zip, see the checks, then upload and publish. The checks and the
// zip are the classic page's own code (web/check.js, web/zip.js), so the rules are the same everywhere.
import { analyze, LIMITS, skippedFolders, type Check, type CheckItem } from '@web/check.js';
import { buildZip } from '@web/zip.js';
import { AlertTriangle, CheckCircle2, ExternalLink, FolderUp, XCircle } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import type { StudentToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { cn } from '@/lib/utils';

const U = S.student.upload;
type Picked = { mode: 'zip'; file: File } | { mode: 'folder'; result: Awaited<ReturnType<typeof analyze>> };
type Done = { files: number; url: string; warning?: string };
const mb = (bytes: number, digits = 1) => (bytes / 1048576).toFixed(digits);
const ICONS = { ok: <CheckCircle2 className="text-success" />, warn: <AlertTriangle className="text-warning" />, error: <XCircle className="text-danger" /> };

function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {checks.map((c, i) => (
        <li key={i} className="flex gap-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
          <span role="img" aria-label={U.check[c.level]}>{ICONS[c.level]}</span><span>{c.text}</span>
        </li>
      ))}
    </ul>
  );
}

const dedupe = (items: CheckItem[]) => items.filter((item, i) => !item.skipped || items.findIndex((o) => o.path === item.path) === i);

async function walk(entry: FileSystemEntry, parent: string, items: CheckItem[]) {
  const path = parent + entry.name;
  if (entry.isFile) {
    items.push({ path, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) });
    return;
  }
  if (skippedFolders.includes(entry.name)) { items.push({ path: `${path}/`, skipped: true }); return; }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    for (const child of batch) await walk(child, `${path}/`, items);
  }
}

function put(url: string, blob: Blob, onProgress: (f: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(U.rejected(xhr.status))));
    xhr.onerror = () => reject(new Error(U.failed));
    xhr.send(blob);
  });
}

/** With previews on (`t.release.available`) an upload goes to the preview address, like every other publish; the live site changes only with Make live.
 * `preview` is something else: this tab is the owner's user view, so a publish asks first. */
export function UploadCard({ t, preview, folded: startFolded, onPublished }: { t: StudentToken; preview: boolean; folded: boolean; onPublished: () => void }) {
  const [folded, setFolded] = useState(startFolded);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<{ text: string; fraction: number } | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const [confirm, setConfirm] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const busy = progress !== null;
  const toPreview = Boolean(t.release?.available);
  const words = toPreview ? U.side : U;
  const base = toPreview ? '/api/student/preview' : '/api/student';

  const choose = async (value: Picked) => { setDone(null); setError(''); setPicked(value); };
  const fromInput = async (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 1 && /\.zip$/i.test(files[0].name)) return choose({ mode: 'zip', file: files[0] });
    const items: CheckItem[] = files.map((file) => {
      const parts = (file.webkitRelativePath || file.name).split('/');
      const skipAt = parts.findIndex((part) => skippedFolders.includes(part));
      return skipAt === -1 ? { path: parts.join('/'), file } : { path: `${parts.slice(0, skipAt + 1).join('/')}/`, skipped: true };
    });
    await choose({ mode: 'folder', result: await analyze(dedupe(items)) });
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    // entries must be read inside the event; reading them is async afterwards
    const entries = [...e.dataTransfer.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
    const dropped = [...e.dataTransfer.files];
    if (dropped.length === 1 && /\.zip$/i.test(dropped[0].name) && !entries[0]?.isDirectory) return choose({ mode: 'zip', file: dropped[0] });
    const items: CheckItem[] = [];
    for (const entry of entries) await walk(entry, '', items);
    await choose({ mode: 'folder', result: await analyze(items) });
  };

  const upload = async () => {
    if (!picked || busy) return;
    setConfirm(false);
    setError('');
    const step = (text: string, fraction: number) => setProgress({ text, fraction });
    try {
      step(U.preparing, 0);
      let blob: Blob;
      if (picked.mode === 'zip') blob = picked.file;
      else blob = await buildZip(picked.result.files, (d, total) => step(U.zipping(d, total), (d / total) * 0.2));
      if (blob.size > LIMITS.zipBytes) throw new Error(U.tooBig(mb(blob.size, 0)));
      const { uploadUrl } = await api<{ uploadUrl: string }>(`${base}/upload-url`, { method: 'POST', role: 'student' });
      await put(uploadUrl, blob, (f) => step(U.uploading(Math.round(f * 100)), 0.2 + f * 0.7));
      step(words.publishing, 0.95);
      const result = await api<Done>(`${base}/publish`, { method: 'POST', role: 'student' });
      setPicked(null);
      setDone(result);
      onPublished();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  if (!t.can_deploy) {
    return <Card><CardHeader><CardTitle>{U.title}</CardTitle><CardDescription>{t.status === 'revoked' ? U.revoked : U.disabled}</CardDescription></CardHeader></Card>;
  }
  if (folded && !picked) {
    return (
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div><CardTitle>{U.folded}</CardTitle><CardDescription>{U.foldedHint}</CardDescription></div>
          <Button size="sm" variant="outline" onClick={() => setFolded(false)}>{U.show}</Button>
        </CardHeader>
      </Card>
    );
  }
  const canUpload = picked ? (picked.mode === 'zip' ? picked.file.size <= LIMITS.zipBytes : picked.result.ok) : false;
  return (
    <Card>
      <CardHeader><CardTitle>{U.title}</CardTitle><CardDescription>{words.hint}</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div onDragEnter={(e) => { e.preventDefault(); setOver(true); }} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}
          className={cn('flex flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-6 text-center', over && 'border-fg bg-surface-2')}>
          <FolderUp className="size-6 text-muted" aria-hidden="true" />
          <strong className="text-sm">{U.drop}</strong>
          <span className="text-xs text-muted">{U.dropHint}</span>
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => folderInput.current?.click()}>{U.folder}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => zipInput.current?.click()}>{U.zip}</Button>
          </div>
          {/* webkitdirectory lets the browser pick a whole folder */}
          <input ref={folderInput} type="file" multiple className="hidden" onChange={(e) => fromInput(e.currentTarget)} {...{ webkitdirectory: '' }} />
          <input ref={zipInput} type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => fromInput(e.currentTarget)} />
        </div>
        {picked?.mode === 'zip' ? <CheckList checks={[{ level: picked.file.size > LIMITS.zipBytes ? 'error' : 'ok', text: U.zipInfo(picked.file.name, mb(picked.file.size), picked.file.size > LIMITS.zipBytes) }]} /> : null}
        {picked?.mode === 'folder' ? (
          <>
            <CheckList checks={picked.result.checks} />
            {picked.result.ok ? <p className="m-0 text-xs text-muted">{U.count(picked.result.count)}</p> : null}
          </>
        ) : null}
        {picked ? <div><Button variant="primary" disabled={!canUpload || busy} onClick={() => (preview ? setConfirm(true) : upload())}>{words.publish}</Button></div> : null}
        {progress ? (
          <div className="flex flex-col gap-1.5" role="status">
            <progress className="h-2 w-full overflow-hidden rounded-full accent-[var(--ui-accent)]" max={1} value={progress.fraction} aria-label={progress.text} />
            <span className="text-xs text-muted">{progress.text}</span>
          </div>
        ) : null}
        {error ? <p className="m-0 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm" role="alert">{error}</p> : null}
        {done ? (
          <div className="flex flex-col gap-2" role="status">
            <p className="m-0 flex flex-wrap items-center gap-2 rounded-md border border-success/40 bg-success/10 p-3 text-sm">
              {words.done(done.files)}<a href={done.url} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-medium text-fg">{words.open}<ExternalLink className="size-3" aria-hidden="true" /></a>
            </p>
            {toPreview ? <p className="m-0 text-sm">{U.side.next}</p> : null}
            {done.warning ? <p className="m-0 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">{done.warning}</p> : null}
            <p className="m-0 text-xs text-muted">{U.cache}</p>
          </div>
        ) : null}
        <details className="rounded-md border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">{U.guide.title}</summary>
          <ul className="m-0 mt-2 flex list-disc flex-col gap-1 pl-5 text-muted">{U.guide.items.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>
      </CardContent>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title={toPreview ? U.side.confirmTitle : U.previewTitle} description={(toPreview ? U.side.confirmText : U.previewText)(t.student_name || t.slug || '')}>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button variant="primary" onClick={upload}>{U.previewConfirm}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
