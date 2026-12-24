// What a client gets besides leads and a bot (docs/LEADS.md, "The client app"): the links we sent them, and their website addresses.
import { ChevronRight, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { call } from './api';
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

type Message = { id: string; site: string; type: string; area: string; summary: string; details: string; created_at: number; done: boolean };

/** What visitors wrote with the Feedback form on the business's sites. */
function VisitorMessages({ client, sites }: { client: string; sites: ListData['client']['site_info'] }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    call<{ messages?: Message[] }>(`/api/client/messages?client=${encodeURIComponent(client)}`)
      .then((d) => { setMessages(d.messages ?? []); setError(''); })
      .catch((e: Error) => setError(e.message));
  }, [client]);
  useEffect(load, [load]);
  const mark = (m: Message) => call(`/api/client/messages/${m.id}?client=${encodeURIComponent(client)}`, { site: m.site, done: !m.done })
    .then(load).catch((e: Error) => setError(e.message));
  return (
    <section aria-labelledby="visitor-messages" className="mt-4 flex flex-col gap-2">
      <h2 id="visitor-messages" className="m-0 text-base font-semibold">{WORDS.visitorMessages}</h2>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      {messages && !messages.length ? <p className="m-0 text-sm text-muted">{WORDS.noMessages}</p> : null}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {(messages ?? []).map((m) => (
          <li key={`${m.site} ${m.id}`}>
            <Card className={`flex flex-col gap-1.5 p-3 text-sm ${m.done ? 'opacity-70' : ''}`}>
              <p className="m-0 break-words font-medium">{m.summary}</p>
              {m.details ? <p className="m-0 whitespace-pre-wrap break-words">{m.details}</p> : null}
              <p className="m-0 text-xs text-muted">{sites.find((s) => s.slug === m.site)?.name ?? m.site} · {new Date(m.created_at * 1000).toLocaleDateString()}</p>
              <Button size="sm" variant="outline" className="self-start" onClick={() => mark(m)}>{m.done ? WORDS.reopen : WORDS.markDone}</Button>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Websites({ client, sites }: { client: string; sites: ListData['client']['site_info'] }) {
  return (
    <>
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
    <VisitorMessages client={client} sites={sites} />
    </>
  );
}
