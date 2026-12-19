// Draws the question asked with ask() (lib/ask.ts): the fields, Cancel and the confirm button.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { answer, useAsk, type AskField } from '@/lib/ask';
import { VERBS } from '@/lib/strings';

const start = (fields: AskField[]) => Object.fromEntries(fields.map((f) => [f.name, f.value === undefined ? '' : String(f.value)]));

export function AskHost() {
  const q = useAsk();
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!q) return;
    const v = start(q.fields ?? []);
    for (const f of q.fields ?? []) if (f.follows && !v[f.name]) v[f.name] = f.follows.by[v[f.follows.field]]?.value ?? '';
    setValues(v);
  }, [q]);
  if (!q) return null;
  const fields = q.fields ?? [];
  const set = (name: string, value: string) => setValues((prev) => {
    const out = { ...prev, [name]: value };
    for (const f of fields) {
      if (f.follows?.field !== name) continue;
      const before = f.follows.by[prev[name]];
      if (!prev[f.name] || (before && prev[f.name] === before.value)) out[f.name] = f.follows.by[value]?.value ?? '';
    }
    return out;
  });
  const control = (f: AskField) => {
    const common = { name: f.name, value: values[f.name] ?? '', required: f.required, placeholder: f.placeholder, maxLength: f.maxLength };
    if (f.options) return <Select {...common} onChange={(e) => set(f.name, e.target.value)}>{f.options.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}</Select>;
    if (f.type === 'textarea') return <Textarea {...common} rows={4} onChange={(e) => set(f.name, e.target.value)} />;
    const list = f.follows ? `ask-list-${f.name}` : undefined;
    return (
      <>
        <Input {...common} type={f.type ?? 'text'} min={f.min} max={f.max} step={f.step} list={list} autoComplete="off" onChange={(e) => set(f.name, e.target.value)} />
        {f.follows ? <datalist id={list}>{(f.follows.by[values[f.follows.field]]?.suggestions ?? []).map((s) => <option key={s} value={s} />)}</datalist> : null}
      </>
    );
  };
  return (
    <Dialog open onOpenChange={(v) => { if (!v) answer(q.id, null); }}>
      <DialogContent title={q.title} description={q.text}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); answer(q.id, values); }}>
          {fields.map((f) => <Label key={f.name}>{f.label}{control(f)}</Label>)}
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button type="submit" variant={q.danger ? 'danger' : 'primary'}>{q.confirm}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
