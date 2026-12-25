// Lead card script (lambda/lead_widget.js; docs/LEADS.md) in a small fake browser: where the floating Enquire pill sits (the teacher's side and
// lift), the page's own data-class-enquire buttons opening the same card (filled in), the pill stepping aside for them or for the button-off meta,
// and today's default unchanged. The card always posts to the same /v1/lead with the same checks. Taps on call, WhatsApp and e-mail links are counted
// without ever delaying the link, and the card asks once for a number when the visitor comes back.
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

function fakeMenu({ height = 67, gap = 12, position = 'fixed' } = {}) {
  const screen = 812;
  const bar = { parentElement: null, getAttribute: () => null, getBoundingClientRect: () => ({ top: screen - gap - height, bottom: screen - gap, height }) };
  return {
    innerHeight: screen, innerWidth: 375,
    getComputedStyle: () => ({ position }),
    elementsFromPoint: (x, y) => (y >= screen - gap - height && y <= screen - gap ? [bar] : []),
  };
}

function browser({ config = {}, meta = null, own = [], local = {}, session = {}, search = '', lang = 'en', beacon = true, offline = false, menu = null } = {}) {
  const body = new Node('body');
  own.forEach((n) => body.appendChild(n));
  const posts = [];
  const docListeners = {};
  const timers = [];
  const script = new Node('script');
  script.src = 'https://leads.example/v1/lead.js';
  script.setAttribute('data-site', 'yatra');
  const document = {
    body, currentScript: script, referrer: '', visibilityState: 'visible', documentElement: { lang, scrollHeight: 0 },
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
    if (offline) throw new Error('offline');
    posts.push({ url, body: JSON.parse(options.body), keepalive: options.keepalive });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const winListeners = {};
  const window = { addEventListener: (t, fn) => { (winListeners[t] ||= []).push(fn); }, dispatchEvent: () => true, crypto: { getRandomValues: (a) => a }, matchMedia: () => ({ matches: false }) };
  const store = (s) => ({ getItem: (k) => s[k] ?? null, setItem: (k, v) => { s[k] = String(v); } });
  const navigator = { language: 'en', ...(beacon ? { sendBeacon: (url, text) => { if (offline) return false; posts.push({ url, body: JSON.parse(text), beacon: true }); return true; } } : {}) };
  const context = vm.createContext({ window, document, fetch, navigator, location: { search, host: 'yatra.example', pathname: '/' }, localStorage: store(local), sessionStorage: store(session),
    URLSearchParams, URL, Date, JSON, Object, Array, String, Math, Uint8Array, Event: class { constructor(t) { this.type = t; } }, encodeURIComponent, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
  if (menu) Object.assign(window, { innerHeight: menu.innerHeight, innerWidth: menu.innerWidth, getComputedStyle: menu.getComputedStyle }), document.elementsFromPoint = menu.elementsFromPoint;
  vm.runInContext(code, context);
  const click = (target, extra = {}) => {
    let prevented = false;
    const e = { target, button: 0, defaultPrevented: false, preventDefault() { prevented = true; }, ...extra };
    (docListeners.click || []).forEach((fn) => fn(e));
    return prevented;
  };
  const fire = (type) => (docListeners[type] || winListeners[type] || []).forEach((fn) => fn({ type }));
  const away = (ms = 5000) => { document.visibilityState = 'hidden'; fire('visibilitychange'); if (ms) for (const k of ['cpl_tap']) if (+local[k]) local[k] = String(+local[k] - ms); document.visibilityState = 'visible'; fire('visibilitychange'); };
  return { body, posts, window, document, click, timers, local, fire, away };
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

// ---- a site's own bottom menu ----
{
  const b = browser({ menu: fakeMenu() });
  await settle();
  assert.equal(pillOf(b).style.bottom, '87px', 'the button starts 8 px above the menu');
  pillOf(b).listeners.click[0]();
  assert.equal(cardOf(b).style.bottom, '16px', 'the open card is not pushed up');
  const backdrop = browser({ menu: fakeMenu({ height: 700 }) });
  await settle();
  assert.equal(pillOf(backdrop).style.bottom, '16px', 'something that fills the screen does not move the button');
  const inPage = browser({ menu: fakeMenu({ position: 'static' }) });
  await settle();
  assert.equal(pillOf(inPage).style.bottom, '16px', 'ordinary page content does not move the button');
  const lifted = browser({ config: { lift: 150 }, menu: fakeMenu() });
  await settle();
  assert.equal(pillOf(lifted).style.bottom, '166px', 'the teacher\'s larger lift wins and is not added to the menu');
  say('the Enquire button clears a site\'s own bottom menu by itself');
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

// ---- taps on call, WhatsApp and e-mail links ----
const NUMBER = '98' + '7654' + '3210';
const link = (href) => { const a = new Node('a'); a.setAttribute('href', href); const icon = new Node('span'); a.appendChild(icon); a.icon = icon; return a; };
const taps = (b) => b.posts.filter((p) => p.url.endsWith('/v1/tap'));
{
  const kinds = { [`tel:+91${NUMBER}`]: 'call', [`https://wa.me/91${NUMBER}?text=Hi`]: 'whatsapp', [`https://api.whatsapp.com/send?phone=91${NUMBER}`]: 'whatsapp',
    [`whatsapp://send?phone=91${NUMBER}`]: 'whatsapp', 'mailto:hello@localhost': 'email' };
  const b = browser({ search: '?utm_source=test&utm_campaign=lead1' });
  await settle();
  for (const [href, kind] of Object.entries(kinds)) {
    const a = link(href);
    b.body.appendChild(a); // added by the page later
    assert.equal(b.click(a.icon), false, `${kind}: the link is never stopped`);
    const sent = taps(b).at(-1);
    assert.equal(sent.body.kind, kind, href);
    assert.ok(sent.beacon && sent.body.vid && sent.body.site === 'yatra' && sent.body.page === '/' && sent.body.utm_campaign === 'lead1');
    assert.ok(!JSON.stringify(sent.body).includes(NUMBER), 'the number is never sent');
  }
  assert.equal(taps(b).length, 5);
  for (const other of ['https://wa.me/?text=Look', 'https://site.test/tel', '#top', 'tel:', 'https://api.whatsapp.com/send?text=Look']) b.click(link(other).icon);
  assert.equal(taps(b).length, 5, 'other links and share links are not taps');
  say('a tap on each of the five kinds of link is counted with its page and campaign, also a link added later; share links are not');

  // a WhatsApp link carries a code in its ready-written text, only while the tap opens it
  const wa = `https://wa.me/91${NUMBER}`;
  for (const [href, want] of Object.entries({ [`${wa}?text=Fees%20please`]: `${wa}?text=Fees%20please%20(Ref%20CODE)`, [wa]: `${wa}?text=Hello%20(Ref%20CODE)`, [`${wa}?text=#x`]: `${wa}?text=Hello%20(Ref%20CODE)#x`,
    [`https://api.whatsapp.com/send?phone=91${NUMBER}&text=Hi&app=1`]: `https://api.whatsapp.com/send?phone=91${NUMBER}&text=Hi%20(Ref%20CODE)&app=1`, [`whatsapp://send?phone=91${NUMBER}`]: `whatsapp://send?phone=91${NUMBER}&text=Hello%20(Ref%20CODE)` })) {
    const a = link(href);
    b.click(a.icon);
    const { code } = taps(b).at(-1).body;
    assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/);
    assert.equal(a.getAttribute('href'), want.replace('CODE', code));
    b.click(a.icon);
    assert.equal(a.getAttribute('href'), want.replace('CODE', code), 'a double tap adds one code');
    b.timers.filter((t) => t.ms === 1000).forEach((t) => t.fn());
    assert.equal(a.getAttribute('href'), href, 'the page keeps its own link');
  }
  for (const href of [`tel:${NUMBER}`, 'https://wa.me/message/ABC', 'mailto:hello@localhost']) {
    const a = link(href);
    b.click(a.icon);
    assert.ok(a.getAttribute('href') === href && !('code' in taps(b).at(-1).body), href);
  }
  const plain = browser();
  await settle();
  plain.window.crypto = { getRandomValues: () => { throw new Error('blocked'); } };
  const kept = link(wa);
  assert.equal(plain.click(kept.icon), false);
  assert.equal(kept.getAttribute('href'), wa, 'no code possible: the link opens unchanged');
  say('a WhatsApp tap adds (Ref XXXXXX) to the text and sends the same code; other links and failures leave the link unchanged');

  const own = browser({ config: { numbers: [`+91${NUMBER}`] } });
  await settle();
  own.click(link('tel:' + '91' + '2345' + '6789').icon);
  own.click(link(`tel:0${NUMBER}`).icon);
  assert.equal(taps(own).length, 1, 'the "made by" number in the footer is not the business');
  say('with the site\'s own numbers set, a tap on another number is not counted');

  const old = browser({ beacon: false });
  await settle();
  old.click(link(`tel:${NUMBER}`).icon);
  assert.equal(taps(old)[0].keepalive, true, 'without sendBeacon a keepalive fetch is used');
  const off = browser({ offline: true });
  await settle();
  assert.equal(off.click(link(`tel:${NUMBER}`).icon), false, 'without a connection the dialler still opens');
  const closed = browser({ config: { enabled: false } });
  await settle();
  closed.click(link(`tel:${NUMBER}`).icon);
  assert.equal(taps(closed).length, 0, 'card off: nothing is counted');
  say('no sendBeacon, no connection or the card off: the link still opens');
}

// ---- the follow-up card ----
{
  const b = browser({ config: { trigger: 'scroll', followup: true } });
  await settle();
  b.away();
  assert.equal(cardOf(b), undefined, 'no tap, no card');
  b.click(link(`tel:${NUMBER}`).icon);
  assert.equal(cardOf(b), undefined, 'nothing opens over the call');
  focused.length = 0;
  b.away();
  const card = cardOf(b);
  assert.ok(card.textContent.includes('Could not reach us?') && card.textContent.includes('Leave your number and we will call you.'));
  assert.equal(focused.length, 0, 'it does not take the keyboard');
  card.find((n) => n.attrs.class === 'x').listeners.click[0]();
  b.click(link(`tel:${NUMBER}`).icon);
  b.away();
  assert.equal(taps(b).length, 2, 'the second tap is counted');
  assert.equal(cardOf(b), undefined, 'but the card does not open again this week');
  b.timers.filter((t) => t.ms === 20000).forEach((t) => t.fn());
  assert.equal(cardOf(b), undefined, 'and the card that opens by itself waits too');
  say('back from the call the card asks once for a number, then not again for a week');

  const open = async (options, ms) => { const c = browser(options); await settle(); c.click(link(`tel:${NUMBER}`).icon); c.away(ms); return cardOf(c); };
  assert.equal(await open({ config: { followup: true } }, 31 * 60000), undefined, 'not after 30 minutes');
  assert.equal(await open({ config: { followup: false } }), undefined, 'not when it is switched off');
  assert.equal(await open({ config: {} }), undefined, 'not with a config from before this setting');
  assert.equal(await open({ config: { followup: true }, local: { cpl_sent: String(Date.now() - 5 * 864e5) } }), undefined, 'not for someone who sent the form');
  assert.ok((await open({ config: { followup: true }, lang: 'hi-IN' })).textContent.includes('अपना नंबर छोड़ दें'), 'in Hindi on a Hindi page');
  const again = browser({ config: { followup: true }, local: { cpl_tap: String(Date.now() - 60000) } });
  await settle();
  assert.ok(cardOf(again), 'the link opened in the same tab and the visitor pressed Back');
  const sheet = browser({ config: { followup: true } });
  await settle();
  sheet.click(link(`tel:${NUMBER}`).icon);
  sheet.fire('focus');
  assert.equal(cardOf(sheet), undefined);
  sheet.fire('blur'); sheet.fire('focus');
  assert.ok(cardOf(sheet), 'a call sheet over the page counts as going away');
  say('it stays away after 30 minutes, after a form, and when it is off; Hindi pages get Hindi words');
}

console.log('test_lead_widget.mjs: the Enquire button can sit anywhere; the card and its backend are the same');
