// What a client gets besides leads and a bot (docs/LEADS.md, "The client app"): the links we sent them, and their website addresses.
import { ChevronRight, ExternalLink } from 'lucide-react';
import { Card } from '@/components/ui/card';
import type { ListData } from './data';
import { WORDS } from './words';

const open = 'flex min-h-11 items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-fg no-underline';

/** Only https addresses are drawn: the server refuses others, and this keeps an old or odd record from becoming a script link. */
const safe = (url: string | undefined): url is string => typeof url === 'string' && url.startsWith('https://');

export function LinkCards({ links }: { links: { title: string; url: string }[] }) {
  const shown = links.filter((l) => safe(l.url));
  if (!shown.length) return null;
  return (
    <section aria-labelledby="links" className="flex flex-col gap-2">
      <h2 id="links" className="m-0 text-base font-semibold">{WORDS.links}</h2>
      {shown.map((l) => (
        <a key={`${l.title} ${l.url}`} className={open} href={l.url} target="_blank" rel="noopener noreferrer">
          <span className="min-w-0 flex-1 break-words">{l.title}</span>
          <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
        </a>
      ))}
    </section>
  );
}

export function Websites({ sites }: { sites: ListData['client']['site_info'] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {sites.map((s) => (
        <li key={s.slug}>
          <Card className="flex flex-col gap-2 p-4">
            <h2 className="m-0 text-base font-semibold">{s.name}</h2>
            {safe(s.url) ? <a className={open} href={s.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" aria-hidden="true" />{WORDS.openSite}</a> : null}
            {safe(s.preview_url) ? <a className={open} href={s.preview_url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" aria-hidden="true" />{WORDS.openPreview}</a> : null}
          </Card>
        </li>
      ))}
    </ul>
  );
}
