// Studio chat bubble (sitechat/chat_widget.js; docs/SITE_CHAT.md) in a small fake browser: the opt-out meta, the config, a message with the page's
// address and title, replies shown as text (never HTML), the conversation kept for the tab, and the lead form or the contact line when the bot cannot help.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const code = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sitechat', 'chat_widget.js'), 'utf8');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

class Node {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.style = {}; this._text = ''; this.parent = null; this.value = ''; this.checked = false; this.disabled = false; this.offsetHeight = 0; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, extra = {}) { const e = { type, preventDefault() {}, ...extra }; (this.listeners[type] || []).forEach((fn) => fn(e)); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  replaceWith(other) { const p = this.parent; const i = p.children.indexOf(this); p.children[i] = other; other.parent = p; this.parent = null; }
  attachShadow() { return this; }
  focus() {}
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  find(fn) { return this.all().find(fn); }
  get scrollHeight() { return 0; }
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

function browser({ meta = null, config = { enabled: true, title: 'Chat with us', greeting: 'Hi!', lead_form: '', lines: { contact: 'Please contact us directly.' } }, answers = [], leadConfig = null, bar = null, menu = null, stored = {} } = {}) {
  const body = new Node('body');
  const calls = [];
  const storage = { ...stored };
  const script = new Node('script');
  script.src = 'https://chat.example/v1/chat.js';
  script.setAttribute('data-site', 'basera');
  const document = {
    body, title: 'Rooms and rates', currentScript: script,
    createElement: (tag) => new Node(tag),
    querySelector: (sel) => (sel.startsWith('meta[name="studio-chat"]') ? meta : null),
    getElementById: (id) => (id === 'app-update-bar' ? bar : null),
  };
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    let payload;
    if (url.includes('/v1/chat/config')) payload = config;
    else if (url.includes('/v1/config')) payload = leadConfig || { enabled: false };
    else if (url.endsWith('/v1/lead')) payload = { ok: true };
    else payload = answers.shift();
    return { ok: true, json: async () => payload };
  };
  const window = {};
  const context = vm.createContext({ window, document, fetch, location: { pathname: '/rooms' }, sessionStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); } }, Date, JSON, Object, Array, String, encodeURIComponent });
  if (menu) Object.assign(window, { innerHeight: menu.innerHeight, getComputedStyle: menu.getComputedStyle }), document.elementsFromPoint = menu.elementsFromPoint;
  vm.runInContext(code, context);
  return { body, calls, storage, window };
}

const bubbleOf = (b) => b.body.find((n) => n.attrs.class === 'bubble');
const textsOf = (b, cls) => b.body.all().filter((n) => n.attrs.class === cls).map((n) => n.textContent);
async function send(b, text) {
  const input = b.body.find((n) => n.tagName === 'TEXTAREA');
  input.value = text;
  b.body.find((n) => n.tagName === 'FORM' && n.attrs.class === 'row').dispatch('submit');
  await settle();
}

// opt-out: nothing is fetched or drawn
{
  const meta = new Node('meta');
  meta.setAttribute('content', 'off');
  const b = browser({ meta });
  await settle();
  assert.equal(b.calls.length, 0);
  assert.equal(b.body.children.length, 0);
  console.log('  ok  a page with <meta name="studio-chat" content="off"> loads nothing');
}

// switched off: the config says no, nothing is drawn
{
  const b = browser({ config: { enabled: false } });
  await settle();
  assert.equal(b.calls.length, 1);
  assert.match(b.calls[0].url, /^https:\/\/chat\.example\/v1\/chat\/config\?site=basera$/);
  assert.equal(b.calls[0].options.credentials, 'omit');
  assert.equal(b.body.children.length, 0);
  console.log('  ok  off: the config is asked once (no cookies), nothing is drawn');
}

