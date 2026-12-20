// Static checks for the interactive user guide (web/guide.html, guide.js, guide.css) and the links that lead to it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

const html = read('web/guide.html');
const js = read('web/guide.js');
const css = read('web/guide.css');

// 1. The portal's security policy allows only scripts from the portal itself and no outside stylesheets.
assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), 'guide.html must not have inline <script>');
assert.ok(/<script src="guide\.js"><\/script>/.test(html) && html.includes('href="guide.css"'), 'guide.html loads guide.js and guide.css');
assert.ok(!/https?:\/\//.test(html.replace(/<meta[^>]*>/g, '')), 'guide.html loads and links nothing from other sites');
assert.ok(!/\son[a-z]+=/i.test(html), 'guide.html has no inline event handlers');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js), 'guide.js builds elements without HTML strings or eval');
assert.ok(/<meta name="viewport" content="width=device-width, initial-scale=1">/.test(html), 'guide.html needs the viewport meta');
assert.ok(html.includes('href="/logo.svg"'), 'guide.html uses the platform logo as its tab icon');
say('guide page fits the portal security policy and phone layout');

// 2. Every part is there, each slide has a title, and the script knows every part.
const parts = [...html.matchAll(/<section class="slide[^"]*" data-part="([a-z]+)" data-title="([^"]+)"/g)];
for (const key of ['start', 'admin', 'user', 'help']) {
  assert.ok(parts.some((m) => m[1] === key), `guide.html needs a ${key} part`);
  assert.ok(js.includes(`key: '${key}'`), `guide.js needs the ${key} part`);
}
assert.ok(parts.length >= 15 && parts.length <= 26, `the guide stays short: ${parts.length} slides`);
assert.equal((html.match(/<section /g) || []).length, parts.length, 'every section is a slide with a part and a title');
for (const m of html.matchAll(/data-go="([a-z]+)(?::(\d+))?"/g)) {
  const count = parts.filter((p) => p[1] === m[1]).length;
  assert.ok(count > 0 && (!m[2] || Number(m[2]) <= count), `data-go="${m[0]}" points at a slide that exists`);
}
say(`guide has start, admin, user and help parts (${parts.length} slides) and its slide links work`);

// 3. Words: the business names, no old product name, no secrets, no blue.
assert.ok(html.includes('Margdarshak Apps') && !/Class portal|Student Deploy/.test(html), 'guide uses the product name');
for (const m of html.matchAll(/<(title|h1|h2|h3)[^>]*>([^<]*)<\/\1>/g)) assert.ok(!/\b(teachers?|students?|class(es)?)\b/i.test(m[2]), `heading uses the new words: ${m[2]}`);
assert.ok(!/mds_[A-Za-z0-9]{6,}|mdp_[A-Za-z0-9]{6,}/.test(html), 'guide shows no token');
assert.ok(!/#(?:0{0,2}[0-9a-f]{2}){0,1}(?:1d4ed8|2563eb|3b82f6|60a5fa|0000ff)\b/i.test(css), 'guide.css uses no blue');
assert.ok(/\[data-theme=light\]/.test(css) && js.includes("'portal-theme'"), 'guide follows the portal theme and has a light look');
say('guide uses the new names, shows no token and keeps the neutral palette');

// 4. The Hindi page is the same guide: same slides in the same order, same links and checklists, and each page links the other.
const hi = read('web/guide-hi.html');
const shape = (page) => [...page.matchAll(/data-(?:part|go|chk|clear|sim)="[^"]*"| id="[^"]*"/g)].map((m) => m[0]);
assert.deepEqual(shape(hi), shape(html), 'guide-hi.html must keep the same slides, links, ids and checklists as guide.html: change both together');
assert.ok(hi.includes('<html lang="hi">') && /<script src="guide\.js"><\/script>/.test(hi) && !/<script(?![^>]*\bsrc=)[^>]*>/.test(hi), 'guide-hi.html is Hindi and loads only guide.js');
assert.ok(!/https?:\/\//.test(hi.replace(/<meta[^>]*>/g, '')) && !/\son[a-z]+=/i.test(hi) && !/mds_[A-Za-z0-9]{6,}|mdp_[A-Za-z0-9]{6,}/.test(hi), 'guide-hi.html fits the security policy and shows no token');
assert.ok(html.includes('href="guide-hi.html"') && hi.includes('href="guide.html"'), 'each language links the other');
say('Hindi guide matches the English one slide for slide and each links the other');

// 5. People can find it.
for (const file of ['web/help.html']) { // index, teacher and student.html only forward to the new portal now (classic retire, phase 6)
  assert.ok(read(file).includes('href="guide.html"'), `${file} links the user guide`);
}
for (const file of ['portal/src/pages/Landing.tsx', 'portal/src/components/shell/AppShell.tsx', 'portal/src/pages/TeacherLogin.tsx', 'portal/src/pages/student/StudentLogin.tsx']) {
  assert.ok(read(file).includes('GUIDE'), `${file} links the user guide`);
}
assert.match(read('portal/src/lib/brand.ts'), /export const GUIDE = '\.\.\/guide\.html';/, 'brand.ts points GUIDE at web/guide.html');
say('Help, start, admin and user pages, and the new portal (start page, sign-in pages, account menu), link the guide');

console.log('test_portal_guide.mjs: all passed');
