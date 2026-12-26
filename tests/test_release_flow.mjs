// The simple release flow (docs/ENVIRONMENTS.md section 3): how much CI a pull request gets (tools/ci_scope.mjs), one run per pull request
// (.github/workflows/ci.yml), and the switches that differ between two platforms (tools/compare_stacks.mjs).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIGHT_TESTS, scopeOf } from '../tools/ci_scope.mjs';
import { switchDifferences } from '../tools/compare_stacks.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const say = (m) => console.log(`  ok  ${m}`);
const light = { test: 'light', portal: false, visit: false };
const all = { test: 'full', portal: true, visit: true };
const BUMP = ['CHANGELOG.md', 'VERSION', 'docs/TECHNICAL_SPECIFICATION.md', 'starter/mcp/package.json', 'starter/template/platform.json', 'teacher-mcp/package.json', 'tests/kit-versions.json'];

assert.deepEqual(scopeOf(['docs/DEPLOY-LOG.md', 'FEATURES.md', 'docs/diagrams/a/b.png', 'study-guide/01-x.md'], 'develop'), light);
assert.deepEqual(scopeOf([...BUMP, 'docs/DEPLOY-LOG.md'], 'develop'), light, 'the version bump after a release, with its deploy log line');
say('documents and a version bump get the light checks');

assert.deepEqual(scopeOf(BUMP, 'main'), all, 'a release pull request always gets everything');
assert.deepEqual(scopeOf(['docs/a.md'], 'main'), all);
assert.deepEqual(scopeOf([], 'develop'), all, 'no file list: never guess');
assert.deepEqual(scopeOf(['docs/a.md', '.github/workflows/ci.yml'], 'develop'), all);
assert.deepEqual(scopeOf(['tools/ci_scope.mjs'], 'develop'), all);
say('a release, an unknown range and a change of CI itself get everything');

for (const file of ['template.yaml', 'starter/template/AGENTS.md', 'student/BACKEND.md', 'tools/night/rules.md', 'docs/tool.py', 'teacher-mcp/package.json', 'something-new/a.txt', 'config/settings.json']) {
  assert.equal(scopeOf(['docs/a.md', file], 'develop').test, 'full', `${file} is not a document`);
}
assert.deepEqual(scopeOf(['lambda/leads.py'], 'develop'), { test: 'full', portal: true, visit: false }, 'the portal browser tests run the real Lambda code');
assert.deepEqual(scopeOf(['lambda/lead_widget.js'], 'develop'), all);
assert.deepEqual(scopeOf(['installer/engine.mjs'], 'develop'), { test: 'full', portal: false, visit: false });
say('code always gets the full suite; the browser jobs only when their code changed');

for (const name of LIGHT_TESTS) assert.ok(existsSync(join(repo, 'tests', name)), `${name} exists`);
const ci = readFileSync(join(repo, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');
const triggers = ci.slice(ci.indexOf('\non:'), ci.indexOf('\npermissions:'));
assert.ok(/\n {2}pull_request:/.test(triggers) && !/\n {2}push:/.test(triggers), 'one run per pull request: a push trigger would run it twice');
say('one CI run per pull request');

assert.deepEqual(
  switchDifferences({ PreviewEnabled: 'false', AiEnabled: 'true', RootDomain: 'a' }, { PreviewEnabled: 'true', AiEnabled: 'true', RootDomain: 'b', NewEnabled: 'false' }),
  [{ name: 'NewEnabled', live: 'missing', dev: 'off' }, { name: 'PreviewEnabled', live: 'off', dev: 'on' }],
);
assert.deepEqual(switchDifferences({ AiEnabled: 'true' }, { AiEnabled: 'true' }), []);
say('only the switches that differ are shown, never another parameter');

console.log('test_release_flow.mjs: all passed');
