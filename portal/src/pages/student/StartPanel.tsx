// "You're approved. Start building." on a project in My projects (the classic web/start_panel.js, native; docs/BETA_ONBOARDING.md). It asks
// one thing, phone or computer, and shows the steps for that door. It folds to one line after the first publish. No token is ever put in a
// link or in the page: the person copies it from the project's own token row.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { HomeSite } from '@/lib/google-home';
import { KIT_FILES, pageFile } from '@/lib/start-here';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';

const P = S.student.startPanel;
const DOOR_KEY = 'start-door-'; // the same key as the classic page
type Door = '' | 'phone' | 'computer';
const remembered = (id: string): Door => { try { const d = localStorage.getItem(DOOR_KEY + id); return d === 'phone' || d === 'computer' ? d : ''; } catch { return ''; } };

/** True once the project was published anywhere: the live site, or the preview (web/start_panel.js published()). */
export function published(site: HomeSite) {
  const r = (site.release ?? {}) as { available?: boolean; history?: unknown[]; candidate?: Record<string, unknown> };
  return Boolean(site.last_deploy_at || (r.available && ((r.history || []).length || Object.keys(r.candidate || {}).length)));
}

let connector: Promise<boolean> | null = null;
/** Whether the platform's Claude connector answers (its public discovery address; 404 while the switch is off). Asked once per page. */
const connectorOn = () => (connector ??= fetch('/.well-known/oauth-authorization-server', { headers: { Accept: 'application/json' } }).then((r) => r.ok).catch(() => false));

export function StartPanel({ site }: { site: HomeSite }) {
  const [door, setDoor] = useState<Door>(() => remembered(site.id));
  const [phoneOn, setPhoneOn] = useState(false);
  useEffect(() => { connectorOn().then(setPhoneOn); }, []);
  if (site.status === 'revoked' || site.archived) return null;
  const preview = Boolean(site.release?.available);
  const finish = preview ? P.finishPreview : P.finishLive;
  const address = `${location.origin}/mcp`;
  const pick = (d: Door) => { try { localStorage.setItem(DOOR_KEY + site.id, d); } catch { /* asked again next time */ } setDoor(d); };
  const inner = (
    <div className="flex flex-col gap-2 text-sm">
      <span>{P.where}</span>
      <div className="flex flex-wrap gap-2" role="group" aria-label={P.group}>
        {(['phone', 'computer'] as const).map((d) => (
          <Button key={d} size="sm" variant={door === d ? 'primary' : 'outline'} aria-pressed={door === d} onClick={() => pick(d)}>{P[d]}</Button>
        ))}
      </div>
      {door === 'phone' && !phoneOn ? <p className="m-0">{P.phoneOff}</p> : null}
      {door === 'phone' && phoneOn ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">{address}</code>
            <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(address).then(() => toast(P.copied, { ms: 1800 }), () => {})}>{P.copyAddress}</Button>
          </div>
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5">{[...P.phoneSteps, finish].map((l) => <li key={l}>{l}</li>)}</ol>
          <p className="m-0 text-xs text-muted">{P.phoneNote}</p>
        </>
      ) : null}
      {door === 'computer' ? (
        <>
          <div><Button asChild size="sm" variant="primary"><a href={pageFile(KIT_FILES.zip)} download="class-platform-starter.zip">{P.kit}</a></Button></div>
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5">{[...P.computerSteps, finish].map((l) => <li key={l}>{l}</li>)}</ol>
          <p className="m-0 text-xs text-muted">{P.computerNote}</p>
        </>
      ) : null}
    </div>
  );
  if (published(site)) {
    return <details className="rounded-md border border-border p-3"><summary className="cursor-pointer text-sm font-medium">{P.folded}</summary><div className="mt-3">{inner}</div></details>;
  }
  return (
    <div className="flex flex-col gap-3 rounded-md border border-success/40 bg-success/10 p-3">
      <strong className="text-sm">{P.approved}</strong>
      {inner}
    </div>
  );
}
