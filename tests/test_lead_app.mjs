// The client app (portal/src/client/, built to web/leads.html, web/leads-app.js, web/leads-app.css; docs/LEADS.md "The client app"): that the
// built page carries no inline script (the sites' security policies allow only files), none of the admin's screens or calls, and that the portal
// publishes it. Its behaviour is tested in portal/src/client/*.test.ts and portal/e2e/client.spec.ts.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = read('web/leads.html');
const js = read('web/leads-app.js');
const src = readdirSync(join(root, 'portal/src/client')).filter((f) => !f.includes('.test.')).map((f) => read(`portal/src/client/${f}`)).join('\n');

// ---- files only: one script of our own, no inline script or handler ----
assert.deepEqual([...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => [/src="\.\/leads-app\.js"/.test(m[0]), m[1]]), [[true, '']]);
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handlers');
assert.ok(/<link rel="stylesheet"[^>]*href="\.\/leads-app\.css">/.test(html));
assert.ok(/<meta name="robots" content="noindex">/.test(html) && /<meta name="lead-widget" content="off">/.test(html) && /<meta name="referrer" content="no-referrer">/.test(html),
  'not indexed, no lead card on the app itself, and the address is not passed on');
console.log('  ok  the page loads only its own files and is kept out of search');

// ---- the client's download has the client's calls only ----
assert.ok(!js.includes('/api/admin') && !js.includes('/api/student'), 'no admin or student call is in the client app');
assert.ok(js.includes('/api/client/leads') && js.includes('deploy.'));
assert.ok(!/dangerouslySetInnerHTML|innerHTML|eval\(|new Function/.test(src), 'no HTML from data, no eval');
assert.ok(/credentials: 'omit'/.test(src), 'no cookies go with its calls');
assert.ok(!/target="_blank"(?![^>]*rel="noopener noreferrer")/.test(src), 'WhatsApp links open without a way back to the app');
assert.ok(js.length < 1_000_000, `the client app's script stays under 1 MB (now ${js.length})`);
console.log('  ok  the app calls only the client routes, writes text only and sends no cookies');

// ---- the portal publishes it ----
const { portalPageFiles } = await import(pathToFileURL(join(root, 'starter', 'publish-files.mjs')).href);
const pages = new Map(portalPageFiles(root));
for (const f of ['leads.html', 'leads-app.js', 'leads-app.css']) assert.ok(pages.has(f), `${f} is published with the portal`);
console.log('test_lead_app.mjs: the client app calls only its own routes and is published with the portal');
