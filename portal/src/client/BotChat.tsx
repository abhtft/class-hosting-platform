// A client tries their own bot on the phone, by typing or speaking (docs/CLIENT_CHAT.md). The conversation is kept on this device only and
// sent back as history; the server keeps no words.
import { LogOut, Mic, RotateCcw, Send, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { useWide } from '@/lib/use-wide';
import { call, leave } from './api';
import { readSpeechLang, saveSpeechLang, speechSupported, useSpeech } from './speech';
import { WORDS } from './words';

export type Bot = { id: string; name: string; live: boolean; numbers?: { messages: number; answered: number; handover: number; lead_signals: number } };
export type Turn = { c: string; b: string; d?: string; o?: string };
type Answer = { reply: string; handover?: boolean; department?: string; offered?: string };

const MAX_CHARS = 1000; // client_chat.MAX_CHARS
const KEEP = 30; // turns kept on the device
const keyFor = (email: string, bot: string) => `leads-chat:${email}:${bot}`;

export function readTurns(email: string, bot: string): Turn[] {
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(email, bot)) || '[]');
    return Array.isArray(saved) ? saved.filter((t) => typeof t?.c === 'string' && typeof t?.b === 'string').slice(-KEEP) : [];
  } catch {
    return [];
  }
}

function keepTurns(email: string, bot: string, turns: Turn[]) {
  try {
    if (turns.length) localStorage.setItem(keyFor(email, bot), JSON.stringify(turns.slice(-KEEP)));
    else localStorage.removeItem(keyFor(email, bot));
  } catch { /* private window or full: the chat stays on screen only */ }
}

const bubble = 'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[15px] leading-snug';

export function BotChat({ email, bots, footer }: { email: string; bots: Bot[]; footer?: ReactNode }) {
  const [botId, setBotId] = useState(bots[0].id);
  const bot = bots.find((b) => b.id === botId) ?? bots[0];
  const [turns, setTurns] = useState(() => readTurns(email, bot.id));
  const [text, setText] = useState('');
  const [sending, setSending] = useState('');
  const [error, setError] = useState('');
  const [lang, setLang] = useState(readSpeechLang);
  const end = useRef<HTMLDivElement>(null);
  const chat = useRef(0); // answers that arrive after the bot was switched or the chat cleared are dropped
  const big = useWide();
  const speech = useSpeech(useCallback((words: string) => setText((t) => `${t.trim()} ${words.trim()}`.trim().slice(0, MAX_CHARS)), []), lang);

  useEffect(() => { document.title = bot.name; }, [bot.name]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns, sending, error]);

  function open(next: string, fresh: Turn[]) {
    chat.current += 1;
    speech.stop();
    setBotId(next);
    setTurns(fresh);
    setText('');
    setSending('');
    setError('');
  }

  async function send() {
    const words = text.trim();
    if (!words || sending || !bot.live) return;
    speech.stop();
    const mine = chat.current;
    setSending(words);
    setText('');
    setError('');
    try {
      const answer = await call<Answer>('/api/client/chat', { bot: bot.id, text: words, history: turns.slice(-6) });
      if (mine !== chat.current) return;
      const next = [...turns, { c: words, b: answer.reply, ...(answer.department ? { d: answer.department } : {}), ...(answer.offered ? { o: answer.offered } : {}) }];
      setTurns(next);
      keepTurns(email, bot.id, next);
    } catch (e) {
      if (mine !== chat.current) return;
      setText(words); // nothing is lost: the person presses Send again
      setError((e as Error).message);
    }
    setSending('');
  }

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          {bots.length > 1 ? (
            <Select aria-label="Bot" value={bot.id} onChange={(e) => open(e.target.value, readTurns(email, e.target.value))}>
              {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          ) : <h1 className="m-0 truncate text-lg font-semibold">{bot.name}</h1>}
        </div>
        <Button size="icon" variant="ghost" aria-label="New chat" disabled={!turns.length && !sending} onClick={() => { keepTurns(email, bot.id, []); open(bot.id, []); }}><RotateCcw /></Button>
        <Button size="icon" variant="ghost" aria-label="Sign out" onClick={leave}><LogOut /></Button>
      </header>
      <p className="m-0 bg-surface-2 px-3 py-1.5 text-center text-xs text-muted">{WORDS.testNote}</p>
      {bot?.numbers ? <p className="m-0 border-b border-border px-3 py-1.5 text-center text-xs">{WORDS.numbers(bot.numbers)}</p> : null}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-3" role="log" aria-label="Conversation" tabIndex={0}>
        {!bot.live ? <p className="m-0 text-center text-sm text-muted">{WORDS.notLive}</p>
          : !turns.length && !sending ? <p className="m-0 text-center text-sm text-muted">{WORDS.askHint}</p> : null}
        {turns.map((t, i) => (
          <div key={i} className="flex flex-col gap-2">
            <p className={`m-0 self-end bg-primary text-primary-fg ${bubble}`}>{t.c}</p>
            <p className={`m-0 self-start border border-border bg-surface ${bubble}`}>{t.b}</p>
          </div>
        ))}
        {sending ? (
          <>
            <p className={`m-0 self-end bg-primary text-primary-fg ${bubble}`}>{sending}</p>
            <p role="status" className={`m-0 self-start border border-border bg-surface text-muted ${bubble}`}>Typing…</p>
          </>
        ) : null}
        <div ref={end} />
      </div>

      <div className="border-t border-border px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {error || speech.error ? <p role="alert" className="m-0 mb-1 text-sm text-danger">{error || speech.error}</p> : null}
        {speech.listening ? <p role="status" className="m-0 mb-1 text-sm text-muted">{speech.interim || 'Listening…'}</p> : null}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
          {speechSupported() ? (
            <>
              <Button size="icon" variant="outline" className="size-11" aria-label={lang === 'hi-IN' ? 'हि: voice is Hindi, change to English' : 'EN: voice is English, change to Hindi'}
                onClick={() => { const next = lang === 'hi-IN' ? 'en-IN' : 'hi-IN'; speech.stop(); setLang(next); saveSpeechLang(next); }}>{lang === 'hi-IN' ? 'हि' : 'EN'}</Button>
              <Button size="icon" variant={speech.listening ? 'danger' : 'outline'} className="size-11" aria-label={speech.listening ? 'Stop listening' : 'Speak'} aria-pressed={speech.listening}
                disabled={!bot.live} onClick={speech.listening ? speech.stop : speech.start}>{speech.listening ? <Square /> : <Mic />}</Button>
            </>
          ) : null}
          <textarea aria-label="Message" rows={Math.min(4, Math.max(1, Math.ceil(text.length / 30)))} maxLength={MAX_CHARS} value={text} disabled={!bot.live}
            placeholder={speechSupported() ? 'Type or speak' : 'Type a message'}
            className="min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-border bg-surface px-3 py-2.5 text-base text-fg"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (big && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <Button type="submit" size="icon" variant="primary" className="size-11 rounded-full" aria-label="Send" disabled={!text.trim() || !!sending || !bot.live}><Send /></Button>
        </form>
      </div>
      {footer}
    </div>
  );
}
