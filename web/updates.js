// Update cards in the portals (the update plan "Update button for teacher and student installs", read-only part). Pure functions, so they can be
// tested without a browser; the cards themselves are drawn by web/updates_view.js. Nothing here changes anything: every update still starts with
// the teacher's own command on a laptop, or the student's own `npm run kit update`.
//
//   version.json on the portal   { version, minVersion, platform, repo, notices, previous }   written by every publish (starter/publish-files.mjs)
//   the newest platform release  GitHub's releases/latest for `repo`, asked by the browser at most once a day (decision 4A)
//   the newest student kit       kits/index.json on the portal, released kits only

export const DAY_MS = 86400000;
export const LATEST_KEY = 'class-platform-latest-release'; // localStorage: { repo, at, release }
export const DISMISS_KEY = 'class-platform-update-hidden'; // localStorage: the version whose card was hidden (a security one: version@day)
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$/;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export const validVersion = (v) => typeof v === 'string' && VERSION_RE.test(v);
export const validRepo = (r) => typeof r === 'string' && REPO_RE.test(r);

/** -1, 0 or 1. 2.10.0 is newer than 2.9.0, and 2.23.0 is newer than 2.23.0-dev (a development build comes before its release). */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre = ''] = String(v).split('-');
    return { nums: core.split('.').map((n) => Number(n) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) > (y.nums[i] ?? 0) ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

export const isNewer = (candidate, current) => validVersion(candidate) && validVersion(current) && compareVersions(candidate, current) > 0;

/** The platform fields of the portal's version.json, checked; null when this portal was published before they existed. */
export function portalVersion(file) {
  if (!file || typeof file !== 'object' || !validVersion(file.platform)) return null;
  return {
    platform: file.platform,
    repo: validRepo(file.repo) ? file.repo : '',
    notices: file.notices !== false,
    previous: validVersion(file.previous) && file.previous !== file.platform ? file.previous : '',
  };
}

/** GitHub's answer for releases/latest, cut to what the cards show. Only x.y.z tags count (releases are never pre-releases). */
export function parseRelease(json) {
  if (!json || typeof json !== 'object') return null;
  const version = String(json.tag_name ?? '').replace(/^v/, '');
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) return null;
  const url = typeof json.html_url === 'string' && /^https:\/\/github\.com\/[^\s]+$/.test(json.html_url) ? json.html_url : '';
  return { version, name: String(json.name ?? '').slice(0, 200), notes: String(json.body ?? '').slice(0, 4000), url };
}

/** The cached answer, when it is for the same repository and less than a day old (decision 4A: the browser asks GitHub once a day). */
export function cachedRelease(raw, repo, nowMs) {
  let saved = raw;
  if (typeof raw === 'string') { try { saved = JSON.parse(raw); } catch { return null; } }
  if (!saved || saved.repo !== repo || typeof saved.at !== 'number' || nowMs - saved.at >= DAY_MS || nowMs < saved.at) return null;
  return saved.release === null ? { none: true } : parseRelease({ tag_name: saved.release?.version, name: saved.release?.name, body: saved.release?.notes, html_url: saved.release?.url });
}

/** Decision 12B: a release whose notes (or name) start with the word "Security" is a security release, and its card is shown in red. */
export function isSecurity(release) {
  if (!release) return false;
  const first = [release.name, ...String(release.notes ?? '').split('\n')]
    .map((line) => String(line ?? '').replace(/^[\s#>*_-]+/, '').trim())
    .find((line, i) => line && !(i === 0 && /^v?\d+\.\d+\.\d+$/.test(line))); // the release name is usually just the tag
  return /^security\b/i.test(first ?? '');
}

/** The change notes as plain text for the card: no Markdown heading marks, at most `max` characters. */
export function notesText(notes, max = 1200) {
  const text = String(notes ?? '').replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/^#{1,6}\s+/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > max ? `${text.slice(0, max - 4).replace(/\s+\S*$/, '')} ...` : text;
}

const packageUrl = (repo, version) => `https://github.com/${repo}/releases/download/v${version}/class-platform-teacher-${version}.tgz`;

/** The laptop commands the cards copy: update to a release, and go back by publishing an earlier one (docs/TEACHER_SETUP.md section 8). */
export function teacherCommands(repo, { latest = '', previous = '' } = {}) {
  if (!validRepo(repo)) return { upgrade: '', goBack: '' };
  return {
    upgrade: /^\d+\.\d+\.\d+$/.test(latest) ? `npx -y ${packageUrl(repo, latest)} upgrade` : '',
    goBack: /^\d+\.\d+\.\d+$/.test(previous) ? `npx -y ${packageUrl(repo, previous)} publish` : '',
  };
}

/** What the teacher Home card shows, or null for no card. Follows the install-time notice choice (decision 11A); hidden until the next
 *  version once the teacher hides it, except a security release, which comes back the next day (decision 12B). `today` is YYYY-MM-DD. */
export function homeCard({ info, release, hidden = '', today = '' }) {
  if (!info || !info.notices || !release || !isNewer(release.version, info.platform)) return null;
  const security = isSecurity(release);
  const key = security ? `${release.version}@${today}` : release.version;
  if (hidden === key) return null;
  return { security, version: release.version, current: info.platform, hideKey: key, commands: teacherCommands(info.repo, { latest: release.version, previous: info.platform }) };
}

/** The newest released kit from kits/index.json ('' when the portal has no released kit yet). */
export function newestKit(index) {
  const versions = (Array.isArray(index?.released) ? index.released : []).map((r) => r && r.version).filter((v) => validVersion(v) && !v.includes('-'));
  return versions.sort((a, b) => compareVersions(b, a))[0] || '';
}

/** One project's kit against the newest released kit (decision 8A): current, behind, development or unknown, with the words for the badge. */
export function kitStatus(kit, newest) {
  if (!kit || !validVersion(kit.version)) return { state: 'unknown', text: 'not reported yet' };
  if (kit.version.includes('-') || kit.released === false) return { state: 'development', text: `${kit.version} (development kit)` };
  if (!newest) return { state: 'unknown', text: kit.version };
  if (isNewer(newest, kit.version)) return { state: 'behind', text: `${kit.version}, behind (newest ${newest})` };
  return { state: 'current', text: `${kit.version}, up to date` };
}

/** The student's own repository's open Update kit pull requests (the weekly workflow's branch is kit-update/<version>). */
export function kitPullRequests(repoBase) {
  if (typeof repoBase !== 'string' || !/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repoBase)) return '';
  return `${repoBase}/pulls?q=${encodeURIComponent('is:pr is:open head:kit-update/')}`;
}

/** Today in the browser's own time zone, as YYYY-MM-DD (the security card's "once a day"). */
export function dayOf(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
