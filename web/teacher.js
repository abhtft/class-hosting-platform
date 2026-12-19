import { capsText, classUsage } from './usage.js';
import { api, ApiError, ask, byLabel, copyText, date, duration, expiryBar, feedbackButton, h, lifeText, now, session, statusPill, toast, usd } from './common.js';
import { voiceRouteText } from './voice_route.js';
import { createGoogleTab } from './google_admin.js';
import { FILTERS, SORTS, filterProjects, sortProjects, waitingIds } from './cards.js';
import { addedText, inviteText, peopleSection } from './people.js';
import { shown } from './limits.js';
import { extrasSection, resourceRow } from './resource_requests.js';
import { INBOX_KINDS, filterInbox, inboxCounts, inboxItems } from './inbox.js';
import { tokenRow } from './master_token.js';
import { playgroundFeature } from './playground_admin.js';
import { publicNameSection } from './public_name.js';
import { releaseSection } from './releases.js';
import { buildLevelsSection } from './build_levels.js';
import { masterSwitch } from './master_switch.js';
import { createLeadsTab, leadsFeature } from './leads_admin.js';
import { createSiteFeedbackSection, siteFeedbackFeature } from './site_feedback.js';
import { siteChatFeature } from './site_chat.js';
import { createExportsTab } from './exports.js';
import { OWNER_ONLY_TABS, createAdminsTab } from './staff_admin.js';
import { start as startGoogle } from './google.js';
import { closeEmbed, embedChanged, embedMode, embedSignedOut, startEmbed } from './embed.js';
import { kitStatus } from './updates.js';
import { homeUpdateCard, readLatestRelease, readNewestKit, readPortalVersion, versionSection } from './updates_view.js';

const $ = (id) => document.getElementById(id);
const DURATIONS = [[7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days'], [90, '90 days'], [180, '180 days']];
const PER = { day: 'per day', month: 'per month', total: 'in total' };
const MB = 1048576;
const mb = (bytes) => (bytes === 0 ? '0 MB' : bytes < MB / 10 ? `${Math.max(Math.round(bytes / 1024), 1)} KB` : `${(bytes / MB).toFixed(bytes < MB * 10 ? 1 : 0)} MB`);

let tokens = [];
let requests = [];
let limitRequests = []; // students' requests to change a setting (student_limits.py), listed in the requests tab too
let resourceRequests = []; // requests for more of the platform drafted by a student's AI (resource_requests.py)
let extrasData = null; // granted AWS extras: spend, caps, pauses, history (extras.py)
let overview = null; // storage across the class (null until loaded, {unavailable: true} when the server has no storage)
let feedbackData = null; // { portal: [...], open: 0, apps: [...] }
let tab = 'students';
let inboxKind = 'all'; // the Inbox filter chip: all or one kind (web/inbox.js)
const EMBED = embedMode(); // shown inside the new portal (web/embed.js): no header or tabs, opens on the screen the portal asked for
let firstLoad = !EMBED; // at the first load the page opens on the Inbox when something is waiting
const googleTab = createGoogleTab({ call: (path, options) => call(path, options), render: () => render() }); // Google sign-in, students and requests (google_admin.js)
const exportsTab = createExportsTab({ call: (path, options) => call(path, options), render: () => render() }); // spreadsheet files (exports.js)
const adminsTab = createAdminsTab({ call: (path, options) => call(path, options), render: () => render() }); // the owner's admins and activity (staff_admin.js)
const siteFeedback = createSiteFeedbackSection({ call: (path, options) => call(path, options), render: () => render(), openDrawer: (id) => openDrawer(id) }); // every site's Feedback form messages (site_feedback.js)
const leadsTab = createLeadsTab({ call: (path, options) => call(path, options), render: () => render(), openDrawer: (id) => openDrawer(id), tokens: () => tokens }); // every site's leads (leads_admin.js)
let query = '';
let filterBy = 'all';
let sortBy = 'recent';
let peopleBy = {}; // the people on each project whose panel was opened: {site id: {members, invites, limit}}
let openId = null; // the student whose detail panel is open

/** The update plan's read-only part (web/updates.js): this portal's platform version, the newest release on GitHub, the newest kit. */
const updates = { info: null, release: null, newestKit: '', checking: false, loaded: false };

/** The kit version the project's last deploy was made with (kit versioning V3), against the newest released kit (update plan 8A). */
const kitLabel = (kit) => kitStatus(kit, updates.newestKit).text;
/** The small badge on a project card when its kit is behind the newest or a development kit; nothing when current or unknown. */
function kitBadge(kit) {
  const status = kitStatus(kit, updates.newestKit);
  if (status.state === 'behind') return h('span', { class: 'pill warn', title: status.text }, 'Kit behind');
  if (status.state === 'development') return h('span', { class: 'pill', title: status.text }, 'Development kit');
  return null;
}

/** Read the version files once per page load; GitHub is asked at most once a day (decision 4A) unless the teacher presses Check now. */
async function loadUpdates({ force = false } = {}) {
  if (updates.loaded && !force) return;
  updates.loaded = true;
  updates.checking = true;
  render();
  const [info, newestKit] = await Promise.all([readPortalVersion(), readNewestKit()]);
  updates.info = info;
  updates.newestKit = newestKit;
  const ask = info?.repo && (info.notices || force || tab === 'version');
  updates.release = ask ? await readLatestRelease(info.repo, { force }) : null;
  updates.checking = false;
  renderUpdatesCard();
  render();
}

/** The Home card (decision 6A, 11A): only on the full page, only when notices are on and a newer release exists. */
function renderUpdatesCard() {
  const box = $('updates');
  const card = EMBED ? null : homeUpdateCard({ info: updates.info, release: updates.release, onHidden: renderUpdatesCard });
  box.replaceChildren(...(card ? [card] : []));
  box.classList.toggle('hidden', !card);
}

function show(signedIn) {
  $('login').classList.toggle('hidden', signedIn);
  $('app').classList.toggle('hidden', !signedIn);
}

/** Run an API call for the teacher; a 401 means the session ended, so go back to the sign-in form. */
async function call(path, options) {
  try {
    const result = await api(path, { role: 'teacher', ...options });
    if (EMBED && options?.method && options.method !== 'GET') embedChanged(); // the portal refreshes its own numbers
    return result;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && session('teacher')) {
      session('teacher', null);
      closeDrawer();
      if (EMBED) embedSignedOut(); // inside the new portal: the portal shows its own sign-in
      else show(false);
    }
    throw e;
  }
}

async function loadOverview() {
  try {
    overview = await call('/api/admin/storage');
  } catch (e) {
    if (e instanceof ApiError && e.status === 503) overview = { unavailable: true };
    else $('error').textContent = e.message;
  }
}

async function loadFeedback() {
  try {
    [feedbackData] = await Promise.all([call('/api/admin/feedback'), siteFeedback.load()]);
  } catch (e) {
    $('error').textContent = e.message;
  }
}

async function load() {
  $('error').textContent = '';
  try {
    [{ tokens }, { requests, limit_requests: limitRequests }] = await Promise.all([
      call('/api/admin/tokens'),
      call('/api/admin/requests'),
      googleTab.count(),
      call('/api/admin/resource-requests').then((r) => { resourceRequests = r.waiting; }).catch(() => { resourceRequests = []; }),
      call('/api/admin/extras').then((r) => { extrasData = r; }).catch(() => { extrasData = null; }),
      call('/api/admin/feedback').then((f) => { feedbackData = f; }).catch(() => {}),
    ]);
    if (tab === 'storage' || (openId && tokens.find((t) => t.id === openId)?.storage?.enabled)) await loadOverview();
  } catch (e) {
    $('error').textContent = e.message;
    return;
  }
  if (firstLoad) {
    firstLoad = false;
    if (inboxCounts(inboxRows()).all) tab = 'inbox';
  }
  render();
  loadUpdates(); // once per page: the version files, and GitHub at most once a day
}

// ---------- small building blocks ----------
function avatar(t, size = '') {
  let hash = 0;
  for (const ch of t.slug) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  const label = (t.student_name || t.slug).trim().charAt(0).toUpperCase();
  const el = h('span', { class: `avatar ${size}`, style: `--hue:${hash}`, 'aria-hidden': 'true' }, label);
  // the app's own logo (the kit's LOGO.md makes icon-192.png) once the site has been published; if it does not load, the initial stays
  if (typeof t.url === 'string' && /^https:\/\//.test(t.url) && t.last_deploy_at) {
    el.append(h('img', { src: `${t.url.replace(/\/$/, '')}/icon-192.png`, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }));
  }
  return el;
}

const chip = (label, title) => h('span', { class: 'chip', title }, label);

function meter(label, used, limit, text) {
  const percent = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  const cls = percent >= 100 ? 'bad' : percent >= 80 ? 'warn' : '';
  return h('div', { class: 'meter' },
    h('div', { class: 'meter-head' }, h('span', {}, label), h('span', { class: 'muted' }, text)),
    h('div', { class: `bar ${cls}`, role: 'progressbar', 'aria-label': label, 'aria-valuenow': Math.round(percent), 'aria-valuemin': 0, 'aria-valuemax': 100 },
      h('span', { style: `width:${Math.max(percent, used ? 2 : 0)}%` })));
}

function tile(label, value, sub) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-value' }, value), h('div', { class: 'tile-label' }, label), sub ? h('div', { class: 'small muted' }, sub) : null);
}

