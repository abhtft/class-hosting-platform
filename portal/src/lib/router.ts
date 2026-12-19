// Hash links (decision S16): every screen has an address like #/admin/leads/<id> that survives a reload and can be shared or bookmarked.
// Hash routes need nothing from the server or CloudFront.
import { useSyncExternalStore } from 'react';

export type Route = { path: string; parts: string[]; query: URLSearchParams };

/** The two sides' addresses: #/admin for the owner and admins, #/workspace for users (business rename, D5). */
export const SIDE_PATH = { teacher: '/admin', student: '/workspace' } as const;
// Links from before the rename (#/teacher/..., #/student/...) keep working: they open the same screen under the new address.
const LEGACY_TOP: Record<string, string> = { teacher: 'admin', student: 'workspace' };

/** The new address of a link from before the rename, or null when the link is already current. */
export function legacyHash(hash: string): string | null {
  const m = /^#\/(teacher|student)(?=[/?]|$)/.exec(hash);
  return m ? `#/${LEGACY_TOP[m[1]]}${hash.slice(m[0].length)}` : null;
}

export function parseHash(hash: string): Route {
  const raw = (legacyHash(hash) ?? hash).replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = '/' + pathPart.split('/').filter(Boolean).map(decodeURIComponent).join('/');
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(queryPart) };
}

export function href(path: string, query?: Record<string, string | undefined>) {
  const clean = '/' + path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const q = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== '') as [string, string][]).toString();
  return `#${clean}${q ? `?${q}` : ''}`;
}

export function navigate(path: string, query?: Record<string, string | undefined>, { replace = false } = {}) {
  const next = href(path, query);
  if (replace) history.replaceState(null, '', next);
  else history.pushState(null, '', next);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Change only the query part (filters, tabs, selection) without adding a history entry. */
export function setQuery(patch: Record<string, string | undefined>) {
  const route = parseHash(location.hash);
  const query = Object.fromEntries(route.query.entries());
  navigate(route.path, { ...query, ...patch }, { replace: true });
}

const subscribe = (fn: () => void) => {
  window.addEventListener('hashchange', fn);
  window.addEventListener('popstate', fn);
  return () => {
    window.removeEventListener('hashchange', fn);
    window.removeEventListener('popstate', fn);
  };
};

let cachedHash = '';
let cached: Route = parseHash('');
const snapshot = () => {
  if (location.hash !== cachedHash) {
    cachedHash = location.hash;
    cached = parseHash(cachedHash);
  }
  return cached;
};

export const useRoute = () => useSyncExternalStore(subscribe, snapshot, snapshot);
