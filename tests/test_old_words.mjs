// Business rename (owner, admin and user in place of teacher, student and class): the words people read in the new portal
// must not bring the old words back. Code names (keys, routes, API paths, session names) keep "teacher" and "student" on purpose
// (decisions D1 and D6), so only the text inside string literals of the strings file and the page title are checked.
// "classic" (the classic pages) is a different word and stays.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OLD = /\b(teachers?|students?|class(es)?|classroom)\b/i;

const strings = readFileSync(join(root, 'portal', 'src', 'lib', 'strings.ts'), 'utf8')
  .split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
const literals = [...strings.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1] ?? m[2] ?? m[3]);
const bad = literals.filter((text) => OLD.test(text));
assert.deepEqual(bad, [], `old words in portal/src/lib/strings.ts: ${bad.join(' | ')}`);

const title = /<title>([^<]*)<\/title>/.exec(readFileSync(join(root, 'portal', 'index.html'), 'utf8'))?.[1] ?? '';
assert.ok(title && !OLD.test(title), `portal/index.html title: ${title}`);
assert.match(readFileSync(join(root, 'portal', 'src', 'lib', 'brand.ts'), 'utf8'), /export const PRODUCT_NAME = '[^']+';/);

// Phase 2: the classic pages. Their titles and headings use the new words, and the old product name is gone from every page and script.
const web = join(root, 'web');
for (const name of readdirSync(web).filter((f) => /\.(html|js)$/.test(f))) {
  const text = readFileSync(join(web, name), 'utf8');
  assert.ok(!/Student Deploy|Class portal/.test(text), `web/${name} still names the old product`);
  if (name.endsWith('.html')) {
    for (const m of text.matchAll(/<(title|h1|h2)[^>]*>([^<]*)<\/\1>/g)) assert.ok(!OLD.test(m[2]), `web/${name}: <${m[1]}>${m[2]}`);
  }
}

// Retiring the classic portal, phase 1: the app install file, the What's new notes and the portal's no-JavaScript line
const manifest = JSON.parse(readFileSync(join(web, 'manifest.webmanifest'), 'utf8'));
for (const text of [manifest.name, manifest.short_name, manifest.description, ...manifest.shortcuts.flatMap((s) => [s.name, s.short_name])]) {
  assert.ok(!OLD.test(text), `web/manifest.webmanifest: ${text}`);
}
assert.equal(manifest.theme_color, '#27272a', 'graphite, never blue');
const notes = JSON.parse(readFileSync(join(root, 'portal', 'src', 'generated', 'whats-new.json'), 'utf8'));
for (const item of notes.flatMap((s) => [s.title, ...s.items])) assert.ok(!OLD.test(item) && !/\b(AWS|kit change|classic)\b/i.test(item), `What's new: ${item}`);
const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(readFileSync(join(root, 'portal', 'index.html'), 'utf8'))?.[1] ?? '';
assert.ok(noscript && !OLD.test(noscript) && !noscript.includes('.html'), `portal/index.html noscript: ${noscript}`);

console.log(`test_old_words.mjs: all passed (${literals.length} strings checked)`);
