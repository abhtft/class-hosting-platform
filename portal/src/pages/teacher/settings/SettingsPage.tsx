// Settings (decision 4): one page that lists every setting area in three groups with a line on what each holds; an area opens below
// its own header at #/teacher/settings/<area>, with the classic screen inside until it gets a native one.
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { PageHeader } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { Button } from '@/components/ui/button';
import { href, navigate, useRoute } from '@/lib/router';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';

const T = S.settings;
export const SETTING_GROUPS: { group: string; items: { key: string; embed: string }[] }[] = [
  { group: 'people', items: [{ key: 'google', embed: 'google' }, { key: 'admins', embed: 'admins' }, { key: 'team', embed: 'projects' }, { key: 'requests', embed: 'requests' }, { key: 'feedback', embed: 'feedback' }] },
  { group: 'data', items: [{ key: 'storage', embed: 'storage' }, { key: 'exports', embed: 'exports' }] },
  { group: 'platform', items: [{ key: 'worker', embed: 'worker' }, { key: 'version', embed: 'version' }] },
];
const ALL = SETTING_GROUPS.flatMap((g) => g.items);
const OWNER_ONLY_ITEMS = new Set(['google', 'admins', 'exports', 'worker']);

export function SettingsPage() {
  const route = useRoute();
  const staff = useTeacher().data?.staff;
  const isAdmin = staff?.role === 'admin';
  const showItem = (key: string) => (key === 'admins' ? Boolean(staff?.enabled && !isAdmin) : !isAdmin || !OWNER_ONLY_ITEMS.has(key));
  const picked = ALL.find((i) => i.key === route.parts[2] && showItem(i.key));
  if (picked) {
    const [title, text] = T.items[picked.key];
    return (
      <>
        <div className="mb-2"><Button variant="ghost" size="sm" onClick={() => navigate('/teacher/settings')}><ArrowLeft />{T.back}</Button></div>
        <PageHeader title={title} description={text} />
        <LegacyFrame key={picked.embed} target={{ page: 'teacher', embed: picked.embed }} title={`${T.title}: ${title}`} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={T.title} description={T.description} />
      <div className="flex flex-col gap-6">
        {SETTING_GROUPS.map((g) => {
          const visible = g.items.filter((i) => showItem(i.key));
          if (!visible.length) return null;
          return (
            <section key={g.group} aria-labelledby={`settings-${g.group}`}>
              <h2 id={`settings-${g.group}`} className="m-0 mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{T.groups[g.group]}</h2>
              <ul className="m-0 list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface p-0">
                {visible.map((i) => {
                  const [title, text] = T.items[i.key];
                  return (
                    <li key={i.key}>
                      <a href={href(`/teacher/settings/${i.key}`)} className="flex items-center gap-4 px-4 py-3 text-fg no-underline hover:bg-surface-2">
                        <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span><span className="block text-sm text-muted">{text}</span></span>
                        <ChevronRight className="size-4 text-muted" aria-hidden />
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
