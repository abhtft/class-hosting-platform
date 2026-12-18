// The update cards on the classic portal pages (the update plan, read-only part; the rules are in web/updates.js). Read-only on purpose: a card
// shows the version, the change notes and the laptop command to copy. Nothing here can change the platform or a student's project.
import { copyText, h, toast } from './common.js';
import {
  DISMISS_KEY, LATEST_KEY, cachedRelease, dayOf, homeCard, isNewer, isSecurity, kitPullRequests, kitStatus, newestKit, notesText, parseRelease,
  portalVersion, teacherCommands, validRepo, validVersion,
} from './updates.js';

const store = {
  get(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage unavailable: the card asks again next time */ } },
};

const getJson = (path) => fetch(path, { cache: 'no-store', credentials: 'omit' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** The platform fields of this portal's version.json, or null for a portal published before they existed. */
export const readPortalVersion = async () => portalVersion(await getJson('version.json'));

/** The newest released student kit on this portal ('' when none). */
export const readNewestKit = async () => newestKit(await getJson('kits/index.json'));

/** The change notes of one released kit (inside its signed version file), or ''. */
export async function readKitNotes(version) {
  if (!validVersion(version)) return '';
  const file = await getJson(`kits/${version}/kit-version.json`);
  return typeof file?.notes === 'string' ? file.notes : '';
}

/** The newest platform release from GitHub, at most once a day per browser (decision 4A); `force` asks now. { none: true } when the repository
 *  has no release, null when GitHub could not be asked (offline, or its limit of 60 questions an hour for one address). */
export async function readLatestRelease(repo, { force = false, nowMs = Date.now() } = {}) {
  if (!validRepo(repo)) return null;
  const cached = force ? null : cachedRelease(store.get(LATEST_KEY), repo, nowMs);
  if (cached) return cached;
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store' });
    if (response.status === 404) { store.set(LATEST_KEY, JSON.stringify({ repo, at: nowMs, release: null })); return { none: true }; }
    if (!response.ok) return null;
    const release = parseRelease(await response.json());
    if (!release) return null;
    store.set(LATEST_KEY, JSON.stringify({ repo, at: nowMs, release }));
    return release;
  } catch { return null; }
}

/** A command in a box with its Copy button. */
function command(label, text, hint) {
  return h('div', { class: 'stack', style: 'gap:6px' },
    h('div', { class: 'small muted' }, label),
    h('div', { class: 'row', style: 'gap:8px;align-items:flex-start' },
      h('pre', { class: 'logs', style: 'flex:1;min-width:0' }, text),
      h('button', { type: 'button', class: 'small', onclick: () => { copyText(text); toast('Command copied'); } }, 'Copy')),
    hint ? h('div', { class: 'small muted' }, hint) : null);
}

const notesBlock = (notes) => {
  const text = notesText(notes);
  return text ? h('details', {}, h('summary', {}, 'What changed'), h('pre', { class: 'logs', style: 'margin-top:8px' }, text)) : null;
};

/** The teacher Home card (decision 6A): shown only when a newer platform release exists and the teacher chose notices at install. */
export function homeUpdateCard({ info, release, onHidden }) {
  const card = homeCard({ info, release: release && !release.none ? release : null, hidden: store.get(DISMISS_KEY), today: dayOf() });
  if (!card) return null;
  const hide = () => { store.set(DISMISS_KEY, card.hideKey); onHidden?.(); };
  return h('div', { class: `notice ${card.security ? 'bad' : ''} stack`, role: 'status', style: 'gap:10px' },
    h('strong', {}, card.security ? `Security update: version ${card.version} is out` : `Version ${card.version} is out`),
    h('div', {}, `Your platform runs ${card.current}. Nothing updates by itself: you update from your laptop with one command, and see every change before it is made.`),
    notesBlock(release.notes),
    card.commands.upgrade ? command('On your laptop', card.commands.upgrade, 'It shows the change and asks before anything changes. Then run apply with the plan id it prints.') : null,
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'small', onclick: hide }, card.security ? 'Hide for today' : 'Hide until the next version')));
}

