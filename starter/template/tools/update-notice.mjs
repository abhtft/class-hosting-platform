// Tells the student, in one line, when a newer class kit is available (or when theirs is too old). Used by `npm run check`, `npm run deploy`
// and the editor's MCP server. It never changes anything: updating is `npm run kit update`.
// It offers RELEASED kits only (kits/index.json on the portal); a development kit is offered only with PLATFORM_KIT_CHANNEL=dev.
//
// Quiet by design: it asks the portal at most once a day (the answer is kept in .platform-notice.json), waits at most 2 seconds, says nothing
// when offline, and prints only for a person at a terminal (not in CI, not when output is piped), so logs and scripts stay clean.
//   PLATFORM_NOTICE=off     never
//   PLATFORM_NOTICE=force   also when output is piped (used by tests)
//   PLATFORM_PORTAL=<url>   ask another portal than the one in platform.json (used by tests)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DAY_MS = 24 * 3600 * 1000;
const TIMEOUT_MS = 2000;
const CACHE = '.platform-notice.json';
const SAFE_SCRIPT = /^node (tools\/[\w.-]+\.mjs|portal-deploy\.mjs)( [\w .-]+)?$/; // the only kind of command `update` will ever add to package.json

/** -1, 0 or 1 for dotted numeric versions ("1.10.0" is newer than "1.9.0"). Anything unparseable counts as 0.
 *  A pre-release ("2.21.0-dev") is older than its release ("2.21.0") and newer than the release before ("2.20.0"). */
export function compareVersions(a, b) {
  const [coreA, preA = ''] = String(a || '0').split(/-(.*)/s);
  const [coreB, preB = ''] = String(b || '0').split(/-(.*)/s);
  const x = coreA.split('.').map((n) => parseInt(n, 10) || 0);
  const y = coreB.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (preA === preB) return 0;
  if (!preA || !preB) return preA ? -1 : 1; // the release wins over its own pre-release
  return preA < preB ? -1 : 1;
}

/** A released kit version: no pre-release part ("2.21.0" yes, "2.21.0-dev" no). */
export const isRelease = (version) => /^\d+\.\d+\.\d+$/.test(String(version || ''));

/** The newest released version: from kits/index.json when the portal keeps one, otherwise the root kit when it is a release. '' when none. */
export function newestRelease(root, index) {
  const listed = (Array.isArray(index?.released) ? index.released : []).map((r) => String(r?.version ?? r)).filter(isRelease);
  return listed.sort((a, b) => compareVersions(b, a))[0] ?? (isRelease(root?.kitVersion) ? root.kitVersion : '');
}

const readJson = (path, fallback = {}) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; } };

/** The package.json scripts the portal says belong to the kit that this project does not have yet: { name: command }. */
export function missingScripts(root, remote) {
  const have = readJson(join(root, 'package.json')).scripts ?? {};
  return Object.fromEntries(Object.entries(remote?.scripts ?? {}).filter(([name, command]) => !(name in have) && /^[a-z][a-z0-9:-]*$/.test(name) && SAFE_SCRIPT.test(String(command))));
}

/** Where this project stands against the portal's kit: { mine, latest, minKit, tooOld, newer, missing }, or null when the portal cannot be asked.
 *  `fresh` skips the one-a-day memory. */
export async function kitStatus(root, { fresh = false } = {}) {
  const platform = readJson(join(root, 'platform.json'));
  const portal = String(process.env.PLATFORM_PORTAL || platform.portal || '').replace(/\/$/, '');
  if (!portal) return null;
  const cachePath = join(root, CACHE);
  let remote = null;
  const cached = readJson(cachePath, null);
  if (!fresh && cached && cached.portal === portal && Date.now() - cached.checkedAt < DAY_MS && cached.remote) remote = cached.remote;
  if (!remote) {
    try {
      const response = await fetch(`${portal}/kit-version.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) return null;
      remote = await response.json();
      // the released kits (kit versioning V2); an older portal has no list, and then only a released root kit is offered
      const index = await fetch(`${portal}/kits/index.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => (r.ok ? r.json() : null), () => null).catch(() => null);
      remote = { ...remote, newestRelease: newestRelease(remote, index) };
      try { writeFileSync(cachePath, JSON.stringify({ checkedAt: Date.now(), portal, remote })); } catch { /* a read-only folder just means asking again next time */ }
    } catch {
      return null; // offline, slow or no such portal: say nothing
    }
  }
  const mine = platform.kitVersion || '0';
  const dev = process.env.PLATFORM_KIT_CHANNEL === 'dev';
  const latest = dev ? remote.kitVersion : remote.newestRelease ?? (isRelease(remote.kitVersion) ? remote.kitVersion : '');
  return {
    mine, latest, dev, minKit: remote.minKit || '0',
    tooOld: compareVersions(mine, remote.minKit || '0') < 0, newer: Boolean(latest) && compareVersions(mine, latest) < 0,
    missing: Object.keys(missingScripts(root, remote)),
  };
}

export function noticeText(status) {
  if (!status) return '';
  const fix = 'npm run kit update';
  if (status.tooOld) return `⚠ Your class kit (${status.mine}) is too old for this platform. Update it now:  ${fix}`;
  if (status.newer) return `ℹ A newer class kit is available (you have ${status.mine}, ${status.dev ? 'the newest development kit is' : 'your teacher released'} ${status.latest}). Update:  ${fix}`;
  if (status.missing.length) return `ℹ Your package.json is missing kit scripts (${status.missing.join(', ')}). Add them with:  ${fix}`;
  return '';
}

/** Print the notice to stderr when it is appropriate. Returns the text (empty when nothing was said). */
export async function updateNotice(root) {
  const mode = process.env.PLATFORM_NOTICE;
  if (mode === 'off') return '';
  if (mode !== 'force' && (!process.stderr.isTTY || process.env.CI)) return '';
  const text = noticeText(await kitStatus(root));
  if (text) console.error(`\n${text}`);
  return text;
}

export const hasCache = (root) => existsSync(join(root, CACHE));
