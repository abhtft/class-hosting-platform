// The teacher drawer's "Studio chat" card (web/site_chat.js, docs/SITE_CHAT.md): wired into the drawer, posts and reads the one route, says why it
// cannot be switched on (no bot, under 18), and keeps nothing in the browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const page = read('web/site_chat.js');
const teacher = read('web/teacher.js');

assert.ok(teacher.includes("import { siteChatFeature } from './site_chat.js';"), 'teacher.js imports the card');
assert.ok(teacher.includes('if (t.site_chat?.available) features.push(siteChatFeature(t, { live, call, reload: load, redraw: refreshDrawer, feature }))'), 'the drawer shows it when installed');
assert.ok(page.includes('`/api/admin/tokens/${t.id}/studio-chat`') && page.includes("method: 'POST'"), 'one route for status and switch');
assert.ok(page.includes('d.under18 === true') && page.includes('Show on websites'), 'it says why it cannot be switched on');
assert.ok(page.includes("disabled: !live || (!c.enabled && !canTurnOn)"), 'off is always allowed, on only with a bot and no under-18 audience');
assert.ok(page.includes('studio-chat" content="off"'), 'it tells how a page opts out');
assert.ok(!/localStorage|sessionStorage|console\.(log|info|debug)|innerHTML/.test(page), 'nothing is kept in the browser, logged or written as HTML');

// hintText without a DOM: common.js is only imported for h and toast
globalThis.document = { createElement: () => ({}) };
const { hintText } = await import(pathToFileURL(join(root, 'web/site_chat.js')).href);
{
  const bot = { name: 'Front desk', business: 'acme' };
  assert.match(hintText({ enabled: false }, null), /Checking/);
  assert.match(hintText({ enabled: false }, { failed: true }), /could not be read/);
  assert.match(hintText({ enabled: false }, { data: { under18: true, bot } }), /under 18/);
  assert.match(hintText({ enabled: false }, { data: { under18: null, bot: null } }), /Show on websites/);
  assert.equal(hintText({ enabled: true }, { data: { under18: null, bot } }), 'On · answered by Front desk (acme)');
}
console.log('test_site_chat_page.mjs: all passed');
