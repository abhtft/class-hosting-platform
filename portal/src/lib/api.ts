// The portal API, exactly as the classic pages call it (web/common.js api()): JSON in and out, the role's session as the Bearer token,
// and window.PORTAL_API in front of the path when the API lives elsewhere.
import { getSession, setSession, type Role } from './session';
import { S } from './strings';

declare global {
  interface Window { PORTAL_API?: string }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type ApiOptions = { method?: string; body?: unknown; role?: Role; keepalive?: boolean; signal?: AbortSignal };

export const apiUrl = (path: string) => (window.PORTAL_API || '') + path;

export async function api<T = Record<string, unknown>>(path: string, { method = 'GET', body, role, keepalive, signal }: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = role && getSession(role);
  if (token) headers.authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), keepalive, signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, S.errors.offline);
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 401 && role) setSession(role, null); // the session ended: back to the sign-in screen
  if (!response.ok) throw new ApiError(response.status, String(data.error || S.errors.failed(response.status)));
  return data as T;
}

/** Download a file the API returns (CSV exports): fetch with the session, then save through a temporary link. */
export async function download(path: string, role: Role, filename: string) {
  const token = getSession(role);
  const response = await fetch(apiUrl(path), { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new ApiError(response.status, S.errors.failed(response.status));
  const url = URL.createObjectURL(await response.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
