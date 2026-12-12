// Static checks for the teacher drawer's "Public address" section (web/public_name.js, docs/PUBLIC_NAME.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const page = read('web/public_name.js');
const teacher = read('web/teacher.js');

assert.ok(teacher.includes("import { publicNameSection } from './public_name.js';"), 'teacher.js imports the section');
assert.ok(teacher.includes('publicNameSection(t, { live, call, reload: load })'), 'the drawer shows it for every project');
assert.ok(page.includes('`/api/admin/tokens/${t.id}/public-name`') && page.includes("method: 'POST'"), 'it posts to the public-name route');
assert.ok(page.includes("save('', 'Public name removed')"), 'an empty name removes it');
assert.ok(/toLowerCase\(\)/.test(page), 'the name is sent in lower case');
assert.ok(page.includes('Both the new address and the old one keep working'), 'it says the old address keeps working');
assert.ok(page.includes('live ?') && page.includes(": null)"), 'a revoked project has no buttons');
assert.ok(!/localStorage|sessionStorage|console\.(log|info|debug)/.test(page), 'nothing is kept in the browser or logged');
const common = read('web/common.js');
for (const name of ['ask', 'copyText', 'h', 'toast']) assert.ok(new RegExp(`export (async )?function ${name}\\b`).test(common), `common.js exports ${name}`);
console.log('test_public_name_page.mjs: all passed');
