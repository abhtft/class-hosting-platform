// Read-only update cards and kit status for the React portal, reusing web/updates.js.
import { useEffect, useState } from 'react';
import {
  DISMISS_KEY, LATEST_KEY, cachedRelease, dayOf, homeCard, kitPullRequests, kitStatus, newestKit, notesText, parseRelease,
  portalVersion, validRepo, validVersion, type LatestRelease, type PortalVersionInfo,
} from '@web/updates.js';

export { kitPullRequests, kitStatus, notesText };

const REPO_KEY = 'student-github-repo';
const readStorage = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const writeStorage = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
const fetchJson = (url: string) => fetch(url, { cache: 'no-store', credentials: 'omit' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** Parse github.com/<owner>/<repo> stored on the student page (same localStorage key as web/github.js). */
export function savedStudentRepoBase(): string {
  const raw = readStorage(REPO_KEY).trim();
  const m = raw.match(/^(?:https:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/);
  if (!m || m[2] === '.' || m[2] === '..' || m[1].endsWith('-')) return '';
  return `https://github.com/${m[1]}/${m[2]}`;
}

export async function readKitNotes(version: string): Promise<string> {
  if (!validVersion(version)) return '';
  const file = await fetchJson(`../kits/${version}/kit-version.json`) as { notes?: unknown } | null;
  return typeof file?.notes === 'string' ? file.notes : '';
}

async function readLatest(repo: string, nowMs = Date.now()): Promise<LatestRelease | null> {
  if (!validRepo(repo)) return null;
  const cached = cachedRelease(readStorage(LATEST_KEY), repo, nowMs);
  if (cached) return 'none' in cached ? null : cached;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store' });
    if (res.status === 404) { writeStorage(LATEST_KEY, JSON.stringify({ repo, at: nowMs, release: null })); return null; }
    if (!res.ok) return null;
    const release = parseRelease(await res.json());
    if (!release) return null;
    writeStorage(LATEST_KEY, JSON.stringify({ repo, at: nowMs, release }));
    return release;
  } catch { return null; }
}

export function usePortalUpdates({ askGitHub = false }: { askGitHub?: boolean } = {}) {
  const [info, setInfo] = useState<PortalVersionInfo | null>(null);
  const [newest, setNewest] = useState('');
  const [release, setRelease] = useState<LatestRelease | null>(null);
  const [hidden, setHidden] = useState(() => readStorage(DISMISS_KEY));

  useEffect(() => {
    let alive = true;
    (async () => {
      const [verRaw, idxRaw] = await Promise.all([fetchJson('../version.json'), fetchJson('../kits/index.json')]);
      if (!alive) return;
      const parsed = portalVersion(verRaw);
      setInfo(parsed);
      setNewest(newestKit(idxRaw));
      if (askGitHub && parsed?.repo && parsed.notices) {
        const latest = await readLatest(parsed.repo);
        if (alive) setRelease(latest);
      }
    })();
    return () => { alive = false; };
  }, [askGitHub]);

  const card = homeCard({ info, release, hidden, today: dayOf() });
  const dismiss = () => {
    if (!card) return;
    writeStorage(DISMISS_KEY, card.hideKey);
    setHidden(card.hideKey);
  };
  return { info, newest, release, card, dismiss };
}
