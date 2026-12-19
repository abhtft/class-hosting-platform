// The Google sign-in screens, now in the new portal only (the classic web/google.js, google_admin.js, people.js and start_panel.js are gone
// with the classic pages): what can be checked without a browser. The request form, the owner's "Approve with changes" and the start panel
// keep the classic rules; their pure parts are tested in portal/src/lib/google-home.test.ts and access.test.ts, the screens in App.test.tsx.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

for (const gone of ['web/google.js', 'web/google_admin.js', 'web/people.js', 'web/start_panel.js']) assert.ok(!existsSync(join(here, '..', gone)), `${gone} is gone with the classic pages`);
const homeLib = read('portal/src/lib/google-home.ts');
const home = read('portal/src/pages/student/MyProjects.tsx');
for (const part of ['/token`', '/token/new`', '/open`']) assert.ok(homeLib.includes(part), `the project card needs ${part}`);
for (const gone of ['Pair a computer', 'Your computers', 'Link a token', '/google/pair', '/google/devices']) assert.ok(!home.includes(gone) && !homeLib.includes(gone), `My projects has no: ${gone}`);
for (const t of ['google-home.test.ts', 'access.test.ts']) assert.ok(existsSync(join(here, '..', 'portal/src/lib', t)), `${t} keeps the request and approve rules tested`);
say('My projects gives Open and the token, the pairing parts stay gone, and the request rules are tested in the portal');

const strings = read('portal/src/lib/strings.ts');
assert.ok(strings.includes("teacher: 'I run the platform'") && strings.includes("student: 'I build an app or site'"), 'the first page offers both roles');
assert.ok(strings.includes('Never paste it into a chat.'), 'the start panel says the token never goes in a chat');
const panel = read('portal/src/pages/student/StartPanel.tsx');
assert.ok(panel.includes("'/.well-known/oauth-authorization-server'") && panel.includes("(['phone', 'computer'] as const)"), 'the start panel asks phone or computer, and the phone only when the connector answers');
assert.ok(!/md[sp]_/.test(panel), 'no token in the start panel');
assert.ok(read('portal/src/lib/strings.ts').includes('inviteText:'), 'the People section copies an invite with no token');
say('the start page offers both roles; the start panel and the People invite keep the classic rules');

// the project cards (web/cards.js): filter, order, and the student's order (waiting first)
const { filterProjects, sortProjects, studentCards, waitingIds } = await import('../web/cards.js');
const site = (slug, extra = {}) => ({ slug, student_name: '', status: 'active', created_at: 100, expires_at: 9000, warn_at: 8000, regen: { state: 'none' }, ...extra });
const list = [site('b-lab', { last_deploy_at: 500 }), site('a-lab', { last_deploy_at: 900 }), site('c-lab', { status: 'expired', expires_at: 50 }), site('d-lab', { regen: { state: 'pending' }, expires_at: 7000, warn_at: 6000 })];
assert.deepEqual(sortProjects(list, 'recent').map((t) => t.slug), ['a-lab', 'b-lab', 'c-lab', 'd-lab'], 'recent first, a tie falls back to the name');
assert.deepEqual(sortProjects(list, 'name').map((t) => t.slug), ['a-lab', 'b-lab', 'c-lab', 'd-lab']);
assert.deepEqual(sortProjects(list, 'expiry').map((t) => t.slug), ['c-lab', 'd-lab', 'a-lab', 'b-lab']);
assert.deepEqual(filterProjects(list, { filter: 'active' }).map((t) => t.slug), ['b-lab', 'a-lab', 'd-lab']);
assert.deepEqual(filterProjects(list, { filter: 'ended' }).map((t) => t.slug), ['c-lab']);
assert.deepEqual(filterProjects(list, { filter: 'waiting' }).map((t) => t.slug), ['d-lab']);
const ids = (slugs) => slugs.map((slug) => ({ ...site(slug), id: `id-${slug}` }));
const withIds = ids(['a-lab', 'b-lab']);
const waitingSet = waitingIds([{ token_id: 'id-b-lab' }], [{ token_id: 'id-b-lab' }, null]);
assert.deepEqual([...waitingSet], ['id-b-lab'], 'one id per project, empty rows skipped');
assert.deepEqual(filterProjects(withIds, { filter: 'waiting', waiting: waitingSet }).map((t) => t.slug), ['b-lab'], 'a setting or extras request also counts as waiting');
assert.deepEqual(filterProjects(list, { filter: 'soon', now: 6500 }).map((t) => t.slug), ['d-lab']);
assert.deepEqual(filterProjects(list, { q: ' A-LAB ' }).map((t) => t.slug), ['a-lab']);
assert.equal(list[0].slug, 'b-lab', 'sorting never changes the list it was given');
const cards = studentCards([{ slug: 'old', created_at: 1 }, { slug: 'new', created_at: 5 }],
  [{ id: 'r1', state: 'rejected', created_at: 9 }, { id: 'r2', state: 'pending', created_at: 3 }, { id: 'r3', state: 'approving', created_at: 7 }]);
assert.deepEqual(cards.waiting.map((r) => r.id), ['r3', 'r2'], 'waiting requests first, newest first; decided ones are not cards');
assert.deepEqual(cards.projects.map((s) => s.slug), ['new', 'old']);
say('the project cards: filter (every kind of waiting request), order, and waiting requests on top');

console.log('test_google_pages.mjs: passed');
