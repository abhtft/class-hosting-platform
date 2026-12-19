// Static checks for the teacher drawer's "Build level" section (web/build_levels.js, docs/BUILD_LEVELS.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const page = read('web/build_levels.js');
const teacher = read('web/teacher.js');

assert.ok(teacher.includes("import { buildLevelsSection } from './build_levels.js';"), 'teacher.js imports the section');
assert.ok(teacher.includes('buildLevelsSection(t, { live, call, reload: load })'), 'the drawer shows it');
assert.ok(page.includes('`/api/admin/tokens/${t.id}/build-levels`') && page.includes("'/api/admin/build-levels'"), 'it posts to both routes');
assert.ok(page.includes('Same as the platform'), 'a project can inherit the class setting');
assert.ok(page.includes('live ?') && page.includes(': null)'), 'a revoked project has no buttons');
assert.ok(page.includes('if (!b) return null'), 'an older portal reply without build_levels shows nothing');
assert.ok(!/localStorage|sessionStorage|console\.(log|info|debug)/.test(page), 'nothing is kept in the browser or logged');
const common = read('web/common.js');
for (const n of ['ask', 'h', 'toast']) assert.ok(new RegExp(`export (async )?function ${n}\\b`).test(common), `common.js exports ${n}`);
console.log('test_build_levels_page.mjs: all passed');