function switchControl(title, on, disabled, onToggle) {
  return h('button', { class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': title, disabled: disabled ? true : null, onclick: onToggle },
    h('span', { class: 'knob' }));
}

// ---------- main page ----------
function render() {
  const pending = pendingCount();
  $('badge').textContent = pending;
  $('badge').classList.toggle('hidden', pending === 0);
  const openFeedback = feedbackData?.open || 0;
  $('feedback-badge').textContent = openFeedback;
  $('feedback-badge').classList.toggle('hidden', openFeedback === 0);
  $('google-badge').textContent = googleTab.openRequests();
  $('google-badge').classList.toggle('hidden', googleTab.openRequests() === 0);
  const inbox = inboxCounts(inboxRows());
  $('inbox-badge').textContent = inbox.requests;
  $('inbox-badge').classList.toggle('hidden', inbox.requests === 0);
  $('inbox-feedback').textContent = inbox.feedback;
  $('inbox-feedback').classList.toggle('hidden', inbox.feedback === 0);
  for (const name of ['inbox', 'students', 'requests', 'feedback', 'leads', 'storage', 'library', 'traces', 'projects', 'google', 'worker', 'usage', 'exports', 'version', 'admins']) $(`tab-${name}`).setAttribute('aria-selected', tab === name);
  $('toolbar').classList.toggle('hidden', tab !== 'students');
  $('stats').replaceChildren(...stats());
  let rows;
  if (tab === 'inbox') {
    rows = inboxTab();
  } else if (tab === 'students') {
    const shown = sortProjects(filterProjects(tokens, { q: query, filter: filterBy, now: now(), waiting: waitingIds(limitRequests, resourceRequests) }), sortBy);
    rows = [newProjectCard(), ...shown.map(projectCard)];
    if (!shown.length) rows.push(h('div', { class: 'empty', style: 'grid-column:1/-1' }, tokens.length ? 'No project matches your search.' : 'No projects yet. Click “New project” to create one.'));
  } else if (tab === 'requests') {
    const waiting = [...resourceRequests.map((w) => resourceRow(w, act)), ...requests.map(requestRow), ...limitRequests.map(limitRow)];
    rows = [...(waiting.length ? waiting : [h('div', { class: 'empty' }, 'No pending requests.')]), ...extrasSection(extrasData, act, tokens)];
  } else if (tab === 'feedback') {
    rows = feedbackTab();
  } else if (tab === 'usage') {
    rows = usageTab();
  } else if (tab === 'exports') {
    rows = exportsTab.view();
  } else if (tab === 'version') {
    rows = [h('h2', {}, 'Version'), ...versionSection({ info: updates.info, release: updates.release, checking: updates.checking, onCheck: () => loadUpdates({ force: true }) })];
  } else if (tab === 'leads') {
    rows = leadsTab.view();
  } else if (tab === 'library') {
    rows = libraryTab();
  } else if (tab === 'traces') {
    rows = tracesTab();
  } else if (tab === 'projects') {
    rows = projectsTab();
  } else if (tab === 'google') {
    rows = googleTab.view();
  } else if (tab === 'worker') {
    rows = workerTab();
  } else if (tab === 'admins') {
    rows = adminsTab.view();
  } else {
    rows = storageTab();
  }
  $('panel').className = tab === 'students' ? 'cards' : 'card list'; // the projects are cards, every other tab keeps its list
  $('panel').replaceChildren(...rows);
  refreshDrawer();
}

// ---------- the Inbox: every request and open feedback in one list, oldest first (web/inbox.js) ----------
function inboxRows() {
  return inboxItems({ regen: requests, limits: limitRequests, extras: resourceRequests, access: googleTab.waiting(), live: tokens, feedback: feedbackData?.portal || [] });
}

/** One Inbox row: the same row and buttons as the tab the item comes from, so approving here is the same action as there. */
function inboxRow(item) {
  const s = item.source;
  if (item.kind === 'time') return requestRow(s);
  if (item.kind === 'setting') return limitRow(s);
  if (item.kind === 'extras') return resourceRow(s, act);
  if (item.kind === 'project') return googleTab.row(s);
  if (item.kind === 'live') return liveRow(s);
  return s.page === 'report' && s.status ? reportRow(s) : feedbackRow(s); // a report about a site keeps its takedown buttons
}

function inboxTab() {
  const all = inboxRows();
  const counts = inboxCounts(all);
  const chip = (key, label, n) => h('button', { class: 'small inbox-chip', 'aria-pressed': String(inboxKind === key), onclick: () => { inboxKind = key; render(); } },
    label, h('span', { class: 'muted' }, ` ${n}`));
  const chips = h('div', { class: 'inbox-chips', role: 'group', 'aria-label': 'Show' },
    chip('all', 'All', counts.all), ...INBOX_KINDS.map((k) => chip(k.key, k.label, counts.byKind[k.key])));
  const intro = h('p', { class: 'privacy small muted' }, 'Everything waiting for you, oldest first. Answering here is the same as answering in the Requests, Google or Feedback tab; an answered item leaves this list.');
  const shown = filterInbox(all, inboxKind);
  const empty = all.length ? 'Nothing of this kind is waiting.' : 'Nothing is waiting for you.';
  return [intro, chips, ...(shown.length ? shown.map(inboxRow) : [h('div', { class: 'empty' }, empty)])];
}

// Every kind of request that waits on the teacher: more time, a setting, extras (the Requests tab) and new projects or joins (the Google tab).
const pendingCount = () => requests.length + limitRequests.length + resourceRequests.length;
const allWaiting = () => pendingCount() + googleTab.openRequests();

function stats() {
  const active = tokens.filter((t) => t.status === 'active');
  const soon = tokens.filter((t) => t.status === 'active' && now() >= t.warn_at);
  const stored = tokens.reduce((sum, t) => sum + (t.storage?.usage?.data_bytes || 0), 0);
  const users = tokens.filter((t) => t.storage?.enabled).length;
  return [
    tile('Projects', tokens.length, `${active.length} active`),
    tile('Expiring soon', soon.length, soon.length ? 'within the warning window' : 'none right now'),
    tile('Requests', allWaiting(), allWaiting() ? waitingText() : 'all clear'),
    tile('Platform storage', users ? mb(stored) : '—', users ? `${users} user${users === 1 ? '' : 's'} using it` : 'switched on for no one'),
  ];
}

/** Where the waiting requests are, so the number on the tile can be found: "3 in Requests · 1 in Google". */
function waitingText() {
  const google = googleTab.openRequests();
  return [pendingCount() ? `${pendingCount()} in Requests` : '', google ? `${google} in Google` : ''].filter(Boolean).join(' · ');
}

/** The first card: make a new project (today this is a new site and its token; see docs/STUDENT_IDENTITY_PLAN.md). */
const newProjectCard = () => h('button', { class: 'pcard new', onclick: newToken, 'aria-label': 'New project' }, h('span', { style: 'font-size:28px;line-height:1' }, '+'), h('span', {}, 'New project'));

/** One project as a card: name, what is switched on, state, and when it was last worked on. A click opens the detail panel. */
function projectCard(t) {
  const enabled = [
    t.backend.available && t.backend.enabled ? chip('Backend', 'Backend is on') : null,
    t.ai.available && t.ai.enabled ? chip('AI', 'Platform AI is on') : null,
    t.storage?.available && t.storage.enabled ? chip('Storage', 'Platform storage is on') : null,
    t.knowledge?.available && t.knowledge.enabled ? chip('Books', 'Platform knowledge is on') : null,
    t.custom_domain.available && t.custom_domain.enabled ? chip('Domain', 'Custom domain allowed') : null,
  ];
  // The card holds two buttons side by side (a button cannot hold a button), so the card is a container and the details area is the button.
  const details = h('button', { class: 'pcard-open', onclick: () => openDrawer(t.id), 'aria-label': `Open details for ${t.student_name || t.slug}` },
    h('span', { class: 'pcard-head' }, avatar(t),
      h('span', { class: 'student-main' }, h('span', { class: 'title' }, t.student_name || t.slug), h('span', { class: 'small muted' }, t.slug))),
    h('span', { class: 'student-chips' }, enabled),
    h('span', { class: 'student-state' }, statusPill(t), h('span', { class: 'small muted' }, lifeText(t)),
      t.regen.state === 'pending' ? h('span', { class: 'pill warn' }, 'Regeneration requested') : null, kitBadge(t.kit)),
    h('span', { class: 'small muted' }, t.last_deploy_at ? `Last deploy ${date(t.last_deploy_at)}` : 'Never deployed'));
  return h('div', { class: 'pcard' }, details, tokenRow(t, { call, compact: true }), studentViewButton(t));
}

/** The button that opens the student page of one project. A revoked project has no student view, so the button is disabled with the reason. */
function studentViewButton(t, cls = 'small') {
  const revoked = t.status === 'revoked';
  return h('button', { class: `${cls} student-view`, onclick: () => openStudentView(t), disabled: revoked,
    title: revoked ? 'This project is revoked. A user cannot sign in to it, so there is no user view.' : 'Open the workspace page as the user sees it (one hour)',
    'aria-label': `User view of ${t.student_name || t.slug}` }, 'User view');
}

function requestRow(t) {
  const original = Math.max(Math.round((t.expires_at - t.created_at) / 86400), 1);
  return h('div', { class: 'request' },
    avatar(t),
    h('div', { class: 'student-main' }, h('span', { class: 'title' }, t.student_name || t.slug),
      h('span', { class: 'small muted' }, `${t.slug} · requested ${date(t.regen.requested_at)}`),
      t.regen.note ? h('span', { class: 'quote' }, `“${t.regen.note}”`) : null),
    h('div', { class: 'student-state' }, statusPill(t), h('span', { class: 'small muted' }, t.archived ? 'Site is offline; open it and choose Bring online (or extend)' : expiryText(t))),
    h('div', { class: 'btns' },
      h('button', { class: 'small primary', onclick: () => approve(t, original) }, 'Approve'),
      h('button', { class: 'small danger', onclick: () => deny(t) }, 'Decline')));
}

// ---------- a student's Make live waiting for the teacher's approval (releases.py, dev and prod plan step 4) ----------
function liveRow(t) {
  const r = t.release || {};
  const preview = String(r.preview_url || '').replace('https://', '').replace(/\/$/, '');
  return h('div', { class: 'request' },
    avatar(t),
    h('div', { class: 'student-main' }, h('span', { class: 'title' }, t.student_name || t.slug),
      h('span', { class: 'small muted' }, `${t.slug} · asked to make ${(r.request?.parts || []).join(' and ') || 'the preview'} live ${date(r.request?.at)}`),
      h('a', { class: 'small', href: r.preview_url, target: '_blank', rel: 'noopener' }, `Look at the preview: ${preview}`)),
    h('div', { class: 'btns' },
      h('button', { class: 'small primary', onclick: () => approveLive(t) }, 'Approve'),
      h('button', { class: 'small danger', onclick: () => declineLive(t) }, 'Decline')));
}

async function approveLive(t) {
  const yes = await ask({ title: `Make ${t.slug} live?`, text: 'Visitors will see what the user asked for, as it was when they asked. You can undo it from the project.', confirm: 'Approve' });
  if (yes) act(`/api/admin/tokens/${t.id}/live/approve`, { confirm: true }, 'Approved: it is live now');
}

async function declineLive(t) {
  const r = await ask({ title: `Decline for ${t.slug}`, text: 'The live site stays as it is.', fields: [{ name: 'note', label: 'A note for the user (optional)', maxlength: 300 }], confirm: 'Decline', danger: true });
  if (r) act(`/api/admin/tokens/${t.id}/live/decline`, { note: r.note || '' }, 'Request declined');
}

const expiryText = (t) => (t.status === 'active' ? `Expires in ${duration(t.expires_at - now())}` : `Expired ${duration(now() - t.expires_at)} ago`);

// ---------- the feedback tab: portal messages and app feedback from storage ----------
async function markFeedbackDone(id) {
  try {
    await call(`/api/admin/feedback/${id}/done`, { method: 'POST', body: {} });
    toast('Marked done');
    await loadFeedback();
    render();
  } catch (e) {
    toast(e.message);
  }
}

const TYPE_LABEL = { bug: 'Bug', idea: 'Idea', ux: 'UX', other: 'Other' };

// ---------- reports about student sites: the takedown queue (lambda/feedback.py set_report_status) ----------
const REPORT_STATE = { open: ['Open', 'warn'], acted: ['Acted on', 'active'], dismissed: ['Dismissed', 'offline'] };

async function setReportStatus(item, status, done) {
  try {
    await call(`/api/admin/feedback/${item.id}/status`, { method: 'POST', body: { status } });
    toast(done);
    await loadFeedback();
    render();
  } catch (e) {
    toast(e.message);
  }
}

/** Take the reported site offline (the existing archive action, restorable), then mark the report acted on. */
async function takeReportedSiteOffline(item) {
  const p = item.project;
  const r = await ask({ title: `Take ${p.slug} offline?`, text: `Someone reported ${item.site}. The site stops being served now. Files are archived, not deleted, and come back if you bring it online or extend the token.`, confirm: 'Take offline', danger: true });
  if (!r) return;
  try {
    await call(`/api/admin/tokens/${p.token_id}/offline`, { method: 'POST', body: {} });
  } catch (e) {
    toast(e.message);
    return;
  }
  tokens = await call('/api/admin/tokens').then((d) => d.tokens || tokens).catch(() => tokens);
  await setReportStatus(item, 'acted', `${p.slug} is offline; report marked acted on`);
}

function reportRow(item) {
  const [label, cls] = REPORT_STATE[item.status] || REPORT_STATE.open;
  const p = item.project;
  const where = p ? `Project ${p.slug}${p.archived ? ' (offline)' : ''}${p.revoked ? ' (revoked)' : ''}` : 'No project here serves this address';
  const btns = item.status === 'open'
    ? [p && !p.archived && !p.revoked ? h('button', { class: 'small danger', onclick: () => takeReportedSiteOffline(item) }, 'Take site offline…') : null,
      h('button', { class: 'small', onclick: () => setReportStatus(item, 'acted', 'Marked acted on') }, 'Acted on'),
      h('button', { class: 'small', onclick: () => setReportStatus(item, 'dismissed', 'Dismissed') }, 'Dismiss')]
    : [h('button', { class: 'small', onclick: () => setReportStatus(item, 'open', 'Opened again') }, 'Open again')];
  return h('div', { class: 'feedback-item' },
    h('div', { class: 'student-main' },
      h('div', {}, h('span', { class: 'fb-type fb-other' }, 'Report'), ' ', h('span', { class: 'title' }, item.site || 'a site'), ' ', h('span', { class: `pill ${cls}` }, label)),
      h('div', { class: 'small muted' }, `${where} · ${date(item.created_at)}`),
      h('p', { class: 'feedback-msg' }, item.message)),
    h('div', { class: 'btns' }, ...btns.filter(Boolean)));
}

/** One portal feedback item: type, summary, area and sender, then details, screen details and the screenshot (structured form, lambda/feedback.py). */
function feedbackRow(item) {
  const who = item.kind === 'student' ? (item.student_name || item.slug) : `Portal (${item.sender || 'visitor'})`;
  const meta = [item.kind === 'student' ? item.slug : null, `${item.page} page`, item.area || null, date(item.created_at)].filter(Boolean).join(' · ');
  const ctx = item.context ? [item.context.project && `Project: ${item.context.project}`, item.context.screen && `Screen: ${item.context.screen}`,
    item.context.viewport && item.context.viewport.replace('x', '×')].filter(Boolean).join(' · ') : '';
  return h('div', { class: 'feedback-item' },
    h('div', { class: 'student-main' },
      h('div', {}, h('span', { class: `fb-type fb-${item.type || 'other'}` }, TYPE_LABEL[item.type] || 'Other'), ' ',
        h('span', { class: 'title' }, item.summary || item.message), ' ',
        item.done ? h('span', { class: 'pill offline' }, 'Done') : h('span', { class: 'pill warn' }, 'Open')),
      h('div', { class: 'small muted' }, `${who} · ${meta}`),
      item.details ? h('p', { class: 'feedback-msg' }, item.details) : null,
      ctx ? h('div', { class: 'small muted' }, ctx) : null,
      item.image_url ? h('a', { class: 'fb-shot', href: item.image_url, target: '_blank', rel: 'noopener noreferrer', title: 'Open the screenshot (link works for 15 minutes)' },
        h('img', { src: item.image_url, alt: `Screenshot for: ${item.summary || 'feedback'}`, loading: 'lazy' }))
        : item.has_image ? h('div', { class: 'small muted' }, 'Screenshot attached (reload to view).') : null,
      item.reply ? h('p', { class: 'fb-reply small' }, h('strong', {}, 'Your reply: '), item.reply.text) : null),
    h('div', { class: 'btns' },
      item.kind === 'student' ? h('button', { class: `small${item.done ? '' : ' primary'}`, onclick: () => replyFeedback(item) }, item.reply ? 'Edit reply…' : 'Reply…') : null,
      item.done ? null : h('button', { class: 'small', onclick: () => markFeedbackDone(item.id) }, 'Mark done')));
}

/** A short answer the student reads in their own feedback list (Feedback, then Inbox, on their page). Sending it also marks the item done. */
async function replyFeedback(item) {
  const who = item.student_name || item.slug;
  const r = await ask({ title: `Reply to ${who}`, text: `${who} sees this under “${item.summary || 'their feedback'}” in their own feedback list. Sending it also marks the feedback done.`,
    fields: [{ name: 'text', label: 'Your reply', type: 'textarea', maxlength: 500, value: item.reply?.text || '', required: true }], confirm: 'Send reply' });
  if (!r) return;
  try {
    await call(`/api/admin/feedback/${item.id}/reply`, { method: 'POST', body: { text: r.text } });
    toast('Reply sent');
    await loadFeedback();
    render();
  } catch (e) {
    toast(e.message);
  }
}

function feedbackTab() {
  if (!feedbackData) return [h('div', { class: 'empty' }, 'Loading feedback…')];
  const portalItems = feedbackData.portal || [];
  const apps = feedbackData.apps || [];
  const appTotal = apps.reduce((sum, a) => sum + (a.count || 0), 0);
  const head = h('div', { class: 'tiles inner' },
    tile('Portal messages', feedbackData.open || 0, `${portalItems.length} total`),
    tile('Site feedback', siteFeedback.open(), 'open messages from the Feedback button on sites'),
    tile('Apps with feedback', apps.length, `${appTotal} message${appTotal === 1 ? '' : 's'} from storage`));
  const out = [head, ...siteFeedback.view()];
  out.push(h('h3', { class: 'section-title', style: 'padding:12px 16px 4px;margin:0' }, 'Portal feedback'));
  if (!portalItems.length) {
    out.push(h('div', { class: 'empty' }, 'No portal feedback yet.'));
  } else {
    for (const item of portalItems) out.push(item.page === 'report' && item.status ? reportRow(item) : feedbackRow(item));
  }
  out.push(h('h3', { class: 'section-title', style: 'padding:16px 16px 4px;margin:0' }, 'User app feedback'));
  out.push(h('p', { class: 'privacy small muted' }, 'Read-only view of the feedback collection from apps with Platform storage switched on. Other user data stays private.'));
  if (!apps.length) {
    out.push(h('div', { class: 'empty' }, 'No app feedback recorded yet (requires Platform storage on for that app).'));
  } else {
    for (const app of apps) {
      out.push(h('section', { class: 'feature on', style: 'margin:0 16px 12px' },
        h('div', { class: 'feature-head' },
          h('div', {},
            h('h3', {}, app.student_name || app.slug),
            h('div', { class: 'small muted' }, `${app.slug} · ${app.count} message${app.count === 1 ? '' : 's'}`)),
          h('button', { class: 'small', onclick: () => openDrawer(app.token_id) }, 'Open project')),
        h('div', { class: 'feature-body' },
          app.messages.map((m) => h('div', { style: 'border-top:1px solid var(--line);padding-top:8px' },
            h('div', { class: 'small muted' }, `${m.created_at ? date(m.created_at) : 'Unknown time'}${m.visitor ? ` · visitor ${m.visitor}` : ''}`),
            h('p', { class: 'feedback-msg' }, m.message))))));
    }
  }
  return out;
}

// ---------- the usage tab: what the class is using and the most it could cost, from the list already loaded ----------
function usageTab() {
  const { rows, totals } = classUsage(tokens);
  const head = h('div', { class: 'tiles inner' },
    tile('Backend on', totals.backendOn, `of ${totals.students} users`),
    tile('Runs used', totals.runsUsed.toLocaleString(), `of ${totals.runsAllowed.toLocaleString()} allowed`),
    tile('AI spent', usd(totals.aiSpent), `${totals.aiOn} with the AI on · caps add up to ${capsText(totals.aiCaps, usd)}`),
    tile('Need attention', totals.attention, totals.attention ? '80% or more of an allowance used' : 'nobody is near a limit'));
  const note = h('p', { class: 'privacy small muted' }, 'The most the platform AI can cost is the sum of the caps above (each user stops at their own cap). Backend runs cost AWS pennies; the run allowance keeps them bounded. Lower a cap or switch a feature off from the details of each user.');
  if (!rows.length) return [head, note, h('div', { class: 'empty' }, 'No user has the backend or the platform AI switched on yet.')];
  return [head, note, h('div', { class: 'stable' }, ...rows.map((r) => {
    const t = tokens.find((x) => x.id === r.id);
    return h('div', { class: `urow ${r.worst >= 80 ? 'flag' : ''}` },
      h('button', { class: 'link-button', onclick: () => openDrawer(r.id), title: 'Open details' }, t ? avatar(t, 'sm') : null, h('span', {}, r.name)),
      r.runs ? meter('Runs', r.runs.used, r.runs.limit, `${r.runs.used.toLocaleString()} / ${r.runs.limit.toLocaleString()} ${PER[r.runs.period] || ''}`) : h('span', { class: 'small muted' }, 'Backend off'),
      r.ai ? meter('AI spend', r.ai.spent, r.ai.cap, `${usd(r.ai.spent)} / ${usd(r.ai.cap)} ${PER[r.ai.period] || ''}`) : h('span', { class: 'small muted' }, 'AI off'));
  }))];
}

// ---------- the storage tab: sizes and counts for the whole class, never the content ----------
function storageTab() {
  if (!overview) return [h('div', { class: 'empty' }, 'Loading storage…')];
  if (overview.unavailable) return [h('div', { class: 'empty' }, 'Platform storage is not set up on this server.')];
  const { students, totals } = overview;
  const head = h('div', { class: 'tiles inner' },
    tile('Using storage', totals.enabled, `${totals.students} with any data`),
    tile('Records', totals.items.toLocaleString(), mb(totals.data_bytes)),
    tile('Files', totals.files.toLocaleString(), mb(totals.files_bytes)),
    tile('Needs cleanup', totals.inactive_with_data, totals.inactive_with_data ? 'no longer using it, still holding data' : 'nothing left behind'));
  const note = h('p', { class: 'privacy small muted' }, 'You see sizes and counts only. What users store is private to them; clearing empties it without showing it to you.');
  if (!students.length) return [head, note, h('div', { class: 'empty' }, 'No user has used storage yet. Switch it on for a user from their details.')];
  const rows = students.map((r) => {
    const t = tokens.find((x) => x.id === r.id);
    const l = r.limits;
    return h('div', { class: `srow ${r.inactive ? 'flag' : ''}` },
      h('button', { class: 'link-button', onclick: () => openDrawer(r.id), title: 'Open details' }, t ? avatar(t, 'sm') : null, h('span', {}, r.student_name || r.slug)),
      h('span', {}, r.inactive ? h('span', { class: 'pill warn' }, 'Needs cleanup') : r.enabled ? h('span', { class: 'pill active' }, 'On') : h('span', { class: 'pill offline' }, 'Off')),
      meter('Records', r.usage.data_bytes, l.data_mb * MB, `${mb(r.usage.data_bytes)} / ${l.data_mb} MB`),
      meter('Files', r.files.bytes, l.files_mb * MB, `${mb(r.files.bytes)} / ${l.files_mb} MB`),
      h('span', { class: 'small muted' }, `${r.usage.ops_used.toLocaleString()} / ${l.ops_limit.toLocaleString()} ops`),
      r.holds_data && t ? h('button', { class: 'small danger', onclick: () => clearStorage(t) }, 'Clear…') : h('span'));
  });
  return [head, note, h('div', { class: 'stable' }, ...rows)];
}

// ---------- the library tab: the class library every student with class knowledge can search (read-only for them) ----------
const LIB = '/api/admin/knowledge/library/collections';
const BOOK_STATES = { uploading: ['Uploading', 'warn'], queued: ['Waiting', 'warn'], processing: ['Reading…', 'warn'], ready: ['Ready', 'active'], failed: ['Failed', 'expired'] };
let library = null; // { available, spent_micro, ceiling_micro, library: { collections, limits, usage } } or { unavailable: true }
let libraryBooks = {}; // collection name -> its documents
let libraryTimer = null;
let libraryBusy = ''; // a short line while a file is being sent

async function loadLibrary() {
  try {
    library = await call('/api/admin/knowledge');
    if (!library.available) library = { unavailable: true };
    else {
      const names = library.library.collections.map((c) => c.name);
      const lists = await Promise.all(names.map((name) => call(`${LIB}/${name}/documents`).then((r) => r.documents)));
      libraryBooks = Object.fromEntries(names.map((name, i) => [name, lists[i]]));
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 503) library = { unavailable: true };
    else $('error').textContent = e.message;
  }
  clearTimeout(libraryTimer);
  const reading = Object.values(libraryBooks).some((docs) => docs.some((d) => ['uploading', 'queued', 'processing'].includes(d.state)));
  if (tab === 'library' && reading) libraryTimer = setTimeout(async () => { if (tab === 'library') { await loadLibrary(); render(); } }, 4000);
}

const spent = (micro) => usd(micro / 1e6);
const passages = (n) => `${n.toLocaleString()} passage${n === 1 ? '' : 's'}`;
const shelves = (n) => `${n} ${n === 1 ? 'shelf' : 'shelves'}`;

function libraryTab() {
  if (!library) return [h('div', { class: 'empty' }, 'Loading the library…')];
  if (library.unavailable) return [h('div', { class: 'empty' }, 'Platform knowledge is not set up on this server. Install it from your terminal with:  plan --enable knowledge  and then  apply <id>.')];
  const { collections, limits, usage } = library.library;
  const head = h('div', { class: 'tiles inner' },
    tile('Books', usage.documents.toLocaleString(), `of ${limits.documents} · ${shelves(collections.length)}`),
    tile('Passages', usage.passages.toLocaleString(), `of ${limits.passages.toLocaleString()}`),
    tile('Space', mb(usage.stored_bytes), `of ${limits.stored_mb} MB`),
    tile('Adding books this month', spent(library.spent_micro), `ceiling ${spent(library.ceiling_micro)} for the whole platform`));
  const note = h('p', { class: 'privacy small muted' },
    'Users with platform knowledge switched on can search these books (as “library/<shelf>”) but cannot change them. Only add books you may share with your users. PDFs with text work; scanned pages are skipped. When the platform reaches the monthly ceiling no new book is read until next month; searching keeps working.');
  const bar = h('div', { class: 'btns', style: 'padding:0 16px 12px' }, h('button', { class: 'primary small', onclick: addShelf }, 'New shelf…'),
    libraryBusy ? h('span', { class: 'small muted' }, libraryBusy) : null);
  if (!collections.length) return [head, note, bar, h('div', { class: 'empty' }, 'The library is empty. Create a shelf (for example “science-9”) and add the school’s books to it.')];
  return [head, note, bar, ...collections.map(shelfSection)];
}

function shelfSection(c) {
  const books = libraryBooks[c.name] || [];
  const picker = h('input', { type: 'file', accept: '.pdf,.txt,.md,.markdown,.html,.htm', multiple: true, class: 'hidden', 'aria-label': `Add books to ${c.name}`,
    onchange: (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) uploadBooks(c.name, files); } });
  const rows = books.length ? books.map((d) => bookRow(c.name, d)) : [h('div', { class: 'small muted', style: 'padding:8px 16px' }, 'No books on this shelf yet.')];
  return h('section', { class: 'feature on', style: 'margin:0 16px 12px' },
    h('div', { class: 'feature-head' }, h('div', {}, h('h3', {}, c.title && c.title !== c.name ? `${c.title} (${c.name})` : c.name),
      h('div', { class: 'small muted' }, `${c.documents} book${c.documents === 1 ? '' : 's'} · ${passages(c.passages)}`)),
    h('div', { class: 'btns' }, picker, h('button', { class: 'small', onclick: () => picker.click() }, 'Add books…'),
      h('button', { class: 'small danger', onclick: () => removeShelf(c) }, 'Remove shelf…'))),
    h('div', { class: 'feature-body' }, rows));
}

