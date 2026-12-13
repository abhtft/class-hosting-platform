// Static checks for the teacher page's master token row (web/master_token.js, docs/archive/plans/MASTER_TOKEN_PLAN.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const page = read('web/master_token.js');
const teacher = read('web/teacher.js');

assert.ok(teacher.includes("import { tokenRow } from './master_token.js';"), 'teacher.js uses the token row');
assert.ok(teacher.includes('tokenRow(t, { call, compact: true })'), 'every project card has the token row');
assert.ok(teacher.includes('tokenRow(t, { call, message:'), 'the drawer has the token row with the student message');
assert.ok(!teacher.includes('shown only once'), 'the new-project box no longer says the token is shown only once');
assert.ok(page.includes("`/api/admin/tokens/${t.id}/token`, { method: 'POST' }"), 'the token is fetched per project with POST');
assert.ok(/REMASK_MS = 30000/.test(page) && page.includes('setTimeout(mask, REMASK_MS)'), 'a shown token masks itself again after 30 seconds');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(page), 'a token is never kept in the browser');
assert.ok(!/console\.(log|info|debug)/.test(page), 'a token is never written to the console');
for (const why of ['Not stored', 'Revoked', 'each person has their own']) assert.ok(page.includes(why), `says why there is no token: ${why}`);
assert.ok(!read('teacher-mcp/server.mjs').includes('/token`'), 'the teacher MCP has no tool that reveals a token');
console.log('test_master_token_page.mjs: all passed');