// a conversation
{
  const bar = new Node('div');
  bar.offsetHeight = 40;
  const b = browser({ answers: [{ reply: '<img src=x onerror=alert(1)> We open at 9.', route: 'books' }, { reply: 'Two rooms are free.', route: 'books' }], bar });
  await settle();
  const bubble = bubbleOf(b);
  assert.ok(bubble, 'the bubble is drawn');
  assert.equal(bubble.style.bottom, '64px', 'the bubble sits above the kit update bar');
  bubble.dispatch('click');
  assert.ok(b.body.find((n) => n.attrs.role === 'dialog'), 'the panel opens');
  await send(b, 'When are you open?');
  const post = b.calls.find((c) => c.url === 'https://chat.example/v1/chat');
  assert.equal(post.options.method, 'POST');
  assert.equal(post.options.credentials, 'omit');
  assert.equal(post.options.headers, undefined, 'no headers: the browser sends text/plain and needs no preflight');
  assert.deepEqual(JSON.parse(post.options.body), { site: 'basera', text: 'When are you open?', history: [], page: { url: '/rooms', title: 'Rooms and rates' } });
  assert.ok(textsOf(b, 'msg bot').includes('<img src=x onerror=alert(1)> We open at 9.'), 'the reply is shown as text');
  assert.ok(!b.body.find((n) => n.tagName === 'IMG'), 'no HTML from a reply becomes an element');
  assert.deepEqual(JSON.parse(b.storage.csc_basera), [{ c: 'When are you open?', b: '<img src=x onerror=alert(1)> We open at 9.' }]);
  await send(b, 'Any rooms?');
  const second = JSON.parse(b.calls.filter((c) => c.url === 'https://chat.example/v1/chat')[1].options.body);
  assert.equal(second.history.length, 1, 'the earlier turn goes back with the next message');
  assert.equal(JSON.parse(b.storage.csc_basera).length, 2);
  console.log('  ok  a conversation: page path and title sent, replies shown as text, kept in sessionStorage for the tab, above the update bar');
}

// cannot help, no lead card: the contact line
{
  const b = browser({ answers: [{ reply: 'Sorry, I am not sure.', route: 'fallback', lead: true }] });
  await settle();
  bubbleOf(b).dispatch('click');
  await send(b, 'Do you do weddings?');
  assert.ok(textsOf(b, 'note').includes('Please contact us directly.'));
  assert.ok(!b.body.find((n) => n.attrs.class === 'lead'));
  console.log('  ok  cannot help and no lead card: the fixed contact line');
}

// hand-over with the lead card on: the lead form inside the panel, sent to the lead API
{
  const leadConfig = { enabled: true, version: 'v1', consent: 'You agree we may contact you.', adult: 'I am 18 or older.', interests: [], privacy_url: '' };
  const b = browser({ config: { enabled: true, title: 'Chat', greeting: 'Hi!', lead_form: 'https://leads.example', lines: {} }, leadConfig,
    answers: [{ reply: 'A person will get back to you.', route: 'handover', lead: true }],
    stored: { cpl_src: JSON.stringify({ utm_source: 'instagram', utm_campaign: 'diwali' }) } });
  await settle();
  bubbleOf(b).dispatch('click');
  await send(b, 'Talk to a person');
  assert.ok(b.calls.some((c) => c.url === 'https://leads.example/v1/config?site=basera'));
  const form = b.body.find((n) => n.attrs.class === 'lead');
  assert.ok(form, 'the lead form is shown in the panel');
  form.find((n) => n.attrs.name === 'name').value = 'Asha';
  form.find((n) => n.attrs.name === 'phone').value = '9876543210';
  form.dispatch('submit');
  await settle();
  assert.ok(!b.calls.some((c) => c.url.endsWith('/v1/lead')), 'not sent without the age tick');
  form.find((n) => n.attrs.type === 'checkbox').checked = true;
  form.dispatch('submit');
  await settle();
  const lead = b.calls.find((c) => c.url === 'https://leads.example/v1/lead');
  const sent = JSON.parse(lead.options.body);
  assert.equal(sent.site, 'basera');
  assert.equal(sent.version, 'v1');
  assert.equal(sent.adult, true);
  assert.equal(sent.via, 'chat');
  assert.equal(sent.utm_campaign, 'diwali');
  assert.equal(sent.utm_source, 'instagram', 'the page\'s own campaign, not the chat');
  assert.ok(textsOf(b, 'note').some((t) => t.startsWith('Thank you!')));
  console.log('  ok  hand-over with the lead card on: the same lead form (notice, age tick, version) inside the panel, sent to the lead API');
}
// a site's own bottom menu
{
  const b = browser({ menu: fakeMenu() });
  await settle();
  assert.equal(bubbleOf(b).style.bottom, '87px', 'the bubble starts 8 px above the menu');
  bubbleOf(b).dispatch('click');
  assert.equal(b.body.find((n) => n.attrs.role === 'dialog').style.bottom, '16px', 'the open panel is not pushed up');
  console.log('  ok  the chat bubble clears a site\'s own bottom menu by itself');
}
console.log('test_chat_widget.mjs: all passed');