function bookRow(shelf, d) {
  const [label, cls] = BOOK_STATES[d.state] || [d.state, 'offline'];
  const detail = d.state === 'ready' ? `${d.pages ? `${d.pages} page${d.pages === 1 ? '' : 's'} · ` : ''}${passages(d.passages || 0)}${d.message ? ` · ${d.message}` : ''}` : d.message || '';
  return h('div', { class: 'srow', style: 'grid-template-columns: minmax(140px, 1.4fr) 100px 1fr 80px' },
    h('span', { title: d.filename }, d.title || d.filename),
    h('span', {}, h('span', { class: `pill ${cls}` }, label)),
    h('span', { class: 'small muted' }, detail),
    h('button', { class: 'small danger', onclick: () => removeBook(shelf, d) }, 'Remove…'));
}

async function addShelf() {
  const r = await ask({ title: 'New library shelf', text: 'A shelf groups books users search together, for example one subject or topic. Users refer to it as library/<name>.',
    fields: [{ name: 'name', label: 'Name (lowercase letters, digits, - and _)', required: true, placeholder: 'science-9', maxlength: 40 },
      { name: 'title', label: 'Title shown to you (optional)', placeholder: 'Product guides', maxlength: 100 }], confirm: 'Create' });
  if (!r) return;
  try {
    await call(LIB, { method: 'POST', body: { name: r.name.trim(), title: r.title.trim() } });
    toast('Shelf created');
    await loadLibrary();
    render();
  } catch (e) {
    toast(e.message);
  }
}

async function removeShelf(c) {
  const r = await ask({ title: `Remove the shelf “${c.name}”`, text: `This deletes ${c.documents} book${c.documents === 1 ? '' : 's'} and their search data for every user. Users whose apps search library/${c.name} will get “no such collection”.`,
    fields: [{ name: 'confirm', label: `Type “${c.name}” to confirm`, required: true, placeholder: c.name, maxlength: 40 }], confirm: 'Remove', danger: true });
  if (!r) return;
  if (r.confirm.trim() !== c.name) { toast('The name did not match, so nothing was removed'); return; }
  try {
    await call(`${LIB}/${c.name}`, { method: 'DELETE' });
    toast('Shelf removed');
    await loadLibrary();
    render();
  } catch (e) {
    toast(e.message);
  }
}

async function removeBook(shelf, d) {
  const r = await ask({ title: `Remove “${d.title || d.filename}”`, text: 'The book and its search data are deleted. Adding the same file again costs almost nothing, because its embeddings are remembered for 90 days.', confirm: 'Remove', danger: true });
  if (!r) return;
  try {
    await call(`${LIB}/${shelf}/documents/${d.id}`, { method: 'DELETE' });
    toast('Book removed');
    await loadLibrary();
    render();
  } catch (e) {
    toast(e.message);
  }
}

