// Storage for the whole platform (the classic Storage tab, native; in Settings and in Insights): sizes and counts, never the content.
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { ApiError } from '@/lib/api';
import { ask } from '@/lib/ask';
import { num } from '@/lib/format';
import { href } from '@/lib/router';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { Act, MB, Meter, Small, mb, teacherCall, useOnce } from '../../projects/details/parts';
import { Area, Tiles } from './common';

const T = S.areas.storage;
const ST = S.details.storage;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the storage overview comes from the API as it is

export function StorageArea() {
  const teacher = useTeacher();
  const res = useOnce(() => teacherCall<Any>('/api/admin/storage').catch((e): Any => { if (e instanceof ApiError && e.status === 503) return { unavailable: true }; throw e; }), []);
  const clear = async (r: Any) => {
    const a = await ask({ title: ST.clearTitle(r.slug), text: ST.clearText, confirm: ST.clearOk, danger: true, fields: [
      { name: 'scope', label: ST.scope, options: ST.scopes, value: 'all' }, { name: 'confirm', label: S.details.typeName(r.slug), required: true, placeholder: r.slug, maxLength: 40 }] });
    if (!a) return;
    if (a.confirm.trim() !== r.slug) { toast(ST.mismatch); return; }
    try {
      const { cleared } = await teacherCall<{ cleared: { items: number; files: number } }>(`/api/admin/tokens/${r.id}/storage/clear`, 'POST', { scope: a.scope });
      toast(ST.cleared(cleared.items, cleared.files), { tone: 'success' });
      res.reload();
      await teacher.reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Area data={res.data} failed={res.error || undefined} off={res.data?.unavailable || (res.data && !res.data.totals) ? T.off : false}>
      {({ students, totals }) => (
        <>
          <Tiles items={[[T.using, num(totals.enabled), T.usingSub(totals.students)], [T.records, num(totals.items), `${mb(totals.data_bytes)} MB`],
            [T.files, num(totals.files), `${mb(totals.files_bytes)} MB`], [T.cleanup, num(totals.inactive_with_data), T.cleanupSub(totals.inactive_with_data)]]} />
          <Small className="mb-3">{T.privacy}</Small>
          {(students as Any[]).length ? (
            <Card className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead><tr>{T.head.map((h, i) => <th key={i} className="border-b border-border px-3 py-2 text-left text-xs font-medium text-muted">{h}</th>)}</tr></thead>
                <tbody>
                  {(students as Any[]).map((r) => (
                    <tr key={r.id}>
                      <td className="border-b border-border px-3 py-2"><a href={href(`/admin/projects/${r.id}`)} className="text-fg">{r.student_name || r.slug}</a>{r.student_name && r.student_name !== r.slug ? <span className="block text-xs text-muted">{r.slug}</span> : null}</td>
                      <td className="border-b border-border px-3 py-2">{r.inactive ? <Badge tone="warning">{T.cleanup}</Badge> : r.enabled ? <Badge tone="success">{T.on}</Badge> : <Badge tone="outline">{T.offBadge}</Badge>}</td>
                      <td className="min-w-40 border-b border-border px-3 py-2"><Meter label={T.records} used={r.usage.data_bytes} limit={r.limits.data_mb * MB} text={`${mb(r.usage.data_bytes)} / ${r.limits.data_mb} MB`} /></td>
                      <td className="min-w-40 border-b border-border px-3 py-2"><Meter label={T.files} used={r.files.bytes} limit={r.limits.files_mb * MB} text={`${mb(r.files.bytes)} / ${r.limits.files_mb} MB`} /></td>
                      <td className="border-b border-border px-3 py-2 text-xs text-muted">{T.ops(num(r.usage.ops_used), num(r.limits.ops_limit))}</td>
                      <td className="border-b border-border px-3 py-2 text-right">{r.holds_data ? <Act danger onClick={() => clear(r)}>{T.clear}</Act> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : <Small>{T.none}</Small>}
        </>
      )}
    </Area>
  );
}
