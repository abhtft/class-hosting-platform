import { Command } from 'cmdk';
import * as D from '@radix-ui/react-dialog';
import { useAllCommands, setPaletteOpen, usePaletteOpen, type Command as Cmd } from '@/lib/commands';
import { S } from '@/lib/strings';

const GROUPS: [Cmd['group'], string][] = [['pages', S.palette.pages], ['projects', S.palette.projects], ['actions', S.palette.actions]];

/** Ctrl+K: jump to any page or project, or run an action. */
export function CommandPalette() {
  const open = usePaletteOpen();
  const commands = useAllCommands();
  const run = (c: Cmd) => { setPaletteOpen(false); setTimeout(c.run, 0); };
  return (
    <D.Root open={open} onOpenChange={setPaletteOpen}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <D.Content className="fixed left-1/2 top-[15vh] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-surface shadow-md" aria-describedby={undefined}>
          <D.Title className="sr-only">{S.shell.search}</D.Title>
          <Command label={S.shell.search} className="flex flex-col">
            <Command.Input autoFocus placeholder={S.palette.placeholder} className="h-12 border-b border-border bg-transparent px-4 text-sm outline-none placeholder:text-muted" />
            <Command.List className="max-h-[50vh] overflow-y-auto p-2">
              <Command.Empty className="p-6 text-center text-sm text-muted">{S.palette.empty}</Command.Empty>
              {GROUPS.map(([group, heading]) => {
                const items = commands.filter((c) => c.group === group);
                if (!items.length) return null;
                return (
                  <Command.Group key={group} heading={heading} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted">
                    {items.map((c) => (
                      <Command.Item key={c.id} value={`${c.label} ${c.hint ?? ''} ${c.id}`} keywords={c.keywords} onSelect={() => run(c)} className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-surface-2">
                        <span>{c.label}</span>
                        {c.hint ? <span className="truncate text-xs text-muted">{c.hint}</span> : null}
                      </Command.Item>
                    ))}
                  </Command.Group>
                );
              })}
            </Command.List>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
