// Projects (decision 7, S18): every student site as cards or a table, with search, filter and sort in the address (#/admin/projects?q=
// &filter=&sort=&view=). The table selects several projects to extend, take offline, bring online or export at once. A project opens its
// own page at #/admin/projects/<id>.
import type { RowSelectionState } from '@tanstack/react-table';
import { Download, FolderKanban, LayoutGrid, Plus, Rows3, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { useCommands } from '@/lib/commands';
import { saveCsv } from '@/lib/exports';
import { FILTERS, SORTS, projectsCsv, shownProjects, waitingSet } from '@/lib/projects';
import { navigate, setQuery, useRoute } from '@/lib/router';
import { TAGS } from '@/lib/store';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { usePortalUpdates } from '@/lib/updates';
import { cn } from '@/lib/utils';
import { setOffline } from './actions';
import { CreateDialog, ExtendDialog } from './dialogs';
import { ProjectCard } from './parts';
import { ProjectsTable } from './ProjectsTable';
import { ProjectPage } from './ProjectPage';

const P = S.projects;

export function ProjectsPage() {
  const route = useRoute();
  const id = route.parts[2];
  const query = Object.fromEntries(route.query.entries());
  return (
    <>
      <ProjectList query={query} />
      {id ? <ProjectPage id={id} onClose={() => navigate('/admin/projects', query)} /> : null}
    </>
  );
}

function ProjectList({ query }: { query: Record<string, string> }) {
  const route = useRoute();
  const teacher = useTeacher();
  const { newest } = usePortalUpdates();
  const q = route.query.get('q') ?? '';
  const filter = route.query.get('filter') ?? 'all';
  const sort = route.query.get('sort') ?? 'recent';
  const tag = route.query.get('tag') ?? '';
  const view = route.query.get('view') === 'table' ? 'table' : 'grid';
  const [text, setText] = useState(q);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [creating, setCreating] = useState(route.query.get('new') === '1');
  const [extending, setExtending] = useState<string[]>([]);

  useEffect(() => { setText(q); }, [q]);
  useEffect(() => {
    const timer = setTimeout(() => { if (text !== q) setQuery({ q: text || undefined }); }, 250);
    return () => clearTimeout(timer);
  }, [text, q]);

  const all = teacher.data?.tokens ?? [];
  const rows = useMemo(() => shownProjects(teacher.data, { q, filter, sort, tag }), [teacher.data, q, filter, sort, tag]);
  const tagged = all.some((t) => t.store); // a platform from before the tag has none
  const waiting = useMemo(() => waitingSet(teacher.data), [teacher.data]);
  const selected = rows.filter((t) => selection[t.id]);
  const byId = new Map(all.map((t) => [t.id, t]));

  useCommands('projects-actions', [
    { id: 'project:new', group: 'actions' as const, label: P.newProject, run: () => setCreating(true) },
    ...FILTERS.map(([key]) => ({ id: `projects:${key}`, group: 'pages' as const, label: `${P.title}: ${P.filters[key]}`, run: () => setQuery({ filter: key === 'all' ? undefined : key }) })),
  ], []);

  const exportRows = (list = rows) => { saveCsv('projects', projectsCsv(list)); toast(P.exported(list.length), { tone: 'success' }); };

  return (
    <>
      <PageHeader title={P.title} description={P.description} actions={
        <>
          <Button variant="ghost" onClick={() => exportRows()} disabled={!rows.length}><Download />{P.bulk.exportCsv}</Button>
          <Button variant="primary" onClick={() => setCreating(true)}><Plus />{P.newProject}</Button>
        </>
      } />

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <label className="relative flex-1">
          <span className="sr-only">{P.search}</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" className="pl-8" placeholder={P.search} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div role="group" aria-label={P.filter} className="flex flex-wrap gap-2">
          {FILTERS.map(([key]) => {
            const on = filter === key;
            return (
              <button key={key} type="button" aria-pressed={on} onClick={() => setQuery({ filter: key === 'all' ? undefined : key })}
                className={cn('h-8 rounded-full border px-3 text-sm transition-colors', on ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface hover:bg-soft')}>
                {P.filters[key]}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          {tagged ? (
            <Select className="h-8 w-auto" aria-label={P.tagFilter} value={tag} onChange={(e) => setQuery({ tag: e.target.value || undefined })}>
              <option value="">{P.anyTag}</option>
              {TAGS.map((v) => <option key={v} value={v}>{P.tags[v]}</option>)}
            </Select>
          ) : null}
          <label className="flex items-center gap-2 text-sm"><span className="sr-only">{P.sort}</span>
            <Select className="h-8 w-auto" aria-label={P.sort} value={sort} onChange={(e) => setQuery({ sort: e.target.value === 'recent' ? undefined : e.target.value })}>
              {SORTS.map(([key]) => <option key={key} value={key}>{P.sorts[key]}</option>)}
            </Select>
          </label>
          <div role="group" aria-label={P.view} className="inline-flex rounded-md border border-border bg-surface p-0.5">
            <Button size="sm" variant={view === 'grid' ? 'secondary' : 'ghost'} aria-pressed={view === 'grid'} aria-label={P.views.grid} onClick={() => setQuery({ view: undefined })}><LayoutGrid /></Button>
            <Button size="sm" variant={view === 'table' ? 'secondary' : 'ghost'} aria-pressed={view === 'table'} aria-label={P.views.table} onClick={() => setQuery({ view: 'table' })}><Rows3 /></Button>
          </div>
        </div>
      </div>

      {teacher.error && !teacher.data ? <ErrorState error={teacher.error} onRetry={teacher.reload} />
        : !teacher.data ? <Loading />
        : !all.length ? (
          <Empty icon={<FolderKanban />} title={P.empty.title} action={<Button variant="primary" onClick={() => setCreating(true)}><Plus />{P.newProject}</Button>}>{P.empty.text}</Empty>
        ) : !rows.length ? (
          <Empty icon={<Search />} title={P.empty.none} action={<Button onClick={() => setQuery({ q: undefined, filter: undefined, tag: undefined })}>{P.empty.clear}</Button>} />
        ) : (
          <>
            <p className="mb-2 text-xs text-muted" aria-live="polite">{P.count(rows.length, all.length)}</p>
            {view === 'table' ? (
              <>
                {selected.length ? (
                  <div className="sticky top-14 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2 shadow-sm" role="toolbar" aria-label={P.bulk.selected(selected.length)}>
                    <span className="px-2 text-sm font-medium">{P.bulk.selected(selected.length)}</span>
                    <Button size="sm" onClick={() => setExtending(selected.map((t) => t.id))}>{P.bulk.extend}</Button>
                    <Button size="sm" onClick={() => { setOffline(teacher, selected, true); setSelection({}); }}>{P.bulk.offline}</Button>
                    <Button size="sm" onClick={() => { setOffline(teacher, selected, false); setSelection({}); }}>{P.bulk.online}</Button>
                    <Button size="sm" onClick={() => exportRows(selected)}><Download />{P.bulk.exportCsv}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelection({})}>{P.bulk.clear}</Button>
                  </div>
                ) : null}
                <ProjectsTable rows={rows} selection={selection} onSelection={setSelection} query={query} />
              </>
            ) : (
              <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3" aria-label={P.title}>
                {rows.map((t) => <ProjectCard key={t.id} t={t} waiting={waiting.has(t.id) || t.regen?.state === 'pending'} newest={newest} query={query} />)}
              </ul>
            )}
          </>
        )}

      <CreateDialog open={creating} onOpenChange={(v) => { setCreating(v); if (!v && route.query.get('new')) setQuery({ new: undefined }); }} onDone={() => teacher.reload()} />
      <ExtendDialog projects={extending.map((i) => byId.get(i)).filter(Boolean) as never} onOpenChange={(v) => { if (!v) setExtending([]); }} onDone={() => { setSelection({}); teacher.reload(); }} />
    </>
  );
}
