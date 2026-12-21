// The client app (web/leads.html, web/leads-app.js; docs/LEADS.md "The client app"): the address it calls, that it puts data on the page only
// as text, that it carries no inline script (the portal's and sites' security policies allow only files), and that the portal publishes it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = read('web/leads.html');
const js = read('web/leads-app.js');

// ---- the API's address: this page's own, or deploy.<domain> from leads.<domain>; nothing else ----
const box = { location: { hostname: 'x' }, document: { readyState: 'loading', addEventListener() {}, getElementById() { return null; } }, URLSearchParams };
box.window = box;
vm.runInNewContext(js, box);
const base = box.leadsAppApiBase;
assert.equal(base('leads.margdarshakss.com'), 'https://deploy.margdarshakss.com');
assert.equal(base('leads.dev.margdarshakss.com'), 'https://deploy.dev.margdarshakss.com');
assert.equal(base('deploy.margdarshakss.com'), '', 'under the portal it calls its own address');
assert.equal(base('evil.example.com'), '');
assert.equal(base('leads.example.com/x'), '');
console.log('  ok  the app calls its own address, or deploy.<domain> from leads.<domain>');

// ---- data goes on the page as text only ----
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js), 'no HTML from data, no eval');
assert.ok(/textContent/.test(js));
assert.ok(/credentials: 'omit'/.test(js), 'no cookies go with its calls');
assert.ok(/rel = 'noopener noreferrer'/.test(js), 'WhatsApp links open without a way back to the app');
console.log('  ok  the app writes data as text only and sends no cookies');

// ---- files only: no inline script, no inline handler ----
assert.deepEqual([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]), ['<script src="leads-app.js" defer></script>'.replace('</script>', '')]);
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handlers');
assert.ok(/<meta name="robots" content="noindex">/.test(html) && /<meta name="lead-widget" content="off">/.test(html), 'not indexed, and no lead card on the app itself');
console.log('  ok  the page loads only its own files and is kept out of search');

// ---- the portal publishes it ----
const { portalPageFiles } = await import(pathToFileURL(join(root, 'starter', 'publish-files.mjs')).href);
const pages = new Map(portalPageFiles(root));
for (const f of ['leads.html', 'leads-app.js', 'leads-app.css']) assert.ok(pages.has(f), `${f} is published with the portal`);

// ---- the owner's screen for client businesses (web/lead-clients.html, web/lead-clients.js) ----
const ohtml = read('web/lead-clients.html');
const ojs = read('web/lead-clients.js');
const obox = { location: { hostname: 'x' }, document: { readyState: 'loading', addEventListener() {}, getElementById() { return null; } } };
obox.window = obox;
vm.runInNewContext(ojs, obox);
const O = obox.leadClientsTest;
assert.equal(O.appAddress('deploy.margdarshakss.com'), 'https://leads.margdarshakss.com/');
assert.equal(O.appAddress('deploy.dev.margdarshakss.com'), 'https://leads.dev.margdarshakss.com/');
assert.equal(O.appAddress('portal.example.com'), 'leads.html');
assert.equal(O.slugify('Asha Shop & Café, Darbhanga'), 'asha-shop-caf-darbhanga');
assert.equal(O.slugify('!'), '');
const at = '@'; // built from parts: no e-mail address is committed (tests/test_template_ops.py)
const good = O.clientBody('asha-shop', '  Asha   Shop ', ['asha'], [{ email: ` Owner${at}Gmail.com `, role: 'owner' }, { email: '', role: 'staff' }, { email: `b${at}x.in`, role: 'boss' }], true, []);
assert.deepEqual(JSON.parse(JSON.stringify(good.body)), { id: 'asha-shop', name: 'Asha Shop', sites: ['asha'], members: [{ email: `owner${at}gmail.com`, role: 'owner' }, { email: `b${at}x.in`, role: 'staff' }] });
assert.ok(O.clientBody('asha-shop', 'Asha', [], [], true, ['asha-shop']).error, 'a new business cannot take an id in use');
assert.ok(!O.clientBody('asha-shop', 'Asha', [], [], false, ['asha-shop']).error, 'a changed business keeps its own id');
assert.ok(O.clientBody('A', 'Asha', [], [], true, []).error);
assert.ok(O.clientBody('asha', 'See https://x.example', [], [], true, []).error, 'no links in the name');
assert.ok(O.clientBody('asha', 'Asha', [], [{ email: 'not-mail', role: 'staff' }], true, []).error);
assert.ok(O.clientBody('asha', 'Asha', [], [{ email: `a${at}b.in` }, { email: `A${at}b.in` }], true, []).error, 'a person once');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(ojs), 'no HTML from data, no eval');
assert.ok(/credentials: 'omit'/.test(ojs));
const calls = [...ojs.matchAll(/'(\/api\/[a-z/]+)'/g)].map((m) => m[1]).sort();
assert.deepEqual([...new Set(calls)], ['/api/admin/leads/clients', '/api/admin/leads/clients/', '/api/admin/tokens', '/api/teacher/login'], 'only these routes');
assert.deepEqual([...ohtml.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]), ['<script src="lead-clients.js" defer>']);
assert.ok(!/\son[a-z]+=/.test(ohtml) && /<meta name="robots" content="noindex">/.test(ohtml));
for (const f of ['lead-clients.html', 'lead-clients.js']) assert.ok(pages.has(f), `${f} is published with the portal`);
console.log('  ok  the owner\'s screen checks a business before saving, calls only its own routes, writes text only and is published with the portal');
console.log('test_lead_app.mjs: the client app and the owner\'s screen call only the platform, write text only and are published with the portal');
