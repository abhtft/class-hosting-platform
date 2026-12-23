// Small pieces the Projects screens share: the state badge, the life line, the feature chips and the card.
import { Badge } from '@/components/ui/badge';
import { ago, day, inTime } from '@/lib/format';
import { featuresOf, projectState, type ProjectState } from '@/lib/projects';
import { href } from '@/lib/router';
import { S } from '@/lib/strings';
import { storeOf } from '@/lib/store';
import { kitStatus } from '@/lib/updates';
import type { Token } from '@/lib/teacher-data';

const P = S.projects;
const TONE: Record<ProjectState, 'success' | 'warning' | 'neutral' | 'danger' | 'outline'> = {
  active: 'success', ending: 'warning', expired: 'neutral', offline: 'outline', revoked: 'danger',
};

export const StateBadge = ({ t }: { t: Token }) => {
  const s = projectState(t);
  return <Badge tone={TONE[s]}>{P.states[s]}</Badge>;
};

export function lifeLine(t: Token): string {
  const s = projectState(t);
  if (s === 'revoked') return P.life.revoked;
  if (s === 'offline') return P.life.offline(day((t.archived_at as number) || (t.offline_at as number) || t.expires_at));
  if (s === 'expired') return P.life.ended(ago(t.expires_at));
  return P.life.ends(inTime(t.expires_at));
}

export const Features = ({ t, newest = '' }: { t: Token; newest?: string }) => {
  const f = featuresOf(t);
  const kit = kitStatus(t.kit, newest);
  const showKit = kit.state === 'behind' || kit.state === 'development';
  const store = storeOf(t);
  if (!f.length && !showKit && !t.store) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {t.store ? <Badge tone={store.tag === 'test' ? 'outline' : 'neutral'} title={P.tagFilter}>{P.tags[store.tag]}</Badge> : null}
      {store.listed ? <Badge tone="success">{P.onStore}</Badge> : null}
      {f.map((k) => <Badge key={k} tone="outline">{P.features[k]}</Badge>)}
      {kit.state === 'behind' ? <Badge tone="warning" title={kit.text}>{S.updates.kitBehind}</Badge> : null}
      {kit.state === 'development' ? <Badge tone="outline" title={kit.text}>{S.updates.kitDev}</Badge> : null}
    </span>
  );
};

export const initials = (t: Token) => (t.student_name || t.slug || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function ProjectCard({ t, waiting, newest = '', query }: { t: Token; waiting: boolean; newest?: string; query?: Record<string, string> }) {
  const name = t.student_name || t.slug;
  return (
    <li>
      <a href={href(`/admin/projects/${t.id}`, query)}
        className="flex h-full flex-col gap-3 rounded-lg border border-border bg-surface p-4 text-fg no-underline shadow-sm transition-colors hover:border-fg/30 hover:bg-surface-2/40">
        <span className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold" aria-hidden>{initials(t)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{name}</span>
            <span className="block truncate text-xs text-muted">{t.slug}</span>
          </span>
          <StateBadge t={t} />
        </span>
        <Features t={t} newest={newest} />
        <span className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>{lifeLine(t)}</span>
          <span>{waiting ? <Badge tone="warning">{P.waiting}</Badge> : t.last_deploy_at ? P.lastDeploy(ago(t.last_deploy_at)) : P.neverDeployed}</span>
        </span>
      </a>
    </li>
  );
}
