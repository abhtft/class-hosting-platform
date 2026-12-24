// Speech to text with the browser's own recognition (the Web Speech API), a smaller copy of Studio's frontend/src/speech.ts.
// Chrome sends the audio to Google and Safari to Apple; the platform receives only the words, when the person presses Send.
import { useCallback, useEffect, useRef, useState } from 'react';

export type SpeechLang = 'en-IN' | 'hi-IN';
const LANG_KEY = 'leads-voice-lang';

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechSupported = () => recognitionCtor() !== null;

export function readSpeechLang(): SpeechLang {
  try { return localStorage.getItem(LANG_KEY) === 'hi-IN' ? 'hi-IN' : 'en-IN'; } catch { return 'en-IN'; }
}

export function saveSpeechLang(lang: SpeechLang) {
  try { localStorage.setItem(LANG_KEY, lang); } catch { /* private window */ }
}

export function speechErrorText(code: string): string {
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'The microphone is blocked. Allow it in the browser’s site settings, then try again.';
  if (code === 'audio-capture') return 'No microphone was found.';
  if (code === 'network') return 'Voice needs the internet. Check the connection and try again.';
  return 'Could not hear that. Try again.';
}

/** One phrase at a time: listening stops by itself after a pause (continuous mode repeats words on some Android phones). */
export function useSpeech(onFinal: (text: string) => void, lang: SpeechLang) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const current = useRef<Recognition | null>(null);
  const heard = useRef(onFinal);
  heard.current = onFinal;

  const stop = useCallback(() => current.current?.stop(), []);
  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    current.current?.abort();
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.onresult = (event) => {
      let live = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) heard.current(text);
        else live += text;
      }
      setInterim(live);
    };
    rec.onerror = (event) => {
      if (event.error !== 'aborted' && event.error !== 'no-speech') setError(speechErrorText(event.error));
    };
    rec.onend = () => {
      setListening(false);
      setInterim('');
      if (current.current === rec) current.current = null;
    };
    current.current = rec;
    setError('');
    setInterim('');
    try {
      rec.start();
      setListening(true);
    } catch {
      setError(speechErrorText('unknown'));
    }
  }, [lang]);
  useEffect(() => () => current.current?.abort(), []); // leaving the screen stops the microphone

  return { listening, interim, error, start, stop };
}
