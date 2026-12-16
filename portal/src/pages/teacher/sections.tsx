// Screens that still show the classic page inside a frame (LegacyFrame). Each moves to a native screen in its own step.
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { PageHeader } from '@/components/shell/AppShell';
import { navigate } from '@/lib/router';

export type SubTab = { key: string; label: string; embed: string };

/** A page made of classic tabs: native tab buttons on top, the classic screen of the picked one below. Address: #/teacher/<page>/<tab>. */
export function LegacyTabs({ page, title, description, tabs, current }: { page: string; title: string; description?: string; tabs: SubTab[]; current?: string }) {
  const picked = tabs.find((t) => t.key === current) ?? tabs[0];
  return (
    <>
      <PageHeader title={title} description={description} />
      {tabs.length > 1 ? (
        <Tabs value={picked.key} onValueChange={(v) => navigate(`/teacher/${page}/${v}`)}>
          <TabsList className="mb-4 flex-wrap h-auto">
            {tabs.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      ) : null}
      <LegacyFrame key={picked.embed} target={{ page: 'teacher', embed: picked.embed }} title={`${title}: ${picked.label}`} />
    </>
  );
}
