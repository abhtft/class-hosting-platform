// Attention manager (creative freedom plan, item 1): at most one floating thing at a time in the order messages > update bar > lead card >
// install offer; the install offer never on a first visit, after a second visit or a marked moment; "Not now" kept for 30 days; the app's own
// buttons (<InstallOffer>, <InquiryCta>, data-class-install) keep the floating ones away; older install and update bars still wait their turn;
// and install.js and app-update.js work with the manager and without it. Runs the real files in a small fake browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const platform = join(repo, 'starter', 'template', 'frontend', 'src', 'platform');
const pub = join(repo, 'starter', 'template', 'frontend', 'public');
const say = (m) => console.log(`  ok  ${m}`);
const DAY = 86_400_000;

// The manager is TypeScript with types only (no enums, no namespaces), so Node 22 runs it with its type stripping.
const { createAttention, installAttention, PRIORITY, NOT_NOW_DAYS } = await import(pathToFileURL(join(platform, 'attention.ts')).href);

// ---------- a tiny browser
class FakeEvent { constructor(type) { this.type = type; } }
function storage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
}
function element(tag, doc) {
  const el = {
    tag, doc, children: [], attrs: {}, listeners: {}, style: {}, parent: null, className: '', id: '', type: '', hidden: false, text: '',
    set textContent(v) { this.text = v; }, get textContent() { return this.text; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    hasAttribute(k) { return k in this.attrs; }, removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { c.parent = this; this.children.push(c); doc.changed(); return c; },
    remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; doc.changed(); } },
    addEventListener(e, f) { (this.listeners[e] ||= []).push(f); },
    click() { for (const f of this.listeners.click || []) f({ preventDefault() {} }); },
    get isConnected() { let n = this; while (n.parent) n = n.parent; return n === doc.body || n === doc.head; },
  };
  return el;
}
function browser({ local = {}, session = {}, ios = false, now = 1_000_000_000_000 } = {}) {
  const listeners = {};
  const observers = [];
  const doc = {
    readyState: 'loading',
    changed() { for (const o of observers) o(); },
    createElement: (tag) => element(tag, doc),
    getElementById: (id) => all().find((n) => n.id === id) || null,
    querySelector: (q) => (q === '[data-class-install]' ? all().find((n) => n.hasAttribute('data-class-install')) || null : null),
    querySelectorAll: (q) => {
      const [, cls, id] = q.match(/^(?:\.([\w-]+)|#([\w-]+))/) || [];
      const notAttr = (q.match(/:not\(\[([\w-]+)\]\)/) || [])[1];
      return all().filter((n) => (cls ? n.className.split(' ').includes(cls) : n.id === id) && !(notAttr && n.hasAttribute(notAttr)));
    },
    addEventListener() {},
  };
  doc.body = element('body', doc);
  doc.head = element('head', doc);
  const all = () => { const out = []; const walk = (n) => { for (const c of n.children) { out.push(c); walk(c); } }; walk(doc.body); return out; };
  const win = {
    document: doc,
    localStorage: storage(local),
    sessionStorage: storage(session),
    navigator: { userAgent: ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' : 'Mozilla/5.0 (Linux; Android 15)', standalone: false },
    matchMedia: () => ({ matches: false }),
    Date: { now: () => win.clock },
    clock: now,
    Event: FakeEvent,
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { observers.push(this.fn); } },
    addEventListener: (e, f) => { (listeners[e] ||= []).push(f); },
    removeEventListener: (e, f) => { listeners[e] = (listeners[e] || []).filter((x) => x !== f); },
    dispatchEvent: (event) => { for (const f of listeners[event.type] || []) f(event); return true; },
    fire: (type, event = new FakeEvent(type)) => win.dispatchEvent(event),
    load() { doc.readyState = 'complete'; win.fire('load'); },
    all,
  };
  win.window = win;
  return win;
}
const runScript = (file, win) => vm.runInNewContext(readFileSync(join(pub, file), 'utf8'), { window: win, document: win.document, navigator: win.navigator, fetch: win.fetch, Event: FakeEvent, Promise, Date: win.Date });

// ---------- the order, one at a time
const shown = new Set();
const thing = (name) => ({ show: () => shown.add(name), hide: () => shown.delete(name) });
let win = browser({ local: { 'class-attention': JSON.stringify({ visits: 5 }) } });
let a = createAttention(win);
assert.deepEqual(PRIORITY, { toast: 40, update: 30, lead: 20, install: 10 });
a.request('install', thing('install'));
assert.deepEqual([...shown], ['install']);
a.request('lead', thing('lead'));
assert.deepEqual([...shown], ['lead'], 'the lead card comes before the install offer');
a.request('update', thing('update'));
assert.deepEqual([...shown], ['update'], 'the update bar comes before both');
a.request('toast', thing('toast'));
assert.deepEqual([...shown], ['toast'], 'a message comes before everything');
a.release('toast');
assert.deepEqual([...shown], ['update'], 'after the message the update bar comes back');
a.release('update');
a.release('lead');
assert.deepEqual([...shown], ['install'], 'and the install offer last');
assert.equal(a.holder(), 'install');
a.request('install', thing('install'));
assert.deepEqual([...shown], ['install'], 'asking again keeps it on screen');
say('one floating thing at a time: messages, then the update bar, then the lead card, then the install offer');

// ---------- the install offer: not on a first visit; second visit or a marked moment; Not now for 30 days
shown.clear();
win = browser();
a = createAttention(win);
assert.equal(a.visits(), 1, 'this tab session is the first visit');
a.request('install', thing('install'));
assert.equal(shown.size, 0, 'never on a first visit');
a.markEngaged();
assert.deepEqual([...shown], ['install'], 'a moment the app marked lets it come');
const saved = JSON.parse(win.localStorage.data['class-attention']);
assert.equal(saved.engaged, true);
a.notNow('install');
assert.equal(shown.size, 0);
assert.equal(a.snoozed('install'), true);
assert.equal(NOT_NOW_DAYS, 30);
const later = JSON.parse(win.localStorage.data['class-attention']).notNow.install;
assert.equal(later, win.clock + 30 * DAY, '"Not now" is kept for 30 days');
a.request('install', thing('install'));
assert.equal(shown.size, 0, 'it does not come back the same day');

// the next tab session on the same device: second visit, still snoozed until the 30 days pass
const local = { ...win.localStorage.data };
win = browser({ local, now: later - DAY });
a = createAttention(win);
assert.equal(a.visits(), 2);
a.request('install', thing('install'));
assert.equal(shown.size, 0, 'still within the 30 days');
win = browser({ local: win.localStorage.data, now: later + 1 });
a = createAttention(win);
a.request('install', thing('install'));
assert.deepEqual([...shown], ['install'], 'after 30 days, on a later visit, it comes again');

// the same tab session does not count as a new visit
shown.clear();
win = browser({ session: { 'class-attention-visit': '1' } });
a = createAttention(win);
assert.equal(a.visits(), 0);
win = browser({ local: { 'class-attention': JSON.stringify({ visits: 1 }) } });
a = createAttention(win);
assert.equal(a.visits(), 2, 'a second tab session is the second visit');
a.request('install', thing('install'));
assert.deepEqual([...shown], ['install'], 'shown from the second visit on');
say('the install offer: never on a first visit, from the second visit or a marked moment, "Not now" kept 30 days on the device');

// ---------- the app's own buttons keep the floating ones away
a.setInline('install', true);
assert.equal(shown.size, 0, '<InstallOffer> on the page: no floating install button');
a.setInline('install', false);
assert.deepEqual([...shown], ['install']);
const own = win.document.createElement('button');
own.setAttribute('data-class-install', '');
win.document.body.appendChild(own);
a.release('install');
a.request('install', thing('install'));
assert.equal(shown.size, 0, 'an install button of the app\'s own (data-class-install): the floating one stays away');
assert.equal(a.inline('inquiry'), false);
a.setInline('inquiry', true);
assert.equal(a.inline('inquiry'), true, 'the lead card can see that the app placed <InquiryCta>');
say('<InstallOffer>, <InquiryCta> and an own install button are seen, and the floating install button stays away');

// ---------- storage switched off: nothing breaks
shown.clear();
win = browser();
Object.defineProperty(win, 'localStorage', { get() { throw new Error('denied'); } });
Object.defineProperty(win, 'sessionStorage', { get() { throw new Error('denied'); } });
a = createAttention(win);
a.request('lead', thing('lead'));
a.request('install', thing('install'));
assert.deepEqual([...shown], ['lead'], 'storage off: still one at a time, and no install offer without a counted visit');
a.notNow('lead');
assert.equal(shown.size, 0);
say('with storage switched off nothing breaks');

// ---------- install.js with the manager: waits for load, first visit hides it, second visit shows it, Not now
function withManager(opts) {
  const w = browser(opts);
  runScript('install.js', w); // runs before the app's own code, as in index.html
  const m = installAttention(w); // AppShell
  return { w, m };
}
let { w, m } = withManager({});
let bar = w.all().find((n) => n.className === 'install-bar');
assert.ok(bar && bar.hidden, 'the bar starts hidden');
assert.equal(bar.getAttribute('aria-label'), null, 'no aria-label that says something else than the button');
const go = bar.children.find((n) => n.className === 'install-go');
assert.equal(go.text, 'Install app');
assert.equal(w.classInstall.state(), 'none');
let prompted = 0;
const promptEvent = (outcome) => Object.assign(new FakeEvent('beforeinstallprompt'), { preventDefault() {}, prompt() { prompted += 1; }, userChoice: Promise.resolve({ outcome }) });
w.fire('beforeinstallprompt', promptEvent('accepted'));
assert.equal(w.classInstall.state(), 'prompt');
assert.ok(bar.hidden, 'not before the page has loaded');
w.load();
assert.ok(bar.hidden, 'first visit: the manager keeps it back');
assert.equal(m.holder(), null);

({ w, m } = withManager({ local: { 'class-attention': JSON.stringify({ visits: 3 }) } }));
bar = w.all().find((n) => n.className === 'install-bar');
w.fire('beforeinstallprompt', promptEvent('accepted'));
w.load();
assert.equal(bar.hidden, false, 'a returning visitor sees it');
assert.equal(m.holder(), 'install');
let changes = 0;
w.addEventListener('class-install-change', () => { changes += 1; });
await w.classInstall.install();
assert.equal(prompted, 1, '<InstallOffer> installs through the same browser prompt');
assert.equal(w.classInstall.state(), 'installed');
assert.ok(bar.hidden && m.holder() === null && changes === 1, 'installed: the bar goes and tells the page');

({ w, m } = withManager({ local: { 'class-attention': JSON.stringify({ visits: 3 }) } }));
bar = w.all().find((n) => n.className === 'install-bar');
w.fire('beforeinstallprompt', promptEvent('dismissed'));
w.load();
bar.children.find((n) => n.className === 'install-later').click();
assert.ok(bar.hidden && m.snoozed('install'), '"Not now" on the bar keeps it away for 30 days');
say('install.js with the manager: waits for the page, not on a first visit, installs from the bar or <InstallOffer>, and "Not now" sticks');

// iPhone: Add to Home Screen opens the steps; the button says it is expanded
({ w, m } = withManager({ ios: true, local: { 'class-attention': JSON.stringify({ visits: 3 }) } }));
bar = w.all().find((n) => n.className === 'install-bar');
w.load();
assert.equal(w.classInstall.state(), 'ios');
const add = bar.children.find((n) => n.className === 'install-go');
assert.equal(add.text, 'Add to Home Screen');
assert.equal(bar.hidden, false);
add.click();
assert.equal(add.getAttribute('aria-expanded'), 'true');
assert.ok(bar.children.some((n) => n.className === 'install-panel' && !n.hidden), 'the three steps open');
say('install.js on iPhone: Add to Home Screen opens the steps');

// without the manager (an app not built on AppShell): today's behaviour
w = browser();
runScript('install.js', w);
bar = w.all().find((n) => n.className === 'install-bar');
w.fire('beforeinstallprompt', promptEvent('accepted'));
w.load();
assert.equal(bar.hidden, false, 'no manager: shown as soon as the browser offers it');
bar.children.find((n) => n.className === 'install-later').click();
assert.ok(bar.hidden, '"Not now" still hides it for this page');
say('install.js without the manager behaves as before');

// ---------- app-update.js with the manager: the bar waits behind a message, the blocking screen never waits
w = browser({ local: { 'class-attention': JSON.stringify({ visits: 3 }) } });
m = installAttention(w);
m.request('toast', { show() {}, hide() {} });
w.fetch = async () => ({ ok: true, json: async () => ({ version: 'B', minVersion: '' }) });
w.document.querySelector = (q) => (q.includes('app-version') ? { getAttribute: () => 'A' } : null);
runScript('app-update.js', w);
await new Promise((r) => setTimeout(r, 5));
let update = w.document.getElementById('app-update-bar');
assert.ok(update && update.getAttribute('data-attention') === 'update');
assert.equal(update.style.display, 'none', 'waits while a message shows');
m.release('toast');
assert.equal(update.style.display, 'flex', 'then it shows');
assert.ok(!/#2563eb/.test(readFileSync(join(pub, 'app-update.js'), 'utf8')) && !/#2563eb/.test(readFileSync(join(pub, 'install.js'), 'utf8')), 'no fixed blue: the app\'s accent or grey');
w = browser();
m = installAttention(w);
m.request('toast', { show() {}, hide() {} });
w.fetch = async () => ({ ok: true, json: async () => ({ version: 'C', minVersion: 'C' }) });
w.document.querySelector = (q) => (q.includes('app-version') ? { getAttribute: () => 'A' } : null);
runScript('app-update.js', w);
await new Promise((r) => setTimeout(r, 5));
update = w.document.getElementById('app-update-bar');
assert.equal(update.getAttribute('role'), 'alertdialog');
assert.notEqual(update.style.display, 'none', 'the blocking "This app was updated" screen never waits');
say('app-update.js with the manager: the bar waits its turn, the blocking screen never does, colours follow the theme');

// ---------- older copies (no data-attention): still one at a time
w = browser({ local: { 'class-attention': JSON.stringify({ visits: 3 }) } });
const oldBar = w.document.createElement('div');
oldBar.className = 'install-bar';
w.document.body.appendChild(oldBar); // an old install.js ran before the app
m = installAttention(w);
assert.equal(oldBar.hasAttribute('data-attention-wait'), false, 'alone, the old install bar may show');
const oldUpdate = w.document.createElement('div');
oldUpdate.id = 'app-update-bar';
oldUpdate.setAttribute('role', 'status');
w.document.body.appendChild(oldUpdate);
assert.equal(oldBar.hasAttribute('data-attention-wait'), true, 'an old update bar comes first: the old install bar waits');
assert.equal(m.holder(), 'update');
oldUpdate.remove();
assert.equal(oldBar.hasAttribute('data-attention-wait'), false, 'and comes back when the update bar goes');
w = browser({ local: { 'class-attention': JSON.stringify({ visits: 3 }) } });
m = installAttention(w);
m.request('update', { show() {}, hide() {} });
const lateBar = w.document.createElement('div');
lateBar.className = 'install-bar';
w.document.body.appendChild(lateBar);
assert.equal(lateBar.hasAttribute('data-attention-wait'), true, 'an old install bar that comes while the update bar shows waits too');
w = browser();
const firstVisitBar = w.document.createElement('div');
firstVisitBar.className = 'install-bar';
w.document.body.appendChild(firstVisitBar);
installAttention(w);
assert.equal(firstVisitBar.hasAttribute('data-attention-wait'), true, 'an old install bar also waits on a first visit');
const css = readFileSync(join(platform, 'platform.css'), 'utf8');
assert.ok(css.includes('[data-attention-wait] { display: none !important; }'), 'the platform CSS hides what waits');
say('older install and update bars (no data-attention) are recognised and wait their turn too');

// ---------- the shell loads it, the components are exported, toasts go through it, reduced motion respected
const shell = readFileSync(join(platform, 'AppShell.tsx'), 'utf8');
assert.ok(shell.includes("import './attention'"), 'AppShell loads the manager');
const index = readFileSync(join(platform, 'index.ts'), 'utf8');
assert.ok(index.includes("export { InstallOffer, InquiryCta } from './offers'"));
const ui = readFileSync(join(platform, 'ui.tsx'), 'utf8');
assert.ok(ui.includes("manager.request('toast'") && ui.includes("manager.release('toast')"), 'messages go through the manager');
const offers = readFileSync(join(platform, 'offers.tsx'), 'utf8');
for (const needle of ["setInline('install', true)", "setInline('inquiry', true)", 'markEngaged()', "notNow('install')", 'classLead?.open', "fallbackTo = '/contact'"]) assert.ok(offers.includes(needle), `offers.tsx has ${needle}`);
assert.ok(readFileSync(join(pub, 'install.js'), 'utf8').includes('prefers-reduced-motion:no-preference'), 'the install bar only slides in when motion is welcome');
say('AppShell loads it, <InstallOffer> and <InquiryCta> are exported, messages go through it, reduced motion is respected');

// ---------- the platform's lead card hands over to the manager (lambda/lead_widget.js)
const leadScript = readFileSync(join(repo, 'lambda', 'lead_widget.js'), 'utf8');
assert.ok(!/#1d4ed8|#2563eb/i.test(leadScript), 'no fixed blue in the lead card: the app\'s accent, grey without one');
assert.ok(leadScript.includes("var(--ui-accent,#4b5563)"), 'the lead card reads the app\'s accent with a grey fallback');
async function leadPage({ manager = true, local = { 'class-attention': JSON.stringify({ visits: 3 }) }, cfg = {}, win = null } = {}) {
  const w = win || browser({ local });
  const doc = w.document;
  doc.currentScript = { getAttribute: () => 'asha', src: 'https://leads.example.com/v1/lead.js' };
  doc.referrer = '';
  doc.documentElement = { lang: 'en' };
  const realCreate = doc.createElement;
  doc.createElementNS = (ns, tag) => realCreate(tag); // the chat symbol on the pill
  doc.createElement = (tag) => {
    const n = realCreate(tag);
    n.attachShadow = () => n; // the shadow root: the same fake element
    n.querySelector = () => ({ focus() { n.focused = true; } });
    n.replaceChildren = (...kids) => { n.children = []; kids.forEach((k) => n.appendChild(k)); };
    return n;
  };
  w.location = { search: '', pathname: '/', host: 'asha.example.com' };
  w.fetch = async () => ({ ok: true, json: async () => ({ enabled: true, trigger: 'button', delay: 20, interests: ['Maths'], heading: 'Ask us', intro: 'We reply soon', adult: 'I am 18+', consent: 'Sent to the teacher.', ...cfg }) });
  const m = manager ? installAttention(w) : null;
  vm.runInNewContext(leadScript, { window: w, document: doc, location: w.location, localStorage: w.localStorage, sessionStorage: w.sessionStorage, navigator: w.navigator, fetch: w.fetch, URLSearchParams, URL, Event: FakeEvent, setTimeout, Date, Object, Array, Math, JSON, String });
  await new Promise((r) => setTimeout(r, 5));
  const host = w.all().find((n) => n.getAttribute('data-class-platform') === 'leads');
  const pill = host.children.find((n) => n.getAttribute('class') === 'pill');
  const card = () => host.children.find((n) => n.getAttribute('class') === 'card');
  return { w, m, host, pill, card };
}
let lead = await leadPage();
assert.equal(lead.m.holder(), 'lead', 'the pill asks the manager for its turn');
assert.equal(lead.pill.style.display, '', 'and shows');
lead.m.request('update', { show() {}, hide() {} });
assert.equal(lead.pill.style.display, 'none', 'the update bar comes first: the pill waits');
lead.m.release('update');
assert.equal(lead.pill.style.display, '');
assert.equal(typeof lead.w.classLead.open, 'function', 'the app\'s <InquiryCta> can open the card');
lead.m.setInline('inquiry', true);
assert.equal(lead.pill.style.display, 'none', 'the app shows its own <InquiryCta>: no floating pill');
assert.equal(lead.m.holder(), null, 'and the pill gives up its turn');
lead.m.request('toast', { show() {}, hide() {} });
lead.w.classLead.open({ interest: 'Maths' });
const opened = lead.card();
assert.ok(opened, '<InquiryCta> opens the card');
assert.notEqual(opened.style.display, 'none', 'a card the visitor asked for comes before a message');
assert.equal(lead.m.holder(), 'lead');
assert.ok(opened.focused, 'the first field gets the focus once the card shows');
opened.listeners.keydown[0]({ key: 'Escape' });
assert.equal(lead.card(), undefined, 'Escape closes it');
assert.equal(lead.pill.style.display, 'none', 'and with <InquiryCta> still on the page the pill stays away');
lead.m.setInline('inquiry', false);
lead.m.release('toast');
assert.equal(lead.pill.style.display, '', 'without <InquiryCta> the pill comes back');

lead = await leadPage({ manager: false });
assert.equal(lead.pill.style.display, '', 'no manager (a site without AppShell): the floating pill as before');
lead.pill.click();
assert.ok(lead.card() && lead.card().style.display !== 'none', 'and the pill opens the card');
assert.equal(lead.pill.style.display, 'none');

// An older install.js (kit before the manager) draws its Install bar in the same corner: the pill and the card sit above it.
{
  const w = browser({ local: {} });
  const bar = { hidden: false, offsetHeight: 44 };
  const realQuery = w.document.querySelector;
  w.document.querySelector = (sel) => (sel === '.install-bar' ? bar : realQuery ? realQuery.call(w.document, sel) : null);
  const page = await leadPage({ manager: false, win: w });
  assert.equal(page.pill.style.bottom, '68px', 'the pill sits above an older Install bar (44 px + 24)');
  page.pill.click();
  assert.equal(page.card().style.bottom, '68px', 'and so does the card');
  bar.hidden = true;
  page.card().listeners.keydown[0]({ key: 'Escape' });
  assert.equal(page.pill.style.bottom, '16px', 'the bar gone: back to the corner');
}
say('the lead card hands over to the manager: waits its turn, no pill beside <InquiryCta>, opens from the app\'s button, works as before without it, theme colours');

console.log('attention manager: all checks passed');
