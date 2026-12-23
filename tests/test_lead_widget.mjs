// Lead card script (lambda/lead_widget.js; docs/LEADS.md) in a small fake browser: where the floating Enquire pill sits (the teacher's side and
// lift), the page's own data-class-enquire buttons opening the same card (filled in), the pill stepping aside for them or for the button-off meta,
// and today's default unchanged. The card always posts to the same /v1/lead with the same checks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const code = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'lambda', 'lead_widget.js'), 'utf8');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

const focused = []; // every element the script put the keyboard in

class Node {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.style = {}; this._text = ''; this.parent = null; this.value = ''; this.checked = false; this.disabled = false; this.offsetHeight = 0; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  replaceChildren(...kids) { this.children = []; kids.forEach((k) => this.appendChild(k)); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  attachShadow() { return this; }
  focus() { focused.push(this); }
  closest(sel) { const attr = sel.match(/^\[([\w-]+)\]$/)[1]; let n = this; while (n) { if (n.hasAttribute && n.hasAttribute(attr)) return n; n = n.parent; } return null; }
  querySelector(sel) { return this.all().find((n) => n !== this && sel === 'input[name=name]' && n.tagName === 'INPUT' && n.attrs.name === 'name') || null; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  find(fn) { return this.all().find(fn); }
}

function browser({ config = {}, meta = null, own = [] } = {}) {
  const body = new Node('body');
  own.forEach((n) => body.appendChild(n));
  const posts = [];
  const local = {}, session = {};
  const docListeners = {};
  const timers = [];
  const script = new Node('script');
  script.src = 'https://leads.example/v1/lead.js';
  script.setAttribute('data-site', 'yatra');
  const document = {
    body, currentScript: script, referrer: '', documentElement: { lang: 'en', scrollHeight: 0 },
    createElement: (tag) => new Node(tag), createElementNS: (ns, tag) => new Node(tag),
    querySelector: (sel) => {
      if (sel.startsWith('meta[name="lead-widget"]')) return meta;
      if (sel === '[data-class-enquire]') return body.all().find((n) => n.hasAttribute('data-class-enquire')) || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
  };
  const fetch = async (url, options = {}) => {
    if (url.includes('/v1/config')) return { ok: true, json: async () => ({ enabled: true, heading: 'Plan your trip', intro: 'We reply soon.', interests: ['Spiti trip'], trigger: 'button', delay: 20, consent: 'By sending...', adult: 'I am 18 or older...', marketing: '', privacy_url: '', version: 'abc123abc123', ...config }) };
    posts.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const winListeners = {};
  const window = { addEventListener: (t, fn) => { (winListeners[t] ||= []).push(fn); }, dispatchEvent: () => true, crypto: { getRandomValues: (a) => a }, matchMedia: () => ({ matches: false }) };
  const store = (s) => ({ getItem: (k) => s[k] ?? null, setItem: (k, v) => { s[k] = String(v); } });
  const context = vm.createContext({ window, document, fetch, location: { search: '', host: 'yatra.example', pathname: '/' }, localStorage: store(local), sessionStorage: store(session),
    URLSearchParams, URL, Date, JSON, Object, Array, String, Math, Uint8Array, Event: class { constructor(t) { this.type = t; } }, encodeURIComponent, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
  vm.runInContext(code, context);
  const click = (target, extra = {}) => {
    let prevented = false;
    const e = { target, button: 0, defaultPrevented: false, preventDefault() { prevented = true; }, ...extra };
    (docListeners.click || []).forEach((fn) => fn(e));
    return prevented;
  };
  return { body, posts, window, document, click, timers, local };
}

const pillOf = (b) => b.body.find((n) => n.attrs.class === 'pill');
const cardOf = (b) => b.body.find((n) => n.attrs.class === 'card');
const say = (m) => console.log(`  ok  ${m}`);

// ---- today's default: bottom right, 16 px, shown ----
{
  const b = browser({ config: {} });
  await settle();
  const pill = pillOf(b);
  assert.equal(pill.style.right, '16px');
  assert.equal(pill.style.bottom, '16px');
  assert.equal(pill.style.display, '', 'the pill shows as before when nothing is set');
  say('an older config (no button, no lift) keeps the pill at the bottom right, as before');
}

// ---- a symbol, with its name ----
{
  const b = browser();
  await settle();
  const pill = pillOf(b);
  assert.equal(pill.attrs['aria-label'], 'Enquire');
  assert.ok(pill.find((n) => n.tagName === 'SVG'), 'the button is drawn as a symbol');
  assert.equal(pill.textContent, 'Enquire', 'the word is there for hover, focus and the first view');
  assert.ok('data-intro' in pill.attrs, 'a first-time visitor sees the word');
  b.timers.find((t) => t.ms === 6000).fn();
  assert.ok(!('data-intro' in pill.attrs), 'and it folds away after a few seconds');
  assert.ok(b.local.cpl_intro, 'the word is shown once, not on every page');
  say('the Enquire button is a chat symbol; the word shows on the first view only (CSS shows it on hover and focus)');
}

// ---- the teacher's side and lift ----
{
  const b = browser({ config: { button: 'left', lift: 80 } });
  await settle();
  const pill = pillOf(b);
  assert.equal(pill.style.left, '16px');
  assert.equal(pill.style.right, 'auto');
  assert.equal(pill.style.bottom, '96px', '16 px plus the lift');
  pill.listeners.click[0]();
  const card = cardOf(b);
  assert.ok(card, 'the pill opens the card');
  assert.equal(card.style.left, '16px');
  assert.equal(card.style.bottom, '96px', 'the card opens on the same side, above the site\'s bars');
  const huge = browser({ config: { lift: 5000 } });
  await settle();
  assert.equal(pillOf(huge).style.bottom, '216px', 'a lift is never more than 200 px');
  say('the teacher chooses the side and how far the pill and card are raised');
}

// ---- button: off ----
{
  const b = browser({ config: { button: 'off' } });
  await settle();
  assert.equal(pillOf(b).style.display, 'none');
  say('button off: no floating pill');
}

// ---- the page's own button ----
{
  const own = new Node('a');
  own.setAttribute('href', 'contact.html');
  own.setAttribute('data-class-enquire', 'Spiti trip');
  const inner = new Node('span');
  own.appendChild(inner);
  const b = browser({ own: [own] });
  await settle();
  assert.equal(pillOf(b).style.display, 'none', 'the pill steps aside for the page\'s own button');
  const prevented = b.click(inner);
  assert.equal(prevented, true, 'the link does not navigate while the card is on');
  const card = cardOf(b);
  assert.ok(card, 'a tap on the page\'s button opens the same card');
  const interest = card.find((n) => n.attrs.name === 'interest');
  assert.equal(interest.value, 'Spiti trip', 'a value that is one of the choices fills "interested in"');
  say('any data-class-enquire element opens the same card, filled in, and the pill steps aside');

  const other = new Node('button');
  other.setAttribute('data-class-enquire', 'Manali Snow Escape');
  const b2 = browser({ own: [other] });
  await settle();
  b2.click(other);
  const note = cardOf(b2).find((n) => n.attrs.name === 'note');
  assert.equal(note.value, 'Manali Snow Escape', 'another value goes in the message');
  assert.equal(b2.click(other, { ctrlKey: true }), false, 'a ctrl-click is left to the browser');

  const card2 = cardOf(b2);
  const set = (name, v) => { card2.find((n) => n.attrs.name === name).value = v; };
  set('name', 'Riya'); set('phone', '9876543210');
  card2.find((n) => n.attrs.id === 'cpl-adult').checked = true;
  card2.find((n) => n.attrs.name === 'interest').value = 'Spiti trip';
  card2.listeners.submit[0]({ preventDefault() {} });
  await settle();
  assert.equal(b2.posts.length, 1);
  assert.equal(b2.posts[0].url, 'https://leads.example/v1/lead', 'the same enquiry backend');
  assert.equal(b2.posts[0].body.note, 'Manali Snow Escape');
  assert.equal(b2.posts[0].body.version, 'abc123abc123', 'the notice version is sent as before');
  say('a card opened from the page\'s button sends to the same /v1/lead with the notice version');
}

// ---- the button-off meta ----
{
  const meta = new Node('meta');
  const b = browser({ meta });
  await settle();
  assert.equal(pillOf(b).style.display, 'none');
  say('<meta name="lead-widget" content="button-off"> hides the pill on that page');
}

// ---- a card that opens by itself does not take the keyboard, and waits while the visitor types ----
{
  const b = browser({ config: { trigger: 'time' } });
  await settle();
  const timer = b.timers.find((t) => t.ms === 20000);
  focused.length = 0;
  b.document.activeElement = new Node('input'); // the visitor is in the page's own search or sign-in field
  timer.fn();
  assert.equal(cardOf(b), undefined, 'the card stays away while the visitor types');
  timer.fn();
  const again = b.timers.filter((t) => t.ms === 5000);
  assert.equal(again.length, 1, 'it looks again later, once');
  b.document.activeElement = b.body;
  again[0].fn();
  await settle();
  assert.ok(cardOf(b), 'it opens when they are done');
  assert.equal(focused.length, 0, 'and leaves the keyboard where it was');
  say('a card that opens by itself waits while the visitor types and never takes the keyboard');

  const c = browser();
  await settle();
  pillOf(c).listeners.click[0]();
  await settle();
  assert.equal(focused.length, 1, 'a card the visitor opened starts in the name field');
  assert.equal(focused[0].attrs.name, 'name');
  say('a card the visitor opened still starts in the name field');
}

console.log('test_lead_widget.mjs: the Enquire button can sit anywhere; the card and its backend are the same');