/** The browser sends the file straight to S3 with the one-time form the platform gives, then tells the platform to read it. Files go one after another. */
async function uploadBooks(shelf, files) {
  for (const file of files) {
    libraryBusy = `Sending ${file.name}…`;
    render();
    try {
      const target = await call(`${LIB}/${shelf}/documents`, { method: 'POST', body: { filename: file.name, size: file.size } });
      const form = new FormData();
      for (const [field, value] of Object.entries(target.fields)) form.append(field, value);
      form.append('file', file); // S3 needs the file as the LAST field
      const sent = await fetch(target.url, { method: 'POST', body: form });
      if (!sent.ok) throw new Error(`The upload was refused (${sent.status}). The file may be larger than allowed.`);
      await call(`${LIB}/${shelf}/documents/${target.doc_id}/start`, { method: 'POST', body: {} });
      toast(`${file.name} is being read`);
    } catch (e) {
      toast(`${file.name}: ${e.message}`);
      $('error').textContent = `${file.name}: ${e.message}`;
    }
  }
  libraryBusy = '';
  await loadLibrary();
  render();
}

// ---------- the projects tab: source files students share through the platform instead of GitHub (projects.py) ----------
const PROJ = '/api/admin/projects';
let projects = null; // the answer of GET /api/admin/projects
let projectOpen = null; // { ref, project, files, history } for the project being looked at
let projectBusy = '';

async function loadProjects() {
  try {
    projects = await call(PROJ);
    if (projectOpen) projectOpen = { ref: projectOpen.ref, ...(await call(`${PROJ}/${projectOpen.ref}`)) };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) projectOpen = null;
    else $('error').textContent = e.message;
  }
}

async function projectAct(path, method, body, message) {
  projectBusy = message;
  render();
  let out = null;
  try {
    out = await call(path, { method, body });
    toast(message);
  } catch (e) {
    toast(e.message);
  }
  projectBusy = '';
  await loadProjects();
  render();
  return out;
}

const memberList = (text) => text.split(/[\s,]+/).map((m) => m.trim()).filter(Boolean);

async function newProject() {
  const names = tokens.map((t) => t.slug).join(', ');
  const r = await ask({ title: 'New team project', text: 'A team project is one set of source files that several users share (they use npm run pull and npm run push). Every user also has a personal project of their own.',
    fields: [{ name: 'id', label: 'Project id (lowercase letters, digits and -)', required: true, placeholder: 'robot-club', maxlength: 40 },
      { name: 'title', label: 'Title (optional)', placeholder: 'Robot club', maxlength: 80 },
      { name: 'members', label: `Members: site names separated by commas (${names || 'no users yet'})`, placeholder: 'asha, ravi', maxlength: 600 }], confirm: 'Create' });
  if (!r) return;
  await projectAct(PROJ, 'POST', { id: r.id.trim(), title: r.title.trim(), members: memberList(r.members) }, 'Project created');
}

async function editMembers(p) {
  const r = await ask({ title: `Members of ${p.title}`, text: 'Site names separated by commas. A user who is removed can no longer pull or push; their earlier changes stay in the project.',
    fields: [{ name: 'members', label: 'Members', required: true, value: p.members.join(', '), maxlength: 600 }], confirm: 'Save' });
  if (!r) return;
  await projectAct(`${PROJ}/${p.ref}`, 'POST', { members: memberList(r.members) }, 'Members saved');
}

async function deleteProject(p) {
  const r = await ask({ title: `Delete “${p.title}”`, text: `This deletes all ${p.files} file${p.files === 1 ? '' : 's'}, their older versions and the history, for everyone. It cannot be undone. Computers that already pulled the files keep their copy.`,
    fields: [{ name: 'confirm', label: `Type “${p.name}” to confirm`, required: true, placeholder: p.name, maxlength: 60 }], confirm: 'Delete', danger: true });
  if (!r) return;
  if (r.confirm.trim() !== p.name) { toast('The name did not match, so nothing was deleted'); return; }
  projectOpen = null;
  await projectAct(`${PROJ}/${p.ref}`, 'DELETE', undefined, 'Project deleted');
}

async function openFile(ref, path) {
  try {
    const out = await call(`${PROJ}/${ref}/file`, { method: 'POST', body: { path } });
    window.open(out.files[path].url, '_blank', 'noopener');
  } catch (e) {
    toast(e.message);
  }
}

async function putBack(ref, path, rev) {
  const r = await ask({ title: 'Put this version back', text: `${path} will be set to how it was in revision ${rev}. This makes a new revision; nothing is lost. If users changed the file since, their next push will ask them to pull first.`, fields: [], confirm: 'Put back' });
  if (!r) return;
  await projectAct(`${PROJ}/${ref}/restore`, 'POST', { path, rev }, 'File put back');
}

function projectsTab() {
  if (!projects) return [h('div', { class: 'empty' }, 'Loading the projects…')];
  const note = h('p', { class: 'privacy small muted' },
    'Every user can keep their source files on the platform (npm run push / npm run pull), so the same code is on every computer they use. For a team, make a team project and add its members: they share one set of files, and a file two people changed is never overwritten silently. You can read any file, put an earlier version back, freeze a project and clean up old versions. Limits: 500 files, 5 MB a file, 50 MB a project.');
  const bar = h('div', { class: 'btns', style: 'padding:0 16px 12px' }, h('button', { class: 'primary small', onclick: newProject }, 'New team project…'), projectBusy ? h('span', { class: 'small muted' }, projectBusy) : null);
  if (projectOpen?.project) return [note, bar, projectDetail(projectOpen)];
  const rows = projects.projects.length ? projects.projects.map((p) => h('button', { class: 'student', onclick: async () => { projectOpen = { ref: p.ref }; await loadProjects(); render(); }, 'aria-label': `Open ${p.title}` },
    h('span', { class: 'student-main' },
      h('span', { class: 'title' }, p.kind === 'team' ? p.title : `${p.name} (personal)`),
      h('span', { class: 'small muted' }, `${p.kind === 'team' ? `team · ${p.members.join(', ') || 'no members'}` : 'one user'} · revision ${p.rev} · ${p.files} file${p.files === 1 ? '' : 's'} · ${mb(p.bytes)}${p.updated_at ? ` · ${date(p.updated_at)}` : ''}`)),
    p.frozen ? chip('Frozen', 'Nothing can be pushed') : null))
    : [h('div', { class: 'empty' }, 'No projects yet. A user’s personal project appears when they first run npm run push; make a team project for a group.')];
  return [note, bar, ...rows];
}

function projectDetail(d) {
  const p = { ...d.project, ref: d.ref };
  const back = h('button', { class: 'small', onclick: () => { projectOpen = null; render(); } }, '← All projects');
  const actions = h('div', { class: 'btns' },
    p.kind === 'team' ? h('button', { class: 'small', onclick: () => editMembers(p) }, 'Members…') : null,
    h('button', { class: 'small', onclick: () => projectAct(`${PROJ}/${p.ref}`, 'POST', { frozen: !p.frozen }, p.frozen ? 'Project unfrozen' : 'Project frozen') }, p.frozen ? 'Unfreeze' : 'Freeze'),
    p.kind === 'team' ? h('button', { class: 'small', onclick: () => projectAct(`${PROJ}/${p.ref}`, 'POST', { catalogue: !p.catalogue }, p.catalogue ? 'No longer listed for users' : 'Listed for users who sign in with Google') }, p.catalogue ? 'Unlist from the platform catalogue' : 'List in the platform catalogue') : null,
    h('button', { class: 'small', onclick: async () => { const out = await projectAct(`${PROJ}/${p.ref}/compact`, 'POST', {}, 'Old versions removed'); if (out) toast(`Freed ${mb(out.freed_bytes)}`); } }, 'Clean up old versions'),
    h('button', { class: 'small danger', onclick: () => deleteProject(p) }, 'Delete…'));
  const head = h('div', { class: 'tiles inner' }, tile('Revision', p.rev, p.frozen ? 'frozen' : 'open'), tile('Files', p.files, `of ${p.limits.files}`), tile('Size', mb(p.bytes), `of ${p.limits.project_mb} MB`), tile('Stored versions', mb(p.stored), 'all uploads'));
  const files = d.files.length ? d.files.map((f) => h('div', { class: 'student' }, h('span', { class: 'student-main' }, h('span', { class: 'title' }, f.path),
      h('span', { class: 'small muted' }, `${mb(f.size)} · ${byLabel(f.by) || '—'} · revision ${f.rev}${f.ts ? ` · ${date(f.ts)}` : ''}`)),
    h('button', { class: 'small', onclick: () => openFile(p.ref, f.path) }, 'Open')))
    : [h('div', { class: 'small muted', style: 'padding:8px 16px' }, 'No files yet.')];
  const history = d.history.length ? d.history.map((r) => h('div', { class: 'student' }, h('span', { class: 'student-main' },
      h('span', { class: 'title' }, `Revision ${r.rev} · ${byLabel(r.by)}${r.label ? ` · ${r.label}` : ''}`),
      h('span', { class: 'small muted' }, `${date(r.ts)} · ${r.changes.map((c) => `${c.op === 'delete' ? 'deleted ' : ''}${c.path}`).join(', ').slice(0, 240)}`)),
    r.changes.length === 1 ? h('button', { class: 'small', onclick: () => putBack(p.ref, r.changes[0].path, r.rev) }, 'Put back') : null))
    : [h('div', { class: 'small muted', style: 'padding:8px 16px' }, 'No history yet.')];
  return h('section', { class: 'feature on', style: 'margin:0 16px 12px' },
    h('div', { class: 'feature-head' }, h('div', {}, h('h3', {}, p.kind === 'team' ? p.title : `${p.name} (personal)`), h('div', { class: 'small muted' }, p.kind === 'team' ? `Members: ${p.members.join(', ') || 'none'}` : 'Only this user')), back),
    h('div', { class: 'feature-body' }, head, actions, h('h4', { style: 'margin:12px 0 4px' }, 'Files'), ...files, h('h4', { style: 'margin:12px 0 4px' }, 'History (newest first)'), ...history));
}

// ---------- the worker tab: one small machine, off unless started (worker.py) ----------
let worker = null; // the answer of GET /api/admin/worker, or { unavailable: true }
let workerTimer = null;
let workerBusy = '';
const WORKER_STATES = { running: ['Running', 'active'], pending: ['Starting…', 'warn'], stopping: ['Stopping…', 'warn'], 'shutting-down': ['Stopping…', 'warn'], stopped: ['Off', 'offline'] };

async function loadWorker() {
  try {
    const out = await call('/api/admin/worker');
    worker = out.available === false ? { unavailable: true } : out;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 409)) worker = { unavailable: true };
    else $('error').textContent = e.message;
  }
  clearTimeout(workerTimer);
  if (tab === 'worker' && worker && ['pending', 'stopping', 'shutting-down'].includes(worker.state)) workerTimer = setTimeout(async () => { if (tab === 'worker') { await loadWorker(); render(); } }, 5000);
}

async function workerAct(path, body, message) {
  workerBusy = message;
  render();
  try {
    const out = await call(path, { method: 'POST', body });
    worker = out.available === false ? { unavailable: true } : out;
    toast(message);
  } catch (e) { toast(e.message); }
  workerBusy = '';
  clearTimeout(workerTimer);
  await loadWorker();
  render();
}

function workerTab() {
  if (!worker) return [h('div', { class: 'empty' }, 'Loading the worker…')];
  if (worker.unavailable) return [h('div', { class: 'empty' }, 'The compute worker is not installed on this server. It is a small machine that is off until you start it. Install it from your terminal with:  plan --enable worker  and then  apply <id>.')];
  const [label, cls] = WORKER_STATES[worker.state] || [worker.state, 'offline'];
  const on = ['running', 'pending'].includes(worker.state);
  const s = worker.settings;
  const m = worker.month;
  const lease = worker.lease;
  const head = h('div', { class: 'tiles inner' },
    tile('Machine', label, `${worker.instance_type} · ${worker.disk_gb} GB disk`),
    tile('Hours this month', `${(m.minutes / 60).toFixed(1)} of ${(m.cap_minutes / 60).toFixed(0)}`, m.compute_usd === null ? 'price unknown' : `about $${m.compute_usd.toFixed(2)} compute + $${m.disk_usd.toFixed(2)} disk`),
    tile('Time limit', `${s.max_minutes} min`, 'a watchdog stops it after this'));
  const note = h('p', { class: 'privacy small muted' }, 'A small machine for heavy checks that do not fit in a web request. It is off until you start it, nothing can connect to it from the internet, it can only use its own folder in the bucket, and today it runs no user code. The cost shown is an estimate from list prices; the AWS bill is the truth.');
  const buttons = h('div', { class: 'btns', style: 'padding:0 16px 12px' },
    h('button', { class: 'primary small', disabled: on || Boolean(workerBusy), onclick: () => workerAct('/api/admin/worker/start', { mode: 'run' }, 'Starting the machine: it runs the checks, writes a report and shuts itself down') }, 'Start now'),
    h('button', { class: 'small', disabled: on || Boolean(workerBusy), onclick: () => workerAct('/api/admin/worker/start', { mode: 'keep' }, 'Starting the machine and keeping it on until the time limit') }, 'Start and keep on'),
    h('button', { class: 'small danger', disabled: !on || Boolean(workerBusy), onclick: () => workerAct('/api/admin/worker/stop', {}, 'Stopping the machine') }, 'Stop now'),
    workerBusy ? h('span', { class: 'small muted' }, workerBusy) : null);
  const state = h('div', { class: 'small', style: 'padding:0 16px 12px' }, on && lease ? `On since ${when(lease.started * 1000)} (${lease.mode === 'keep' ? 'kept on' : 'runs, then shuts down'}), it will be stopped by ${when(lease.until * 1000)} at the latest.` : 'The machine is off. A stopped machine costs only its disk.');
  const hours = Array.from({ length: 24 }, (_, i) => [i, `${String(i).padStart(2, '0')}:00 UTC`]);
  const schedule = h('section', { class: `feature ${s.daily_enabled ? 'on' : ''}`, style: 'margin:0 16px 12px' },
    h('div', { class: 'feature-head' }, h('div', {}, h('h3', {}, 'Run every day'), h('div', { class: 'small muted' }, s.daily_enabled ? `Starts every day at ${String(s.hour_utc).padStart(2, '0')}:00 UTC and shuts itself down when done` : 'Off: the machine only runs when you start it')),
      switchControl('Run every day', s.daily_enabled, false, () => workerAct('/api/admin/worker/settings', { daily_enabled: !s.daily_enabled }, s.daily_enabled ? 'The daily start is off' : 'The daily start is on'))),
    h('div', { class: 'feature-body' }, h('div', { class: 'btns' },
      h('label', { class: 'small' }, 'Hour ', h('select', { 'aria-label': 'Hour (UTC)', onchange: (e) => workerAct('/api/admin/worker/settings', { hour_utc: Number(e.target.value) }, 'The daily hour is saved') },
        ...hours.map(([v, text]) => h('option', { value: v, selected: v === s.hour_utc }, text)))),
      h('label', { class: 'small' }, 'Time limit ', h('select', { 'aria-label': 'Time limit', onchange: (e) => workerAct('/api/admin/worker/settings', { max_minutes: Number(e.target.value) }, 'The time limit is saved') },
        ...[30, 60, 120, 180, 360].map((v) => h('option', { value: v, selected: v === s.max_minutes }, `${v} minutes`)))),
      h('label', { class: 'small' }, 'Monthly cap ', h('select', { 'aria-label': 'Monthly cap on machine hours', onchange: (e) => workerAct('/api/admin/worker/settings', { monthly_cap_minutes: Number(e.target.value) * 60 }, 'The monthly cap is saved') },
        ...[10, 20, 40, 80, 160].map((v) => h('option', { value: v, selected: v * 60 === s.monthly_cap_minutes }, `${v} hours`)))))));
  const last = worker.last
    ? h('section', { class: 'feature on', style: 'margin:0 16px 12px' }, h('div', { class: 'feature-head' }, h('div', {}, h('h3', {}, 'Last run'),
      h('div', { class: 'small muted' }, `${worker.last.started} · ${worker.last.seconds} s · ${worker.last.exit === 0 ? 'finished' : `ended with code ${worker.last.exit}`}`))),
      h('div', { class: 'feature-body' }, h('pre', { class: 'small', style: 'white-space:pre-wrap;overflow-wrap:anywhere;margin:0' }, worker.last.output || '')))
    : h('div', { class: 'small muted', style: 'padding:0 16px 12px' }, 'No run yet.');
  return [head, note, buttons, state, schedule, last];
}

