// Settings > Exports (the classic Exports tab, native): each CSV with what it holds, Download, and when it was last downloaded.
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { collectExport, saveCsv } from '@/lib/exports';
import { day } from '@/lib/format';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, teacherCall, useOnce } from '../../projects/details/parts';
import { Area } from './common';

const E = S.areas.exports;
type Entry = { name: string; title: string; about: string; columns: string[]; personal?: boolean; last?: { at: number; rows: number } | null };

export function ExportsArea() {
  const res = useOnce(() => teacherCall<{ exports: Entry[]; limits: { per_hour: number } }>('/api/admin/exports'), []);
  const [busy, setBusy] = useState('');
  const run = async (entry: Entry, params: Record<string, string> = {}) => {
    const key = entry.name === 'sites-status' ? 'projects' : entry.name === 'leads-sites' ? 'sites' : 'leads';
    const [one, many] = E.labels[key];
    setBusy(entry.name);
    try {
      const { csv, rows } = await collectExport(entry.name, params, (n, total) => toast(E.collecting(n, total, many), { ms: 1500 }));
      if (!rows) toast(E.nothing);
      else { saveCsv(entry.name, csv); toast(E.done(rows, rows === 1 ? one : many, Boolean(entry.personal)), { tone: 'success', ms: 6000 }); }
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
    setBusy('');
    res.reload();
  };
  return (
    <Area data={res.data} failed={res.error || undefined}>
      {(d) => (
        <div className="flex flex-col gap-3">
          <Small>{E.intro(d.limits.per_hour)}</Small>
          {d.exports.map((entry) => (
            <Card key={entry.name} className="flex flex-col gap-2 p-4">
              <div className="flex flex-wrap items-center gap-2"><strong>{entry.title}</strong>
                <Badge tone={entry.personal ? 'danger' : 'success'}>{entry.personal ? E.personal : E.nonPersonal}</Badge></div>
              <p className="m-0 text-sm">{entry.about}</p>
              <Small>{E.columns(entry.columns.join(', '))}</Small>
              <Buttons>
                <Act disabled={Boolean(busy)} onClick={() => run(entry)}>{busy === entry.name ? E.working : E.download}</Act>
                {entry.name === 'sites-status' ? <span title={E.withoutLiveTitle}><Act disabled={Boolean(busy)} onClick={() => run(entry, { live: '0' })}>{E.withoutLive}</Act></span> : null}
                <Small className="self-center">{entry.last ? E.last(day(entry.last.at), entry.last.rows) : E.never}</Small>
              </Buttons>
            </Card>
          ))}
        </div>
      )}
    </Area>
  );
}
