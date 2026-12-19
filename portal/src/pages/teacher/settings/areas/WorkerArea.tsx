// Settings > Worker (the classic Worker tab, native): one small machine, off unless started; its month, time limit and daily start.
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiError } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, teacherCall, useOnce } from '../../projects/details/parts';
import { Area, Tiles } from './common';

const W = S.areas.worker;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the worker record comes from the API as it is
const pad = (h: number) => String(h).padStart(2, '0');

export function WorkerArea() {
  const res = useOnce(() => teacherCall<Any>('/api/admin/worker').then((o): Any => (o.available === false ? { unavailable: true } : o))
    .catch((e): Any => { if (e instanceof ApiError && (e.status === 404 || e.status === 409)) return { unavailable: true }; throw e; }), []);
  const [busy, setBusy] = useState('');
  const moving = ['pending', 'stopping', 'shutting-down'].includes(res.data?.state);
  useEffect(() => { if (!moving) return; const id = window.setTimeout(res.reload, 5000); return () => window.clearTimeout(id); }, [moving, res.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (path: string, body: unknown, message: string) => {
    setBusy(message);
    try { await teacherCall(path, 'POST', body); toast(message, { tone: 'success' }); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
    setBusy('');
    res.reload();
  };
  return (
    <Area data={res.data} failed={res.error || undefined} off={res.data?.unavailable ? W.off : false}>
      {(w) => {
        const on = ['running', 'pending'].includes(w.state);
        const s = w.settings;
        const m = w.month;
        const settings = (body: Any, message: string) => act('/api/admin/worker/settings', body, message);
        return (
          <div className="flex flex-col gap-4">
            <Tiles items={[[W.machine, W.states[w.state] ?? w.state, W.machineSub(w.instance_type, w.disk_gb)],
              [W.hours, W.hoursValue((m.minutes / 60).toFixed(1), (m.cap_minutes / 60).toFixed(0)), m.compute_usd === null ? W.unknown : W.cost(m.compute_usd.toFixed(2), m.disk_usd.toFixed(2))],
              [W.limit, W.limitValue(s.max_minutes), W.limitSub]]} />
            <Small>{W.note}</Small>
            <Buttons>
              <Act disabled={on || Boolean(busy)} onClick={() => act('/api/admin/worker/start', { mode: 'run' }, W.started)}>{W.start}</Act>
              <Act disabled={on || Boolean(busy)} onClick={() => act('/api/admin/worker/start', { mode: 'keep' }, W.kept)}>{W.keep}</Act>
              <Act danger disabled={!on || Boolean(busy)} onClick={() => act('/api/admin/worker/stop', {}, W.stopped)}>{W.stop}</Act>
              {busy ? <Small className="self-center">{busy}</Small> : null}
            </Buttons>
            <p className="m-0 text-sm">{on && w.lease ? W.onSince(dateTime(w.lease.started), w.lease.mode === 'keep', dateTime(w.lease.until)) : W.isOff}</p>
            <Card className="flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div><strong className="text-sm">{W.daily}</strong><Small>{s.daily_enabled ? W.dailyOn(pad(s.hour_utc)) : W.dailyOff}</Small></div>
                <Switch aria-label={W.daily} checked={Boolean(s.daily_enabled)} onCheckedChange={() => settings({ daily_enabled: !s.daily_enabled }, s.daily_enabled ? W.dailyOffDone : W.dailyOnDone)} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Select aria-label={W.hour} className="w-auto" value={s.hour_utc} onChange={(e) => settings({ hour_utc: Number(e.target.value) }, W.hourSaved)}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{W.hourOption(pad(h))}</option>)}</Select>
                <Select aria-label={W.limitField} className="w-auto" value={s.max_minutes} onChange={(e) => settings({ max_minutes: Number(e.target.value) }, W.limitSaved)}>
                  {[30, 60, 120, 180, 360].map((v) => <option key={v} value={v}>{W.minutes(v)}</option>)}</Select>
                <Select aria-label={W.cap} className="w-auto" value={s.monthly_cap_minutes / 60} onChange={(e) => settings({ monthly_cap_minutes: Number(e.target.value) * 60 }, W.capSaved)}>
                  {[10, 20, 40, 80, 160].map((v) => <option key={v} value={v}>{W.capOption(v)}</option>)}</Select>
              </div>
            </Card>
            {w.last ? (
              <Card className="flex flex-col gap-2 p-4">
                <div><strong className="text-sm">{W.last}</strong><Small>{W.lastLine(w.last.started, w.last.seconds, w.last.exit)}</Small></div>
                <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap text-xs">{w.last.output || ''}</pre>
              </Card>
            ) : <Small>{W.noRun}</Small>}
          </div>
        );
      }}
    </Area>
  );
}