// ---------- the traces tab: what happened in each answer, step by step (traces.py) ----------
const LEVEL_NAMES = { metadata: 'Numbers only (no text)', masked: 'Text with personal details hidden', full: 'Full text' };
const VIEW_NAMES = { off: 'Nothing', metadata: 'Numbers only', stored: 'Whatever is stored' };
let traceList = null; // { available, traces } or { unavailable: true }
let traceFilter = { slug: '', day: '' };
let traceOpen = null; // { slug, trace_id, data } the trace being read
let traceBusy = false;
let traceStatus = null; // { available, oldest, days_left, remind } for the expiry banner
let traceDaily = null; // { days: [{ day, answers, refused, errors, tokens, cost_micro, llm_ms }] } the last days, newest first

async function loadTraces(more = false) {
  traceBusy = true;
  try {
    const q = new URLSearchParams();
    if (traceFilter.slug) q.set('slug', traceFilter.slug);
    if (traceFilter.day) q.set('day', traceFilter.day);
    if (more && traceList?.traces?.length) q.set('before', String(traceList.traces.at(-1).started));
    const out = await call(`/api/admin/traces?${q}`);
    traceList = out.available === false ? { unavailable: true } : more ? { ...out, traces: [...traceList.traces, ...out.traces] } : out;
    if (!more) {
      traceStatus = await call('/api/admin/traces/status').catch(() => null);
      traceDaily = await call('/api/admin/traces/summary?days=14').catch(() => null);
    }
  } catch (e) {
    $('error').textContent = e.message;
  }
  traceBusy = false;
}

async function openTrace(slug, id) {
  if (traceOpen?.trace_id === id) { traceOpen = null; render(); return; }
  traceOpen = { slug, trace_id: id, data: null };
  render();
  try { traceOpen.data = await call(`/api/admin/traces/${slug}/${id}`); } catch (e) { traceOpen = null; toast(e.message); }
  render();
}

async function deleteTrace(slug, id) {
  const r = await ask({ title: 'Delete this trace', text: 'The steps of this answer are removed now (they would expire by themselves anyway). This cannot be undone.', confirm: 'Delete', danger: true });
  if (!r) return;
  try { await call(`/api/admin/traces/${slug}/${id}`, { method: 'DELETE' }); traceOpen = null; toast('Trace deleted'); await loadTraces(); } catch (e) { toast(e.message); }
  render();
}

const when = (ms) => new Date(ms).toLocaleString();
const micro = (n) => (n ? `$${(n / 1e6).toFixed(n < 1e4 ? 4 : 3)}` : '$0');

function tracesTab() {
  if (!traceList) return [h('div', { class: 'empty' }, 'Loading traces…')];
  if (traceList.unavailable) return [h('div', { class: 'empty' }, 'Traces are not set up on this server. Install them from your terminal with:  plan --enable traces  and then  apply <id>.')];
  const slugs = h('select', { 'aria-label': 'User', onchange: (e) => { traceFilter.slug = e.target.value; reloadTraces(); } },
    h('option', { value: '' }, 'All users'), ...tokens.filter((t) => t.traces?.available).map((t) => h('option', { value: t.slug, selected: t.slug === traceFilter.slug }, `${t.student_name} (${t.slug})`)));
  const day = h('input', { type: 'date', value: traceFilter.day, 'aria-label': 'Day', onchange: (e) => { traceFilter.day = e.target.value; reloadTraces(); } });
  const bar = h('div', { class: 'btns', style: 'padding:12px 16px' }, slugs, day, h('button', { class: 'small', onclick: reloadTraces }, 'Refresh'), h('button', { class: 'small', onclick: downloadArchive }, 'Download archive…'), traceBusy ? h('span', { class: 'small muted' }, 'Loading…') : null);
  const banner = traceStatus?.remind ? h('div', { class: 'privacy small', role: 'status', style: 'margin:12px 16px;padding:10px 12px;border:1px solid var(--warn, #c90);border-radius:8px' },
    `Traces from ${traceStatus.oldest.day} will be deleted automatically in ${traceStatus.days_left} day${traceStatus.days_left === 1 ? '' : 's'}. To keep them, use “Download archive…”. The file may contain personal text: keep it safe.`) : null;
  const note = h('p', { class: 'privacy small muted' }, 'One row is one answer. Open it to see each step: the search, the AI call and the app’s own steps. By default no text is stored, only sizes, scores and costs; set how much text is kept for each user on their card. Every trace is deleted automatically after the user’s retention (30, 60 or 90 days).');
  const daily = dailyTable();
  if (!traceList.traces.length) return [banner, daily, bar, note, h('div', { class: 'empty' }, 'No traces for this filter yet. They appear when a user’s app uses the platform AI or the books.')];
  const rows = traceList.traces.flatMap((t) => {
    const opened = traceOpen?.trace_id === t.trace_id;
    const row = h('div', { class: 'srow', style: 'grid-template-columns: 150px minmax(110px,1fr) 70px 80px 90px 60px; cursor:pointer', role: 'button', tabindex: 0,
      onclick: () => openTrace(t.slug, t.trace_id), onkeydown: (e) => { if (e.key === 'Enter') openTrace(t.slug, t.trace_id); } },
      h('span', { class: 'small' }, when(t.started)), h('span', { title: t.trace_id }, `${t.slug} · ${t.trace_id.slice(3, 9)}`),
      h('span', { class: 'small muted' }, `${t.spans} step${t.spans === 1 ? '' : 's'}`), h('span', { class: 'small muted' }, `${(t.tokens || 0).toLocaleString()} tok`),
      h('span', { class: 'small muted' }, micro(t.cost_micro)), t.errors ? h('span', { class: 'pill expired' }, 'error') : h('span', { class: 'small muted' }, t.level));
    return opened ? [row, traceDetail()] : [row];
  });
  const more = traceList.traces.length >= 50 ? [h('div', { class: 'btns', style: 'padding:12px 16px' }, h('button', { class: 'small', onclick: async () => { await loadTraces(true); render(); } }, 'Older…'))] : [];
  return [banner, daily, bar, note, ...rows, ...more];
}

const isoDay = (d) => d.toISOString().slice(0, 10);

/** One file for everything: pages are fetched until the range is done, joined as JSON lines and compressed in the browser. */
async function downloadArchive() {
  const today = new Date();
  const r = await ask({ title: 'Download an archive of traces', text: 'One file (JSON lines, compressed) with whole traces for the dates you choose. It holds what was stored: text appears only for users whose setting stores text. Once the file leaves the platform it is yours to protect.',
    fields: [{ name: 'slug', label: 'User', options: [['', 'All users'], ...tokens.filter((t) => t.traces?.available).map((t) => [t.slug, `${t.student_name} (${t.slug})`])], value: traceFilter.slug },
      { name: 'shelf', label: 'Only answers that searched this shelf (optional, for example science or library/science)', value: '' },
      { name: 'from', label: 'From', type: 'date', value: isoDay(new Date(today - 90 * 86400000)), required: true },
      { name: 'to', label: 'To', type: 'date', value: isoDay(today), required: true }], confirm: 'Download' });
  if (!r) return;
  const lines = [];
  let cursor = null;
  try {
    do {
      const q = new URLSearchParams({ from: r.from, to: r.to });
      if (r.slug) q.set('slug', r.slug);
      if (r.shelf.trim()) q.set('shelf', r.shelf.trim());
      if (cursor) q.set('cursor', JSON.stringify(cursor));
      const page = await call(`/api/admin/traces/export?${q}`);
      for (const rec of page.records) lines.push(JSON.stringify(rec));
      cursor = page.next;
      toast(`Collected ${lines.length} trace${lines.length === 1 ? '' : 's'}…`);
    } while (cursor);
  } catch (e) { toast(e.message); return; }
  if (!lines.length) { toast('No traces in that range.'); return; }
  const raw = new Blob([`${lines.join('\n')}\n`]);
  const zipped = typeof CompressionStream === 'function';
  const blob = zipped ? await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob() : raw;
  const link = h('a', { href: URL.createObjectURL(blob), download: `traces-${r.from}-to-${r.to}${r.slug ? `-${r.slug}` : ''}.jsonl${zipped ? '.gz' : ''}` });
  document.body.append(link);
  link.click();
  link.remove();
  toast(`Archive downloaded: ${lines.length} trace${lines.length === 1 ? '' : 's'}`);
}

/** The last days at a glance: a rising “books do not say” share or a rising error share is the first sign that something changed. */
function dailyTable() {
  const days = traceDaily?.days || [];
  if (!days.length) return null;
  const pct = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : '–');
  const head = h('div', { class: 'srow small muted', style: 'grid-template-columns: 110px 70px 110px 70px 90px 80px' }, h('span', {}, 'Day'), h('span', {}, 'Answers'), h('span', {}, '“Books do not say”'), h('span', {}, 'Errors'), h('span', {}, 'Tokens'), h('span', {}, 'Cost'));
  const rows = days.map((d) => h('div', { class: 'srow small', style: 'grid-template-columns: 110px 70px 110px 70px 90px 80px' }, h('span', {}, d.day), h('span', {}, d.answers.toLocaleString()), h('span', {}, pct(d.refused, d.answers)),
    h('span', {}, pct(d.errors, d.answers)), h('span', {}, (d.tokens || 0).toLocaleString()), h('span', {}, micro(d.cost_micro))));
  return h('details', { style: 'margin:8px 16px' }, h('summary', { class: 'small' }, `Last ${days.length} day${days.length === 1 ? '' : 's'}: answers, refusals, errors and cost`), head, ...rows,
    h('p', { class: 'small muted' }, 'You get an email (when alert email is set up) if the share of “books do not say” jumps by 15 points over the week before, or 20% of answers have an error. Today’s row is live; earlier days are written each night.'));
}

async function reloadTraces() { traceOpen = null; render(); await loadTraces(); render(); }

function attrLines(attrs) {
  return Object.entries(attrs || {}).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) =>
    h('div', { class: 'small', style: 'display:grid;grid-template-columns:150px 1fr;gap:8px' }, h('span', { class: 'muted' }, k),
      h('span', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, typeof v === 'object' ? JSON.stringify(v, null, 1) : String(v))));
}

function traceDetail() {
  const box = h('div', { style: 'padding:8px 16px 16px;background:rgba(127,127,127,.06)' });
  if (!traceOpen.data) { box.append(h('div', { class: 'small muted' }, 'Loading…')); return box; }
  const { trace, spans } = traceOpen.data;
  box.append(h('div', { class: 'small muted' }, `${trace.trace_id} · stored as: ${LEVEL_NAMES[trace.level] || trace.level}`));
  for (const s of spans) {
    box.append(h('section', { style: 'margin:10px 0;border-left:3px solid #888;padding-left:10px' },
      h('div', {}, h('strong', {}, s.name), ' ', h('span', { class: `pill ${s.status === 'error' ? 'expired' : s.status === 'skipped' ? 'warn' : 'active'}` }, s.status),
        h('span', { class: 'small muted' }, ` ${s.source} · ${s.dur_ms} ms · ${new Date(s.ts).toLocaleTimeString()}`)), ...attrLines(s.attrs)));
  }
  box.append(h('div', { class: 'btns' }, h('button', { class: 'small', onclick: () => copyText(JSON.stringify(traceOpen.data, null, 2)).then(() => toast('Copied')) }, 'Copy as JSON'),
    h('button', { class: 'small danger', onclick: () => deleteTrace(trace.slug, trace.trace_id) }, 'Delete…')));
  return box;
}

