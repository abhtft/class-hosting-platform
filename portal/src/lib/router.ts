// Hash links (decision S16): every screen has an address like #/teacher/leads/<id> that survives a reload and can be shared or bookmarked.
// Hash routes need nothing from the server or CloudFront.
import { useSyncExternalStore } from 'react';

export type Route = { path: string; parts: string[]; query: URLSearchParams };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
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
