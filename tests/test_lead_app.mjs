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
console.log('test_lead_app.mjs: the client app calls only the platform, writes text only and is published with the portal');