/** Per-student trace settings (card on the student's panel). */
function tracesFeature(t, live, btn) {
  const x = t.traces;
  return feature({ title: 'Traces', hint: x.enabled ? `${LEVEL_NAMES[x.level]} · kept ${x.retention_days} days` : 'Not recording this user’s answers', on: x.enabled, disabled: !live,
    onToggle: () => act(`/api/admin/tokens/${t.id}/traces`, { enabled: !x.enabled }, x.enabled ? `Traces switched off for ${t.slug}` : `Traces switched on for ${t.slug}`),
    body: [h('div', { class: 'small' }, `Stored: ${LEVEL_NAMES[x.level]}`), h('div', { class: 'small' }, `Kept: ${x.retention_days} days`),
      h('div', { class: 'small' }, `The user sees: ${VIEW_NAMES[x.student_view]} (in their project: npm run traces)`),
      h('div', { class: 'small' }, `At most ${x.daily_limit.toLocaleString()} new traces a day`),
      h('div', { class: 'btns' }, btn('Change…', () => editTraces(t)), btn('See their traces', () => { closeDrawer(); traceFilter = { slug: t.slug, day: '' }; tab = 'traces'; reloadTraces(); }),
        btn('Delete all their traces…', () => clearTraces(t), 'danger')),
      h('p', { class: 'privacy small muted' }, 'Numbers only is the default: what visitors typed is never stored. Choose more text only for projects whose users know their questions are recorded.')] });
}

async function clearTraces(t) {
  const r = await ask({ title: `Delete all traces of ${t.slug}`, text: 'Every recorded answer of this user is removed now (they would expire by themselves anyway). Download an archive first if you want to keep them. This cannot be undone.', confirm: 'Delete all', danger: true });
  if (!r) return;
  let total = 0;
  try {
    for (let more = true; more;) {
      const out = await call(`/api/admin/tokens/${t.id}/traces/clear`, { method: 'POST', body: {} });
      total += out.removed;
      more = out.more;
      toast(`Deleted ${total} trace${total === 1 ? '' : 's'}…`);
    }
  } catch (e) { toast(e.message); return; }
  toast(`Deleted ${total} trace${total === 1 ? '' : 's'} of ${t.slug}`);
  traceList = null;
}

async function editTraces(t) {
  const x = t.traces;
  const r = await ask({ title: `Traces for ${t.slug}`, text: 'How much of each answer is stored. It applies to answers from now on; older traces stay as they were until they expire or you delete them.',
    fields: [{ name: 'level', label: 'Stored', options: Object.entries(LEVEL_NAMES), value: x.level },
      { name: 'retention_days', label: 'Kept for', options: [[30, '30 days'], [60, '60 days'], [90, '90 days']], value: x.retention_days },
      { name: 'student_view', label: 'The user can see', options: Object.entries(VIEW_NAMES), value: x.student_view },
      { name: 'daily_limit', label: 'New traces a day (0 stops recording)', type: 'number', value: x.daily_limit, min: 0, max: 100000, required: true }], confirm: 'Save' });
  if (r) act(`/api/admin/tokens/${t.id}/traces`, { level: r.level, retention_days: Number(r.retention_days), student_view: r.student_view, daily_limit: Number(r.daily_limit) }, 'Trace settings saved');
}

// ---------- the detail panel (opens when you click a student) ----------
const drawer = h('dialog', { class: 'drawer', 'aria-label': 'User details' });
document.body.append(drawer);
drawer.addEventListener('click', (e) => { if (e.target === drawer) closeDrawer(); });
drawer.addEventListener('close', () => { openId = null; if (EMBED?.what === 'drawer') closeEmbed(); });

async function loadPeople(id) {
  try {
    peopleBy[id] = await call(`/api/admin/tokens/${id}/people`);
  } catch (e) {
    peopleBy[id] = { members: [], invites: [], limit: 0 };
    toast(e.message);
  }
  if (openId === id) fillDrawer();
}

async function addPeople(t) {
  const r = await ask({ title: `Add people to ${t.student_name || t.slug}`, text: 'E-mail addresses, separated by spaces or commas. Someone who has already signed in becomes a member now; the others join when they first sign in with Google. Their address is let in even if it is on no list.',
    fields: [{ name: 'emails', label: 'E-mail addresses', placeholder: 'ann@school.edu, bob@school.edu', required: true }], confirm: 'Add' });
  if (!r) return;
  try {
    const out = await call(`/api/admin/tokens/${t.id}/people`, { method: 'POST', body: { emails: r.emails } });
    peopleBy[t.id] = out;
    toast(addedText(out.result));
    fillDrawer();
  } catch (e) {
    toast(e.message);
  }
}

async function removePerson(t, who, label) {
  const r = await ask({ title: `Remove ${label}?`, text: 'Their token for this project stops working at once. Their other projects are not affected.', confirm: 'Remove', danger: true });
  if (!r) return;
  try {
    peopleBy[t.id] = await call(`/api/admin/tokens/${t.id}/people/remove`, { method: 'POST', body: who });
    toast('Removed');
    fillDrawer();
  } catch (e) {
    toast(e.message);
  }
}

// ---------- the student view: the real student page, in its own tab, with a one-hour session for this project ----------
// docs/notes/TEACHER-STUDENT-VIEW-PLAN.md. The session goes to the new tab by postMessage, never in a URL, and only to this origin.
let previewHandoffs = []; // { win, session, token } waiting for their new tab to say it is ready

async function openStudentView(t) {
  if (t.status === 'revoked') { toast('A revoked project has no user view.'); return; }
  // Opened inside the click itself, so the browser does not treat it as an unasked popup. The session is fetched afterwards.
  const win = window.open('about:blank', '_blank');
  if (!win) { toast('Allow pop-ups for this site to open the user view.'); return; }
  try {
    const { session, token } = await call(`/api/admin/tokens/${t.id}/student-session`, { method: 'POST', body: {} });
    previewHandoffs = [...previewHandoffs.filter((p) => !p.win.closed), { win, session, token }];
    win.location.href = 'app/index.html#/workspace?preview=1'; // the new portal's workspace, as the user sees it
  } catch (e) {
    win.close();
    toast(e.message);
  }
}

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.data?.type !== 'student-preview-ready') return;
  const found = previewHandoffs.find((p) => p.win === event.source);
  if (!found) return;
  previewHandoffs = previewHandoffs.filter((p) => p !== found);
  found.win.postMessage({ type: 'student-preview-session', session: found.session, token: found.token }, location.origin);
});

function openDrawer(id) {
  openId = id;
  fillDrawer();
  loadPeople(id);
  if (!drawer.open) drawer.showModal();
  const t = tokens.find((x) => x.id === id);
  if (t?.storage?.enabled) loadOverview().then(() => { if (openId === id) fillDrawer(); });
}

function closeDrawer() {
  if (drawer.open) drawer.close();
  openId = null;
}

function refreshDrawer() {
  if (openId && drawer.open) fillDrawer();
}

function fillDrawer() {
  const t = tokens.find((x) => x.id === openId);
  if (!t) { closeDrawer(); return; }
  const top = drawer.scrollTop;
  drawer.replaceChildren(drawerContent(t));
  drawer.scrollTop = top;
}

function feature({ title, hint, on, disabled, onToggle, body }) {
  return h('section', { class: `feature ${on ? 'on' : ''}` },
    h('div', { class: 'feature-head' }, h('div', {}, h('h3', {}, title), h('div', { class: 'small muted' }, hint)), onToggle ? switchControl(title, on, disabled, onToggle) : null),
    body && on ? h('div', { class: 'feature-body' }, body) : null);
}

/** Background jobs: work that takes longer than a web request (a chain of AI calls, a report). Off by default; the limits keep the cost bounded. */
function jobsFeature(t, live, btn) {
  const j = t.backend.jobs;
  const hint = !t.backend.enabled ? 'Switch the backend on first'
    : j.enabled ? `Up to ${j.minutes} minute${j.minutes === 1 ? '' : 's'} each · ${j.ready ? 'ready' : 'the user publishes the backend again to set it up'}`
      : 'Lets the user run work that takes longer than a request (a chain of AI calls, a report)';
  return feature({ title: 'Background jobs', hint, on: j.enabled, disabled: !live || !t.backend.enabled, onToggle: () => toggleJobs(t),
    body: [meter('Jobs today', j.used_today, j.per_day, `${j.used_today.toLocaleString()} / ${j.per_day.toLocaleString()} today · ${j.concurrent} at a time`),
      h('div', { class: 'btns' }, btn('Edit limits…', () => editJobs(t)))] });
}

function drawerContent(t) {
  const live = t.status !== 'revoked';
  const btn = (label, fn, cls = '') => h('button', { class: `small ${cls}`, onclick: fn }, label);
  const features = [];

  if (t.custom_domain.available) {
    const d = t.custom_domain;
    features.push(feature({ title: 'Custom domain', hint: d.domain ? `${d.domain} · ${d.state.replace('_', ' ')}` : 'Lets the user point their own domain at the site', on: d.enabled, disabled: !live, onToggle: () => toggleDomain(t) }));
  }
  if (t.backend.available) {
    const b = t.backend, u = b.usage;
    features.push(feature({ title: 'Backend', hint: b.enabled ? `One function per user · ${b.state === 'none' ? 'no function yet' : b.state}` : 'A small server-side function for the user’s site', on: b.enabled, disabled: !live, onToggle: () => toggleBackend(t),
      body: [u ? meter('Runs', u.used, u.limit, `${u.used.toLocaleString()} / ${u.limit.toLocaleString()} ${PER[u.period]}`) : null,
        h('div', { class: 'btns' }, btn('Edit allowance…', () => editRuns(t)), btn('+1,000 runs', () => addRuns(t)))] }));
    if (b.jobs) features.push(jobsFeature(t, live, btn));
    if (t.ai.available) {
      const a = t.ai;
      features.push(feature({ title: 'Platform AI', hint: a.enabled ? `${a.model}${a.key_active ? '' : ' · paused while the token is not active'}` : 'A capped AI key, no key of their own needed', on: a.enabled, disabled: !live, onToggle: () => toggleAi(t),
        body: [meter('Spend', a.used_usd, a.limit_usd, `${usd(a.used_usd)} / ${usd(a.limit_usd)} ${PER[a.period]}${a.approx_calls ? ` · about ${a.approx_calls.toLocaleString()} answers` : ''}`),
          h('div', { class: 'small muted' }, voiceRouteText(a, t.backend)),
          a.enabled && a.logo_ideas_offered ? h('div', { class: 'small muted' }, a.logo_ideas ? 'Logo ideas: on (a vector image model draws logo ideas, about $0.08 each from this cap, at most 10 a day)' : 'Logo ideas: off (the user\'s editor draws the logo itself)') : null,
          h('div', { class: 'btns' }, btn('Edit cap…', () => editAi(t)), a.enabled && a.logo_ideas_offered ? btn(a.logo_ideas ? 'Logo ideas off' : 'Logo ideas on', () => toggleLogoIdeas(t)) : null)] }));
    }
    if (t.storage?.available) features.push(storageFeature(t, live, btn));
    if (t.knowledge?.available) features.push(knowledgeFeature(t, live, btn));
    if (t.traces?.available) features.push(tracesFeature(t, live, btn));
  }
  if (t.playground?.available) features.push(playgroundFeature(t, { live, call, reload: load, redraw: refreshDrawer, feature }));
  if (t.leads?.available) features.push(leadsFeature(t, { live, call, reload: load, feature, openTab: () => { closeDrawer(); $('tab-leads').click(); } }));
  if (t.site_feedback?.available) features.push(siteFeedbackFeature(t, { live, call, reload: load, feature, openTab: () => { closeDrawer(); $('tab-feedback').click(); } }));
  if (t.site_chat?.available) features.push(siteChatFeature(t, { live, call, reload: load, redraw: refreshDrawer, feature })); // Studio chat on client sites (site_chat.js)

  return h('div', { class: 'drawer-body' },
    h('header', { class: 'drawer-head' },
      avatar(t, 'lg'),
      h('div', { class: 'drawer-title' }, h('h2', {}, t.student_name || t.slug),
        h('div', { class: 'small muted' }, t.slug, ' · ', h('a', { href: t.url, target: '_blank', rel: 'noopener' }, t.url.replace('https://', '')))),
      h('button', { class: 'icon-button', onclick: closeDrawer, 'aria-label': 'Close' }, '×')),
    h('div', { class: 'drawer-status' }, statusPill(t), t.regen.state === 'pending' ? h('span', { class: 'pill warn' }, 'Regeneration requested') : null),
    h('section', { class: 'feature on' },
      h('h3', {}, 'Project token'),
      expiryBar(t),
      h('dl', { class: 'facts' },
        h('dt', {}, 'Token'), h('dd', {}, tokenRow(t, { call, message: (token) => studentMessage(token, t) })),
        h('dt', {}, 'Created'), h('dd', {}, date(t.created_at)),
        h('dt', {}, 'Expires'), h('dd', {}, date(t.expires_at)),
        h('dt', {}, 'Goes offline'), h('dd', {}, date(t.offline_at)),
        h('dt', {}, 'Last deploy'), h('dd', {}, t.last_deploy_at ? date(t.last_deploy_at) : 'never'),
        h('dt', {}, 'Kit'), h('dd', {}, kitLabel(t.kit))),
      live ? h('div', { class: 'btns' }, studentViewButton(t), btn('Extend…', () => extend(t)), !t.archived ? btn('Take offline…', () => offline(t)) : (t.expires_at > now() ? btn('Bring online', () => online(t)) : null), btn('Revoke…', () => revoke(t), 'danger')) : h('p', { class: 'small muted', style: 'margin:0' }, 'This token is revoked. Features are locked.')),
    publicNameSection(t, { live, call, reload: load }),
    releaseSection(t, { base: `/api/admin/tokens/${t.id}`, call, reload: load, who: 'teacher' }),
    buildLevelsSection(t, { live, call, reload: load }),
    peopleSection({ data: peopleBy[t.id] || null, locked: !live, onAdd: () => addPeople(t), onRemove: (who, label) => removePerson(t, who, label),
      onSettings: () => { closeDrawer(); $('tab-google').click(); }, onInvite: () => copyText(inviteText(t.student_name || t.slug, studentPortal())) }),
    h('h3', { class: 'section-title' }, 'Features'),
    masterSwitch(t, { live, call, reload: load }),
    ...(features.length ? features : [h('p', { class: 'small muted', style: 'margin:0' }, 'No optional features are switched on for this platform yet. Switch them on in your terminal with:  plan --enable backend,ai,gemini,storage  and then  apply <id>  (see the admin guide). Each one stays off for every user until you switch it on here.')]));
}

