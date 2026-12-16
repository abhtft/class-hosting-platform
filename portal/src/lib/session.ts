import { useSyncExternalStore } from 'react';

// Sign-in sessions. The same sessionStorage keys as the classic pages (session-teacher, session-student), so a teacher signed in on one
// is signed in on the other, and the classic screens shown inside frames share the session.
export type Role = 'teacher' | 'student';

const memory: Record<string, string> = {};
const key = (role: Role) => `session-${role}`;

export function getSession(role: Role): string | null {
  try {
    return sessionStorage.getItem(key(role));
  } catch {
    return memory[key(role)] ?? null;
  }
}

export function setSession(role: Role, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key(role));
    else sessionStorage.setItem(key(role), value);
  } catch {
    if (value === null) delete memory[key(role)];
    else memory[key(role)] = value;
  }
  window.dispatchEvent(new CustomEvent('portal-session', { detail: { role } }));
}

/** The role's session, re-read whenever it changes (sign in, sign out, a 401). */
export function useSession(role: Role) {
  return useSyncExternalStore(
    (fn) => { window.addEventListener('portal-session', fn); window.addEventListener('storage', fn); return () => { window.removeEventListener('portal-session', fn); window.removeEventListener('storage', fn); }; },
    () => getSession(role),
    () => null,
  );
}
