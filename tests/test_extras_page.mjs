// Static checks for the teacher page's AWS extras section (web/extras.js, lambda/grant_lifecycle.py).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const page = read('web/extras.js');
const teacher = read('web/teacher.js');
const routes = read('lambda/portal.py');

assert.ok(teacher.includes("import { extrasSection } from './extras.js';") && teacher.includes('extrasSection(t, { call, act, btn })'), 'the project drawer shows the extras section');
for (const verb of ['pause', 'resume', 'limits', 'move-back']) {
  assert.ok(page.includes(`\${base}/${verb}`), `the page calls /extras/${verb}`);
  assert.ok(routes.includes(verb), `the server has /extras/${verb}`);
}
assert.ok(page.includes('/api/admin/grants/audit'), 'the page reads the audit list');
assert.ok(page.includes('confirm: true') && page.includes('danger: true'), 'moving back asks first and sends confirm');
assert.ok(page.includes('if (!x) return null'), 'an app with no extras shows no section');
assert.ok(!/innerHTML|localStorage|sessionStorage|console\./.test(page), 'text nodes only, nothing kept, nothing logged');
console.log('test_extras_page.mjs: all passed');
