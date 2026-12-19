// The frame of every signed-in screen: a sidebar of sections (a sheet on phones), a header with search, the freshness stamp, theme,
// what's new and the account menu, and the page itself. One shell for the teacher and the student, so both feel like one product.
import * as D from '@radix-ui/react-dialog';
import { BookOpen, CircleHelp, Keyboard, LogOut, Menu as MenuIcon, MessageSquarePlus, Search, X } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/dropdown';
import { setPaletteOpen, useCommands } from '@/lib/commands';
import { useShortcuts } from '@/lib/keys';
import { SIDE_PATH, navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { cn } from '@/lib/utils';
import { CommandPalette } from './CommandPalette';
import { FeedbackDialog } from './FeedbackDialog';
import { Freshness } from './Freshness';
import { Shortcuts } from './Shortcuts';
import { ThemeMenu } from './ThemeMenu';
import { WhatsNew } from './WhatsNew';
import { GUIDE, LOGO } from '@/lib/brand';

/** The portal's Help page (web/help.html), next to the new portal's folder. */
const HELP = '../help.html';

export type NavItem = { key: string; label: string; icon: ReactNode; path: string; badge?: number | string; shortcut?: string };

function Nav({ items, active, onPick }: { items: NavItem[]; active: string; onPick?: () => void }) {
  return (
    <nav aria-label={S.shell.nav} className="flex flex-col gap-0.5">
      {items.map((item) => (
        <a
          key={item.key}
          href={`#${item.path}`}
          onClick={onPick}
          aria-current={item.key === active ? 'page' : undefined}
          className={cn(
            'flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-fg [&_svg]:size-4',
            item.key === active && 'bg-surface-2 text-fg font-medium',
          )}
        >
          {item.icon}
          <span className="flex-1">{item.label}</span>
          {item.badge ? <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-fg">{item.badge}</span> : null}
        </a>
      ))}
    </nav>
  );
}

export function AppShell({ side, items, active, title, account, onSignOut, children }: {
  side: 'teacher' | 'student';
  items: NavItem[];
  active: string;
  title: ReactNode;
  account?: string;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [help, setHelp] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const go = useMemo(() => Object.fromEntries(items.filter((i) => i.shortcut).map((i) => [i.shortcut!, () => navigate(i.path)])), [items]);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const openHelp = useCallback(() => setHelp(true), []);
  const openGuide = useCallback(() => { window.open(GUIDE, '_blank', 'noopener'); }, []);
  useShortcuts({ palette: openPalette, help: openHelp, go });
  useCommands(`${side}-pages`, [
    ...items.map((i) => ({ id: `page:${i.key}`, group: 'pages' as const, label: i.label, run: () => navigate(i.path) })),
    { id: 'action:shortcuts', group: 'actions', label: S.shell.shortcuts, run: openHelp },
    { id: 'action:feedback', group: 'actions', label: S.shell.feedback, run: () => setFeedback(true) },
    { id: 'action:help', group: 'actions', label: S.shell.help, run: () => window.open(HELP, '_blank', 'noopener') },
    { id: 'action:guide', group: 'actions', label: S.shell.guide, run: openGuide },
    { id: 'action:signout', group: 'actions', label: VERBS.signOut, run: onSignOut },
  ], [items, onSignOut]);

  const brand = (
    <a href={`#${SIDE_PATH[side]}`} className="flex items-center gap-2 px-3 py-1 text-sm font-semibold text-fg no-underline">
      <img src={LOGO} alt="" aria-hidden="true" className="size-7" />
      <span>{S.app.name}</span>
    </a>
  );

  return (
    <div className="min-h-full bg-bg">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-surface focus:p-2" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{S.app.skip}</a>
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col gap-4 border-r border-border bg-surface p-3 lg:flex">
        {brand}
        <Nav items={items} active={active} />
        <div className="mt-auto px-3 text-xs text-muted">{side === 'teacher' ? S.app.teacher : S.app.student}</div>
      </aside>

      <D.Root open={sheet} onOpenChange={setSheet}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-black/40 lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col gap-4 border-r border-border bg-surface p-3 lg:hidden" aria-describedby={undefined}>
            <div className="flex items-center justify-between">
              {brand}
              <D.Title className="sr-only">{S.shell.menu}</D.Title>
              <D.Close className="rounded-md p-2 text-muted hover:bg-surface-2 cursor-pointer" aria-label={VERBS.close}><X className="size-4" /></D.Close>
            </div>
            <Nav items={items} active={active} onPick={() => setSheet(false)} />
          </D.Content>
        </D.Portal>
      </D.Root>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-[color-mix(in_srgb,var(--ui-bg)_88%,transparent)] px-3 backdrop-blur sm:px-5">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label={S.shell.menu} onClick={() => setSheet(true)}><MenuIcon /></Button>
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</div>
          <button type="button" onClick={openPalette} className="hidden h-9 w-64 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm text-muted hover:bg-surface-2 cursor-pointer sm:flex">
            <Search className="size-4" aria-hidden="true" />
            <span className="flex-1 text-left">{S.shell.searchShort}</span>
            <Kbd>Ctrl K</Kbd>
          </button>
          <Button variant="ghost" size="icon" className="sm:hidden" aria-label={S.shell.searchShort} onClick={openPalette}><Search /></Button>
          <Freshness />
          <WhatsNew />
          <ThemeMenu />
          <Menu>
            <MenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={S.shell.account}>
                <span className="grid size-7 place-items-center rounded-full bg-surface-2 text-xs font-semibold">{(account || side).charAt(0).toUpperCase()}</span>
              </Button>
            </MenuTrigger>
            <MenuContent>
              {account ? <MenuLabel>{account}</MenuLabel> : null}
              <MenuItem onSelect={() => setFeedback(true)}><MessageSquarePlus />{S.shell.feedback}</MenuItem>
              <MenuItem onSelect={openGuide}><BookOpen />{S.shell.guide}</MenuItem>
              <MenuItem asChild><a href={HELP} target="_blank" rel="noopener"><CircleHelp />{S.shell.help}</a></MenuItem>
              <MenuItem onSelect={openHelp}><Keyboard />{S.shell.shortcuts}</MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={onSignOut}><LogOut />{VERBS.signOut}</MenuItem>
            </MenuContent>
          </Menu>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl px-3 py-6 outline-none sm:px-6">{children}</main>
      </div>
      <CommandPalette />
      <Shortcuts open={help} onOpenChange={setHelp} />
      <FeedbackDialog side={side} open={feedback} onOpenChange={setFeedback} areas={items.map((i) => i.label)} area={items.find((i) => i.key === active)?.label ?? S.feedback.other} />
    </div>
  );
}

/** The title row of a page: heading, a line of help, and the page's main actions on the right. */
export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="m-0 text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="m-0 mt-1 text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