function storageFeature(t, live, btn) {
  const s = t.storage;
  const u = s.usage || { data_bytes: 0, items: 0, ops_used: 0 };
  const l = s.limits;
  const row = overview && !overview.unavailable ? overview.students.find((r) => r.id === t.id) : null;
  const files = row ? row.files : null;
  return feature({ title: 'Platform storage', hint: s.enabled ? 'A private database and file area' : 'A small private database and file area, with hard caps', on: s.enabled, disabled: !live, onToggle: () => toggleStorage(t),
    body: [meter('Records', u.data_bytes, l.data_mb * MB, `${mb(u.data_bytes)} / ${l.data_mb} MB · ${u.items.toLocaleString()} items`),
      files ? meter('Files', files.bytes, l.files_mb * MB, `${mb(files.bytes)} / ${l.files_mb} MB · ${files.count} files`) : h('div', { class: 'small muted' }, `Files: up to ${l.files_mb} MB (loading usage…)`),
      meter('Operations', u.ops_used, l.ops_limit, `${u.ops_used.toLocaleString()} / ${l.ops_limit.toLocaleString()} ${PER[l.ops_period]}`),
      h('div', { class: 'btns' }, btn('Edit caps…', () => editStorage(t)), btn('Clear storage…', () => clearStorage(t), 'danger')),
      h('p', { class: 'privacy small muted' }, 'You see sizes and counts only. What a user stores is private to them.')] });
}

const tokenText = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Class knowledge: a book shelf the student's app answers from. The teacher sees counts and sizes, never the books. */
function knowledgeFeature(t, live, btn) {
  const k = t.knowledge;
  const u = k.usage || { documents: 0, passages: 0, stored_bytes: 0, searches_used: 0, embed_tokens_month: 0 };
  const l = k.limits;
  return feature({ title: 'Platform knowledge', hint: k.enabled ? 'A book shelf the user’s app answers from, plus the platform library' : 'Lets the user’s app answer from books (PDF and text), with sources', on: k.enabled, disabled: !live, onToggle: () => toggleKnowledge(t),
    body: [meter('Books', u.documents, l.documents, `${u.documents.toLocaleString()} / ${l.documents.toLocaleString()} books · up to ${l.collections} shelves`),
      meter('Passages', u.passages, l.passages, `${u.passages.toLocaleString()} / ${l.passages.toLocaleString()}`),
      meter('Space', u.stored_bytes, l.stored_mb * MB, `${mb(u.stored_bytes)} / ${l.stored_mb} MB`),
      meter('Searches', u.searches_used, l.searches_limit, `${u.searches_used.toLocaleString()} / ${l.searches_limit.toLocaleString()} ${PER[l.searches_period]}`),
      meter('Adding books this month', u.embed_tokens_month, l.embed_tokens, `${tokenText(u.embed_tokens_month)} / ${tokenText(l.embed_tokens)} tokens`),
      h('div', { class: 'btns' }, btn('Edit limits…', () => editKnowledge(t)), btn('Remove all books…', () => clearKnowledge(t), 'danger')),
      h('p', { class: 'privacy small muted' }, 'You see counts and sizes only. What a user adds to their shelf is private to them. The platform library is under the Library tab.')] });
}

// ---------- actions ----------
async function toggleKnowledge(t) {
  const enabled = !t.knowledge.enabled;
  act(`/api/admin/tokens/${t.id}/knowledge`, { enabled },
    enabled ? `Platform knowledge switched on for ${t.slug}: up to ${t.knowledge.limits.documents} books. They publish their backend again to receive the key` : `Platform knowledge switched off for ${t.slug}: their books are kept but not served`);
}

async function editKnowledge(t) {
  const l = t.knowledge.limits, b = l.bounds;
  const num = (name, label, extra = {}) => ({ name, label, type: 'number', value: l[name], min: b[name][0], max: b[name][1], required: true, ...extra });
  const r = await ask({ title: `Platform knowledge limits for ${t.slug}`,
    text: 'Hard limits, checked by the platform before any money is spent. Reading a book costs a few US cents once; searching costs almost nothing.',
    fields: [num('collections', 'Shelves (collections)'), num('documents', 'Books in all'), num('passages', 'Passages in all (a 300-page book is about 500 to 900)'),
      num('stored_mb', 'Space for books and their search data (MB)'), num('upload_mb', 'Largest file (MB)'), num('searches_limit', 'Searches allowed'),
      { name: 'searches_period', label: 'Per', options: [['day', 'day'], ['month', 'month'], ['total', 'total (whole token life)']], value: l.searches_period },
      num('embed_tokens', 'Adding books: embedding tokens per month (1 page is about 500)')], confirm: 'Save' });
  if (!r) return;
  const body = { searches_period: r.searches_period };
  for (const name of ['collections', 'documents', 'passages', 'stored_mb', 'upload_mb', 'searches_limit', 'embed_tokens']) body[name] = Number(r[name]);
  act(`/api/admin/tokens/${t.id}/knowledge`, body, 'Platform knowledge limits saved');
}

/** Removes every book the student added. The teacher never sees them; the key, switch and limits stay. Typing the name guards against a slip. */
async function clearKnowledge(t) {
  const r = await ask({ title: `Remove all books of ${t.slug}`,
    text: 'This deletes every shelf and book the user added, with its search data. You will not see them, and it cannot be undone. Their access and limits stay as they are. The platform library is not touched.',
    fields: [{ name: 'confirm', label: `Type “${t.slug}” to confirm`, required: true, placeholder: t.slug, maxlength: 40 }], confirm: 'Remove', danger: true });
  if (!r) return;
  if (r.confirm.trim() !== t.slug) { toast('The name did not match, so nothing was removed'); return; }
  try {
    const { cleared } = await call(`/api/admin/tokens/${t.id}/knowledge/clear`, { method: 'POST', body: {} });
    toast(`Removed ${shelves(cleared.removed.length)}`);
    await load();
  } catch (e) {
    toast(e.message);
    $('error').textContent = e.message;
  }
}

async function act(path, body, message) {
  try {
    await call(path, { method: 'POST', body });
    toast(message);
    await load();
  } catch (e) {
    $('error').textContent = e.message;
    toast(e.message);
  }
}

async function extend(t) {
  const r = await ask({ title: `Extend ${t.slug}`, text: 'Days are added to the current expiry (or counted from today if it has already expired).',
    fields: [{ name: 'days', label: 'Days to add', type: 'number', value: 7, min: 1, max: 365, required: true }], confirm: 'Extend' });
  if (r) act(`/api/admin/tokens/${t.id}/extend`, { days: Number(r.days) }, 'Extended');
}

async function toggleStorage(t) {
  const enabled = !t.storage.enabled;
  act(`/api/admin/tokens/${t.id}/storage`, { enabled },
    enabled ? `Storage switched on for ${t.slug}: ${t.storage.limits.data_mb} MB of data and ${t.storage.limits.files_mb} MB of files` : `Storage switched off for ${t.slug}: their data is kept but not served`);
}

async function editStorage(t) {
  const l = t.storage.limits;
  const r = await ask({ title: `Storage caps for ${t.slug}`,
    text: 'Hard limits, enforced by the platform on every call. Data is small JSON records (up to 64 KB each); files are up to 5 MB each.',
    fields: [{ name: 'data_mb', label: 'Database size (MB)', type: 'number', value: l.data_mb, min: 1, max: 100, required: true },
      { name: 'files_mb', label: 'File space (MB)', type: 'number', value: l.files_mb, min: 1, max: 500, required: true },
      { name: 'ops_limit', label: 'Operations allowed (each read, write or file call is one)', type: 'number', value: l.ops_limit, min: 0, max: 1000000, required: true },
      { name: 'ops_period', label: 'Per', options: [['day', 'day'], ['month', 'month'], ['total', 'total (whole token life)']], value: l.ops_period }], confirm: 'Save' });
  if (r) act(`/api/admin/tokens/${t.id}/storage`, { data_mb: Number(r.data_mb), files_mb: Number(r.files_mb), ops_limit: Number(r.ops_limit), ops_period: r.ops_period }, 'Storage caps saved');
}

/** Empties what a student stored. The teacher never sees it; the student's key, switch and caps stay. Typing the name guards against a slip. */
async function clearStorage(t) {
  const r = await ask({ title: `Clear storage for ${t.slug}`,
    text: 'This deletes what the user saved. You will not see it, and it cannot be undone from here (deleted files can still be restored by the owner for 30 days). Their access and caps stay as they are.',
    fields: [{ name: 'scope', label: 'What to clear', options: [['all', 'Records and files'], ['data', 'Records only'], ['files', 'Files only']], value: 'all' },
      { name: 'confirm', label: `Type “${t.slug}” to confirm`, required: true, placeholder: t.slug, maxlength: 40 }], confirm: 'Clear', danger: true });
  if (!r) return;
  if (r.confirm.trim() !== t.slug) { toast('The name did not match, so nothing was cleared'); return; }
  try {
    const { cleared } = await call(`/api/admin/tokens/${t.id}/storage/clear`, { method: 'POST', body: { scope: r.scope } });
    toast(`Cleared ${cleared.items.toLocaleString()} record${cleared.items === 1 ? '' : 's'} and ${cleared.files.toLocaleString()} file${cleared.files === 1 ? '' : 's'}`);
    await load();
    if (tab === 'storage') { await loadOverview(); render(); }
  } catch (e) {
    toast(e.message);
    $('error').textContent = e.message;
  }
}

async function toggleAi(t) {
  const enabled = !t.ai.enabled;
  act(`/api/admin/tokens/${t.id}/ai`, { enabled },
    enabled ? `AI switched on for ${t.slug}: a ${usd(t.ai.limit_usd)} ${PER[t.ai.period]} cap` : `AI switched off for ${t.slug}: the key is disabled now`);
}

async function toggleLogoIdeas(t) {
  const logo_ideas = !t.ai.logo_ideas;
  act(`/api/admin/tokens/${t.id}/ai`, { logo_ideas }, logo_ideas ? `Logo ideas switched on for ${t.slug}: each idea is paid from their AI cap` : `Logo ideas switched off for ${t.slug}`);
}

async function editAi(t) {
  const a = t.ai;
  const gemini = (a.providers || []).includes('gemini');
  const fields = [{ name: 'limit_usd', label: 'Spending cap (USD)', type: 'number', value: a.limit_usd, min: 0.01, max: 20, step: 0.01, required: true },
    { name: 'period', label: 'Per', options: [['day', 'day'], ['month', 'month'], ['total', 'total (whole token life)']], value: a.period }];
  if (gemini) {
    const names = { gemini: 'Google Gemini', bedrock: 'Amazon Bedrock (Claude)', openrouter: 'OpenRouter' };
    fields.push({ name: 'provider', label: 'AI service', value: a.provider, options: (a.providers || []).map((p) => [p, names[p] || p]) });
  }
  fields.push({ name: 'model', label: 'Model (you can type another)', value: a.model, maxlength: 80, required: true,
    follows: { field: gemini ? 'provider' : null, by: {
      gemini: { value: a.gemini_models[0], suggestions: a.gemini_models },
      bedrock: { value: (a.bedrock_models || [])[0] || '', suggestions: a.bedrock_models || [] },
      openrouter: { value: a.default_model, suggestions: [a.default_model] } } } });
  if (!gemini) delete fields[fields.length - 1].follows;
  const r = await ask({ title: `AI allowance for ${t.slug}`,
    text: gemini
      ? `Used so far: ${usd(a.used_usd)}. ${(a.providers || []).includes('bedrock') ? "Gemini and Bedrock (Amazon, no key to paste: the platform's own AWS access)" : 'Gemini'}: the platform counts the cost of every answer itself (an answer already under way can overshoot the cap by one answer). OpenRouter enforces its own cap. Compare the quality of two services by switching here and asking the same questions. Changing the service gives the user a new key setup and stops the old one.`
      : `Used so far: ${usd(a.used_usd)}. OpenRouter enforces the cap itself, so it holds even if the user's code misbehaves. Usage is counted a few seconds late.`,
    fields, confirm: 'Save' });
  if (!r) return;
  const body = { limit_usd: Number(r.limit_usd), period: r.period, model: r.model.trim() };
  if (gemini) body.provider = r.provider;
  act(`/api/admin/tokens/${t.id}/ai`, body, 'AI allowance saved');
}

async function toggleBackend(t) {
  const enabled = !t.backend.enabled;
  act(`/api/admin/tokens/${t.id}/backend`, { enabled }, enabled ? `Backend turned on for ${t.slug}` : `Backend turned off for ${t.slug}: it stops answering requests`);
}

async function toggleJobs(t) {
  const jobs_enabled = !t.backend.jobs.enabled;
  act(`/api/admin/tokens/${t.id}/backend`, { jobs_enabled }, jobs_enabled ? `Background jobs turned on for ${t.slug}: they start working after the user publishes the backend` : `Background jobs turned off for ${t.slug}`);
}

