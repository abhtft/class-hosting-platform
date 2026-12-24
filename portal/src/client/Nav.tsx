// The buttons at the bottom of the client app. A person sees only what they have: a section without anything to show has no button.
import type { ReactNode } from 'react';

export type NavItem<T extends string> = { key: T; label: string; icon: ReactNode };

export function NavBar<T extends string>({ items, current, onPick }: { items: NavItem<T>[]; current: T; onPick: (key: T) => void }) {
  return (
    <nav aria-label="Sections" className="flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
      {items.map((item) => (
        <button key={item.key} type="button" aria-current={item.key === current ? 'page' : undefined} onClick={() => onPick(item.key)}
          className={`flex min-h-14 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 border-0 bg-transparent text-xs [&_svg]:size-5 ${item.key === current ? 'font-semibold text-fg' : 'text-muted'}`}>
          {item.icon}
          {item.label}
        </button>
      ))}
    </nav>
  );
}