/** The Version tab (decision 6A, "a Version section in Settings"): always shows the installed version; the newest release when known. */
export function versionSection({ info, release, checking, onCheck }) {
  if (!info) {
    if (checking) return [h('div', { class: 'small muted' }, 'Checking the version…')];
    return [h('div', { class: 'empty' }, 'This portal was published before it recorded its version. Publish it again (plan and apply, or publish) and the version shows here.')];
  }
  const rows = [
    h('dl', { class: 'facts' },
      h('dt', {}, 'Your platform'), h('dd', {}, info.platform),
      h('dt', {}, 'Newest release'), h('dd', {}, checking ? 'checking…' : release && release.version ? release.version : release?.none ? 'no release yet' : info.repo ? 'not checked' : 'unknown (no release address)'),
      h('dt', {}, 'Update notices'), h('dd', {}, info.notices ? 'on (a card on Home when a version is out)' : 'off (you chose this at install; this tab still shows the version)')),
  ];
  const newer = release && release.version && isNewer(release.version, info.platform);
  if (newer) {
    rows.push(h('div', { class: `notice ${isSecurity(release) ? 'bad' : 'warn'}` }, isSecurity(release) ? `Security update: ${release.version} is out.` : `${release.version} is out.`));
    rows.push(notesBlock(release.notes));
    const { upgrade } = teacherCommands(info.repo, { latest: release.version });
    if (upgrade) rows.push(command('Update, on your laptop', upgrade, 'It makes a plan, shows what would change and asks. A plan that would replace or remove data is refused.'));
  } else if (release && release.version) {
    rows.push(h('div', { class: 'notice ok' }, 'You are up to date.'));
  }
  const { goBack } = teacherCommands(info.repo, { previous: info.previous });
  if (goBack) rows.push(command(`Go back to ${info.previous}`, goBack, 'Publishes the earlier portal pages, student kit and editor package again. A student who already updated goes back with npm run kit update -- --to <version>.'));
  if (info.repo) rows.push(h('div', { class: 'btns' }, h('button', { type: 'button', class: 'small', disabled: checking ? true : null, onclick: onCheck }, 'Check for a newer version now')));
  return rows;
}

/** The student's kit card (decision 7A): the project's kit against the newest released kit, its notes, the command, the open pull request. */
export function studentKitCard({ kit, newest, notes = '', repoBase = '' }) {
  const status = kitStatus(kit, newest);
  if (status.state === 'unknown' && !(kit && validVersion(kit.version))) return null; // no deploy has reported a kit yet (an upload, or a kit before 2.21.0)
  const parts = [h('h2', {}, 'Your kit')];
  if (status.state === 'behind') {
    parts.push(h('div', {}, `Your project uses kit ${kit.version}. The newest is ${newest}.`));
    parts.push(notesBlock(notes));
    parts.push(command('In your project folder', 'npm run kit update', 'Your editor\'s AI can do it too: ask it to update the kit. The change goes to your preview first; you press Make live when it looks right.'));
    const prs = kitPullRequests(repoBase);
    if (prs) parts.push(h('a', { href: prs, target: '_blank', rel: 'noopener' }, 'Look for the Update kit pull request in your repository'));
  } else if (status.state === 'development') {
    parts.push(h('div', { class: 'small muted' }, `Your project uses the development kit ${kit.version}, for testing.${newest ? ` The newest release is ${newest}.` : ''}`));
  } else if (status.state === 'current') {
    parts.push(h('div', { class: 'small muted' }, `Your project uses kit ${kit.version}, the newest.`));
  } else {
    parts.push(h('div', { class: 'small muted' }, `Your project uses kit ${kit.version}.`));
  }
  return parts;
}
