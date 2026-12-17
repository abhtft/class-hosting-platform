import { Monitor, Moon, Sun } from 'lucide-react';
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/dropdown';
import { Button } from '@/components/ui/button';
import { setTheme, useTheme, type Theme } from '@/lib/theme';
import { S } from '@/lib/strings';

export function ThemeMenu() {
  const theme = useTheme();
  const Icon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={S.shell.theme}><Icon /></Button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>{S.shell.theme}</MenuLabel>
        <MenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
          {(['system', 'light', 'dark'] as Theme[]).map((t) => <MenuRadioItem key={t} value={t}>{S.shell.themes[t]}</MenuRadioItem>)}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