async function editJobs(t) {
  const j = t.backend.jobs;
  const r = await ask({ title: `Background jobs for ${t.slug}`, text: `Used today: ${j.used_today}. Each job runs the user's own code, so the limits are what keep the cost small: a 5-minute job costs a fraction of a cent.`,
    fields: [{ name: 'jobs_per_day', label: 'Jobs a day', type: 'number', value: j.per_day, min: 0, max: j.max.per_day, required: true },
      { name: 'jobs_concurrent', label: 'At the same time', type: 'number', value: j.concurrent, min: 1, max: j.max.concurrent, required: true },
      { name: 'jobs_minutes', label: `Minutes per job (up to ${j.max.minutes})`, type: 'number', value: j.minutes, min: 1, max: j.max.minutes, required: true }], confirm: 'Save' });
  if (r) act(`/api/admin/tokens/${t.id}/backend`, { jobs_per_day: Number(r.jobs_per_day), jobs_concurrent: Number(r.jobs_concurrent), jobs_minutes: Number(r.jobs_minutes) }, 'Job limits saved');
}

async function editRuns(t) {
  const u = t.backend.usage || { limit: 5000, period: 'month', used: 0 };
  const r = await ask({ title: `Run allowance for ${t.slug}`, text: `Used so far: ${u.used.toLocaleString()}. A “run” is one call to the user's function.`,
    fields: [{ name: 'runs_limit', label: 'Runs allowed', type: 'number', value: u.limit, min: 0, max: 1000000, required: true },
      { name: 'runs_period', label: 'Per', options: [['day', 'day'], ['month', 'month'], ['total', 'total (whole token life)']], value: u.period },
      { name: 'inflight_per_student', label: 'Requests at once (0 = platform default)', type: 'number', value: t.backend.inflight_per_student || 0, min: 0, max: 500, required: true }], confirm: 'Save' });
  if (r) act(`/api/admin/tokens/${t.id}/backend`, { runs_limit: Number(r.runs_limit), runs_period: r.runs_period, inflight_per_student: Number(r.inflight_per_student) }, 'Allowance saved');
}

async function addRuns(t) {
  const limit = (t.backend.usage?.limit ?? 5000) + 1000;
  act(`/api/admin/tokens/${t.id}/backend`, { runs_limit: Math.min(limit, 1000000) }, `Allowance for ${t.slug} is now ${Math.min(limit, 1000000).toLocaleString()}`);
}

async function toggleDomain(t) {
  const enabled = !t.custom_domain.enabled;
  act(`/api/admin/tokens/${t.id}/domain-access`, { enabled }, enabled ? `Custom domain allowed for ${t.slug}` : `Custom domain switched off for ${t.slug}`);
}

async function offline(t) {
  const r = await ask({ title: `Take ${t.slug} offline?`, text: 'The site stops being served now. Files are archived, not deleted, and come back if you extend the token or approve a request.', confirm: 'Take offline', danger: true });
  if (r) act(`/api/admin/tokens/${t.id}/offline`, {}, 'Site taken offline');
}

async function online(t) {
  const r = await ask({ title: `Bring ${t.slug} back online?`, text: 'The archived files are served again now. The token keeps its expiry date; extend it as well if you want more time.', confirm: 'Bring online' });
  if (r) act(`/api/admin/tokens/${t.id}/online`, {}, 'Site is back online');
}

async function revoke(t) {
  const r = await ask({ title: `Revoke ${t.slug}?`, text: 'The user can no longer sign in or deploy. The live site is not changed.', confirm: 'Revoke', danger: true });
  if (r) act(`/api/admin/tokens/${t.id}/revoke`, {}, 'Revoked');
}

async function approve(t, original) {
  const options = [...DURATIONS];
  if (!options.some(([d]) => d === original)) options.unshift([original, `${original} days (original)`]);
  const r = await ask({ title: `Approve ${t.slug}`, text: 'New duration, counted from today.', fields: [{ name: 'days', label: 'New duration', options, value: original }], confirm: 'Approve' });
  if (r) act(`/api/admin/tokens/${t.id}/approve`, { days: Number(r.days) }, 'Approved');
}

async function deny(t) {
  const r = await ask({ title: `Decline for ${t.slug}`, text: 'The project keeps its current end date.', fields: [{ name: 'reason', label: 'Reason (shown to the user, optional)', maxlength: 300 }], confirm: 'Decline', danger: true });
  if (r) act(`/api/admin/tokens/${t.id}/deny`, { reason: r.reason }, 'Request declined');
}

// ---------- a student's request to change one setting (student_limits.py) ----------
function limitRow(w) {
  const r = w.request;
  const change = w.kind === 'switch'
    ? `Switch on (now off)`
    : `${shown({ kind: w.kind, value: w.current, unit: w.unit })} → asked ${shown({ kind: w.kind, value: r.value, unit: w.unit })}`;
  return h('div', { class: 'request' },
    avatar(w),
    h('div', { class: 'student-main' }, h('span', { class: 'title' }, w.student_name || w.slug),
      h('span', { class: 'small muted' }, `${w.slug} · ${w.label} · asked ${date(r.created_at)}`),
      r.note ? h('span', { class: 'quote' }, `“${r.note}”`) : null),
    h('div', { class: 'student-state' }, h('span', { class: 'small' }, change)),
    h('div', { class: 'btns' },
      h('button', { class: 'small primary', onclick: () => approveLimit(w) }, 'Approve…'),
      h('button', { class: 'small danger', onclick: () => denyLimit(w) }, 'Decline')));
}

async function approveLimit(w) {
  const range = (value) => shown({ kind: w.kind, value, unit: w.unit });
  const fields = w.kind === 'switch' ? [] : [{ name: 'value', label: `Value (from ${range(w.minimum)} to ${range(w.maximum)})`, type: 'number',
    min: w.minimum, max: w.maximum, step: w.integer ? '1' : '0.01', value: w.request.value, required: true }];
  const text = w.kind === 'switch' ? `This switches ${w.label} on. It may add cost, so check it first.` : 'The value you confirm is saved the same way as your own button for this setting. It may add cost.';
  const r = await ask({ title: `Approve for ${w.slug}`, text, fields, confirm: 'Approve' });
  if (!r) return;
  const body = w.kind === 'switch' ? {} : { value: Number(r.value) };
  act(`/api/admin/tokens/${w.token_id}/limit-requests/${w.request.id}/approve`, body, 'Request approved');
}

async function denyLimit(w) {
  const r = await ask({ title: `Decline for ${w.slug}`, text: `${w.label}: nothing changes.`, fields: [{ name: 'reason', label: 'Reason (shown to the user, optional)', maxlength: 300 }], confirm: 'Decline', danger: true });
  if (r) act(`/api/admin/tokens/${w.token_id}/limit-requests/${w.request.id}/deny`, { reason: r.reason }, 'Request declined');
}

async function newToken() {
  const options = [...DURATIONS, ['custom', 'Custom…']];
  const r = await ask({ title: 'New project', fields: [
    { name: 'days', label: 'Valid for', options, value: 30 },
    { name: 'student_name', label: 'User name (optional)', maxlength: 60 },
    { name: 'slug', label: 'Site name (optional)', placeholder: 'defaults to the user name', maxlength: 30 },
  ], confirm: 'Create' });
  if (!r) return;
  let days = r.days;
  if (days === 'custom') {
    const c = await ask({ title: 'Custom duration', fields: [{ name: 'days', label: 'Days (1–365)', type: 'number', value: 45, min: 1, max: 365, required: true }], confirm: 'Create' });
    if (!c) return;
    days = c.days;
  }
  try {
    const body = { days: Number(days), student_name: r.student_name, slug: r.slug || undefined };
    const { token, item } = await call('/api/admin/tokens', { method: 'POST', body });
    showCreated(token, item);
    await load();
  } catch (e) {
    $('error').textContent = e.message;
  }
}

/** The address students open, next to this page. */
function studentPortal() {
  return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}app/index.html#/workspace`; // the new portal's workspace
}

/** The text a student needs: the token, where to sign in, the site address and the end date. */
function studentMessage(token, item) {
  return `Your deploy token: ${token}\nSign in at ${studentPortal()}\nYour site will be ${item.url}\nValid until ${date(item.expires_at)}.`;
}

function showCreated(token, item) {
  const message = studentMessage(token, item);
  $('created').classList.remove('hidden');
  $('created').replaceChildren(
    h('h2', {}, `Token for ${item.student_name || item.slug}`),
    h('p', { class: 'notice warn', style: 'margin-top:0' }, 'You can show this token again later from the project’s card (Show or Copy).'),
    h('div', { class: 'secret' }, token),
    h('div', { style: 'display:flex;gap:8px;margin-top:12px;flex-wrap:wrap' },
      h('button', { class: 'primary small', onclick: () => copyText(token) }, 'Copy token'),
      h('button', { class: 'small', onclick: () => copyText(message) }, 'Copy message for the user'),
      h('button', { class: 'small', onclick: () => $('created').classList.add('hidden') }, 'Done')));
  $('created').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  const form = new FormData(e.target);
  try {
    const { session: s } = await api('/api/teacher/login', { method: 'POST', body: { username: form.get('username'), password: form.get('password') } });
    session('teacher', s);
    e.target.reset();
    show(true);
    applyRole();
    load().then(() => { if (EMBED) openEmbedded(); });
  } catch (err) {
    $('login-error').textContent = err.message;
  }
});
$('logout').onclick = () => { session('teacher', null); tokens = requests = limitRequests = resourceRequests = []; extrasData = null; overview = null; feedbackData = null; library = null; peopleBy = {}; libraryBooks = {}; traceList = null; traceOpen = null; closeDrawer(); $('created').classList.add('hidden'); show(false); };
$('refresh').onclick = load;
$('new-token').onclick = newToken;
if ($('teacher-feedback')) $('teacher-feedback').replaceChildren(feedbackButton({
  page: 'teacher',
  project: () => tokens.find((t) => t.id === openId)?.slug || '', // the project whose panel is open, if any
  onInbox: () => $('tab-feedback').click(),
}));
$('search').addEventListener('input', (e) => { query = e.target.value; render(); });
$('filter').replaceChildren(...FILTERS.map(([v, l]) => h('option', { value: v }, l)));
$('sort').replaceChildren(...SORTS.map(([v, l]) => h('option', { value: v }, l)));
$('filter').addEventListener('change', (e) => { filterBy = e.target.value; render(); });
$('sort').addEventListener('change', (e) => { sortBy = e.target.value; render(); });
$('tab-inbox').onclick = () => { tab = 'inbox'; render(); };
$('tab-students').onclick = () => { tab = 'students'; render(); };
$('tab-requests').onclick = () => { tab = 'requests'; render(); };
$('tab-feedback').onclick = async () => { tab = 'feedback'; render(); await loadFeedback(); render(); };
$('tab-usage').onclick = () => { tab = 'usage'; render(); };
$('tab-version').onclick = () => { tab = 'version'; render(); loadUpdates(); };
$('tab-exports').onclick = async () => { tab = 'exports'; render(); await exportsTab.load(); };
$('tab-leads').onclick = async () => { tab = 'leads'; render(); await leadsTab.load(); };
$('tab-storage').onclick = async () => { tab = 'storage'; render(); await loadOverview(); render(); };
$('tab-library').onclick = async () => { tab = 'library'; render(); await loadLibrary(); render(); };
$('tab-traces').onclick = async () => { tab = 'traces'; render(); await loadTraces(); render(); };
$('tab-projects').onclick = async () => { tab = 'projects'; render(); await loadProjects(); render(); };
$('tab-google').onclick = async () => { tab = 'google'; render(); await googleTab.load(); render(); };
$('tab-worker').onclick = async () => { tab = 'worker'; render(); await loadWorker(); render(); };
$('tab-admins').onclick = async () => { tab = 'admins'; render(); await adminsTab.load(); };

/** Admins (docs/ADMINS.md): the owner sees the Admins tab when admins are switched on; an admin does not see the owner-only tabs. */
async function applyRole() {
  const me = await adminsTab.whoAmI();
  $('tab-admins').classList.toggle('hidden', !(me.enabled && me.role === 'owner'));
  for (const name of OWNER_ONLY_TABS) $(`tab-${name}`).classList.toggle('hidden', me.role === 'admin');
  if (me.role === 'admin' && OWNER_ONLY_TABS.includes(tab)) { tab = 'inbox'; render(); }
}

/** The sign-in page's Sign in with Google (admins): shown only when the server says admins can sign in. */
async function staffGoogle() {
  try {
    const config = await api('/api/teacher/google/config');
    if (!config.enabled) return;
    $('staff-google').classList.remove('hidden');
    $('staff-google-button').onclick = () => startGoogle(config, 'admin').catch(() => { $('staff-google-error').textContent = 'Could not start the sign-in. Try again.'; });
  } catch {
    // the button is a convenience: the password login is always there
  }
}

setInterval(() => { if (session('teacher') && !document.hidden && !document.querySelector('dialog[open]:not(.drawer)')) load(); }, 60000);
startEmbed(EMBED);
/** Open the screen the portal asked for: a tab (?embed=library) or one project's panel (?embed=drawer&id=...). */
async function openEmbedded() {
  if (EMBED.what === 'drawer') {
    if (tokens.some((t) => t.id === EMBED.id)) { openId = EMBED.id; fillDrawer(); loadPeople(EMBED.id); drawer.show(); }
    else $('error').textContent = 'That project is not on the list.';
  } else $(`tab-${EMBED.what}`)?.click();
}
if (session('teacher')) { show(true); applyRole(); load().then(() => { if (EMBED) openEmbedded(); }); } else if (EMBED) { show(false); embedSignedOut(); } else { show(false); staffGoogle(); }
