// Library (the classic Library tab, native): the platform library every user with platform knowledge can search. Shelves with their
// books, New shelf, Add books (sent straight to storage with a one-time form, then read), Remove. While a book is being read the
// screen looks again every few seconds.
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ApiError } from '@/lib/api';
import { ask } from '@/lib/ask';
import { num, usd } from '@/lib/format';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, mb, teacherCall, useOnce } from '../projects/details/parts';
import { Area, Tiles } from '../settings/areas/common';

const L = S.areas.library;
const LIB = '/api/admin/knowledge/library/collections';
const READING = ['uploading', 'queued', 'processing'];
const TONE: Record<string, 'warning' | 'success' | 'danger'> = { uploading: 'warning', queued: 'warning', processing: 'warning', ready: 'success', failed: 'danger' };
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the library records come from the API as they are
const spent = (micro: number) => usd(micro / 1e6);
const sizeText = (bytes: number) => (bytes === 0 ? '0 MB' : `${mb(bytes)} MB`);

async function loadLibrary(): Promise<Any> {
  try {
    const lib = await teacherCall<Any>('/api/admin/knowledge');
    if (!lib.available) return { unavailable: true };
    const names = (lib.library.collections as Any[]).map((c) => c.name as string);
    const lists = await Promise.all(names.map((name) => teacherCall<Any>(`${LIB}/${encodeURIComponent(name)}/documents`).then((r) => r.documents as Any[])));
    return { ...lib, books: Object.fromEntries(names.map((n, i) => [n, lists[i]])) };
  } catch (e) {
    if (e instanceof ApiError && e.status === 503) return { unavailable: true };
    throw e;
  }
}

function Shelf({ c, books, onChanged, setBusy }: { c: Any; books: Any[]; onChanged: () => void; setBusy: (s: string) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const upload = async (files: File[]) => {
    for (const file of files) {
      setBusy(L.sending(file.name));
      try {
        const target = await teacherCall<Any>(`${LIB}/${encodeURIComponent(c.name)}/documents`, 'POST', { filename: file.name, size: file.size });
        const form = new FormData();
        for (const [field, value] of Object.entries(target.fields as Record<string, string>)) form.append(field, value);
        form.append('file', file); // storage needs the file as the last field
        const sent = await fetch(target.url, { method: 'POST', body: form });
        if (!sent.ok) throw new Error(L.refused(sent.status));
        await teacherCall(`${LIB}/${encodeURIComponent(c.name)}/documents/${target.doc_id}/start`, 'POST', {});
        toast(L.reading(file.name));
      } catch (e) { toast(`${file.name}: ${(e as Error).message}`, { tone: 'danger', ms: 6000 }); }
    }
    setBusy('');
    onChanged();
  };
  const removeShelf = async () => {
    const r = await ask({ title: L.removeShelfTitle(c.name), text: L.removeShelfText(c.documents, c.name), confirm: L.removeOk, danger: true,
      fields: [{ name: 'confirm', label: L.typeName(c.name), required: true, placeholder: c.name, maxLength: 40 }] });
    if (!r) return;
    if (r.confirm.trim() !== c.name) { toast(L.mismatch); return; }
    try { await teacherCall(`${LIB}/${encodeURIComponent(c.name)}`, 'DELETE'); toast(L.shelfRemoved, { tone: 'success' }); onChanged(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  const removeBook = async (d: Any) => {
    if (!(await ask({ title: L.removeBookTitle(d.title || d.filename), text: L.removeBookText, confirm: L.removeOk, danger: true }))) return;
    try { await teacherCall(`${LIB}/${encodeURIComponent(c.name)}/documents/${d.id}`, 'DELETE'); toast(L.bookRemoved, { tone: 'success' }); onChanged(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><strong>{c.title && c.title !== c.name ? `${c.title} (${c.name})` : c.name}</strong><Small>{L.shelfLine(c.documents, L.passagesN(num(c.passages), c.passages))}</Small></div>
        <Buttons>
          <input ref={picker} type="file" accept=".pdf,.txt,.md,.markdown,.html,.htm" multiple className="hidden" aria-label={L.addBooksLabel(c.name)}
            onChange={(e) => { const files = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; if (files.length) upload(files); }} />
          <Act onClick={() => picker.current?.click()}>{L.addBooks}</Act>
          <Act danger onClick={removeShelf}>{L.removeShelf}</Act>
        </Buttons>
      </div>
      {books.length ? (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {books.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate" title={d.filename}>{d.title || d.filename}</span>
              <Badge tone={TONE[d.state] ?? 'neutral'}>{L.states[d.state] ?? d.state}</Badge>
              <span className="text-xs text-muted">{d.state === 'ready' ? [d.pages ? L.pages(d.pages) : '', L.passagesN(num(d.passages || 0), d.passages || 0), d.message ?? ''].filter(Boolean).join(' · ') : d.message ?? ''}</span>
              <Act danger onClick={() => removeBook(d)}>{L.remove}</Act>
            </li>
          ))}
        </ul>
      ) : <Small>{L.noBooks}</Small>}
    </Card>
  );
}

export function LibraryPage() {
  const res = useOnce(loadLibrary, []);
  const [busy, setBusy] = useState('');
  const reading = Object.values((res.data?.books ?? {}) as Record<string, Any[]>).some((docs) => docs.some((d) => READING.includes(d.state)));
  useEffect(() => { if (!reading) return; const id = window.setTimeout(res.reload, 4000); return () => window.clearTimeout(id); }, [reading, res.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const addShelf = async () => {
    const r = await ask({ title: L.shelfTitle, text: L.shelfText, confirm: L.create, fields: [
      { name: 'name', label: L.shelfName, required: true, placeholder: L.shelfPlaceholder, maxLength: 40 },
      { name: 'title', label: L.shelfTitleField, placeholder: L.shelfTitlePlaceholder, maxLength: 100 }] });
    if (!r) return;
    try { await teacherCall(LIB, 'POST', { name: r.name.trim(), title: r.title.trim() }); toast(L.created, { tone: 'success' }); res.reload(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <>
      <PageHeader title={S.library.title} description={S.library.description} />
      <Area data={res.data} failed={res.error || undefined} off={res.data?.unavailable ? L.off : false}>
        {(lib) => {
          const { collections, limits, usage } = lib.library;
          return (
            <div className="flex flex-col gap-4">
              <Tiles items={[[L.books, num(usage.documents), L.booksSub(limits.documents, L.shelves(collections.length))], [L.passages, num(usage.passages), L.of(num(limits.passages))],
                [L.space, sizeText(usage.stored_bytes), L.of(`${limits.stored_mb} MB`)], [L.adding, spent(lib.spent_micro), L.ceiling(spent(lib.ceiling_micro))]]} />
              <Small>{L.note}</Small>
              <Buttons><Button size="sm" variant="primary" onClick={addShelf}>{L.newShelf}</Button>{busy ? <Small className="self-center">{busy}</Small> : null}</Buttons>
              {(collections as Any[]).length ? (collections as Any[]).map((c) => <Shelf key={c.name} c={c} books={lib.books[c.name] ?? []} onChanged={res.reload} setBusy={setBusy} />)
                : <Small>{L.empty}</Small>}
            </div>
          );
        }}
      </Area>
    </>
  );
}
