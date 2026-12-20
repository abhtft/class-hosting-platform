import { Sparkles } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { S } from '@/lib/strings';
import notes from '@/generated/whats-new.json';

/** The newest notes for the people who use the portal, taken from portal/whats-new.md when the portal is built. */
export function WhatsNew() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={S.shell.whatsNew}><Sparkles /></Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-h-[70vh] overflow-y-auto">
        <h2 className="m-0 mb-3 text-sm font-semibold">{S.whatsNew.title}</h2>
        {notes.length === 0 ? <p className="text-muted m-0">{S.whatsNew.empty}</p> : null}
        {notes.map((section) => (
          <section key={section.title} className="mb-3">
            <h3 className="m-0 mb-1 text-xs font-semibold text-muted">{section.title}</h3>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
              {section.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        ))}
      </PopoverContent>
    </Popover>
  );
}
