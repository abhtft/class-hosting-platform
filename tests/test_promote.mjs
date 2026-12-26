// Unit tests for tools/promote.mjs (version parsing, CHANGELOG promotion/unreleased prep, 4-file + spec-facts updates, dry-run).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addUnreleasedChangelog,
  applyVersionFiles,
  checksState,
  computeKitHash,
  nextMinorDev,
  parseArgs,
  promoteChangelog,
  stripDev,
  updateSpecFactsVersion,
} from '../tools/promote.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (m) => console.log(`  ok  ${m}`);

assert.equal(stripDev('2.22.0-dev'), '2.22.0');
assert.throws(() => stripDev('2.22.0'), /-dev version/);
assert.equal(nextMinorDev('2.22.0'), '2.23.0-dev');
assert.deepEqual(parseArgs(['2.22.0', '--next', '2.22.1-dev', '--dry-run']), {
  version: '2.22.0',
  flags: { next: '2.22.1-dev', 'dry-run': true },
});
say('version helpers and CLI flag parsing');

const check = (name, conclusion) => ({ name, conclusion });
assert.equal(checksState([]), 'pending', 'no checks registered yet');
assert.equal(checksState([check('scope', 'SUCCESS'), check('CodeQL', 'SUCCESS')]), 'pending', 'the test job has not appeared yet: never merge');
assert.equal(checksState([check('scope', 'SUCCESS'), check('test', '')]), 'pending');
assert.equal(checksState([check('test', 'SUCCESS'), check('portal', 'SKIPPED')]), 'passed');
assert.equal(checksState([check('test', 'SKIPPED')]), 'pending', 'a skipped test is not a pass');
assert.equal(checksState([check('test', 'SUCCESS'), check('portal', 'FAILURE')]), 'failed');
say('a release merges only after its test job really passed');

const withNotes = '# Changelog\n\n## Unreleased (2.22.0-dev)\n\n- Added feature A\n\n## 2.21.0\n\n- Old\n';
const promoted = promoteChangelog(withNotes, '2.22.0');
assert.match(promoted, /^## 2\.22\.0\n\n- Added feature A/m);
assert.ok(!promoted.includes('Unreleased'));

const emptyNotes = '# Changelog\n\n## Unreleased (2.22.0-dev)\n\n## 2.21.0\n\n- Old\n';
assert.match(promoteChangelog(emptyNotes, '2.22.0'), /^## 2\.22\.0\n\nRelease 2\.22\.0\./m);

const withNext = addUnreleasedChangelog(promoted, '2.22.0', '2.23.0-dev');
assert.match(withNext, /^## Unreleased \(2\.23\.0-dev\)\n\n## 2\.22\.0/m);
assert.equal(addUnreleasedChangelog(withNext, '2.22.0', '2.23.0-dev'), withNext, 'idempotent unreleased prep');
say('CHANGELOG promotion and next -dev section prep');

const specSample = 'Intro\n```json spec-facts\n{\n  "kitVersion": "2.22.0-dev",\n  "mcpPackage": { "version": "2.22.0-dev" }\n}\n```\n';
const specUpdated = updateSpecFactsVersion(specSample, '2.22.0');
assert.ok(specUpdated.includes('"kitVersion": "2.22.0"'));
assert.ok(specUpdated.includes('"mcpPackage": { "version": "2.22.0" }'));
say('spec-facts version updater');

const work = mkdtempSync(join(tmpdir(), 'promote-test-'));
try {
  mkdirSync(join(work, 'teacher-mcp'), { recursive: true });
  mkdirSync(join(work, 'starter', 'mcp'), { recursive: true });
  mkdirSync(join(work, 'starter', 'template'), { recursive: true });
  mkdirSync(join(work, 'docs'), { recursive: true });
  mkdirSync(join(work, 'tests'), { recursive: true });
  writeFileSync(join(work, 'VERSION'), '2.22.0-dev\n');
  writeFileSync(join(work, 'teacher-mcp', 'package.json'), JSON.stringify({ name: 't', version: '2.22.0-dev' }, null, 2));
  writeFileSync(join(work, 'starter', 'mcp', 'package.json'), JSON.stringify({ name: 'm', version: '2.22.0-dev' }, null, 2));
  writeFileSync(join(work, 'starter', 'template', 'platform.json'), JSON.stringify({ kit: 'k', kitVersion: '2.22.0-dev' }, null, 2));
  writeFileSync(join(work, 'docs', 'TECHNICAL_SPECIFICATION.md'), specSample);
  writeFileSync(join(work, 'tests', 'kit-versions.json'), JSON.stringify({ '2.21.0': 'abc', '2.22.0-dev': 'def' }, null, 2));
  writeFileSync(join(work, 'CHANGELOG.md'), withNotes);

  applyVersionFiles(work, { version: '2.22.0', contentHash: 'hash222', mode: 'release' });
  assert.equal(readFileSync(join(work, 'VERSION'), 'utf8'), '2.22.0\n');
  assert.equal(JSON.parse(readFileSync(join(work, 'teacher-mcp', 'package.json'), 'utf8')).version, '2.22.0');
  assert.equal(JSON.parse(readFileSync(join(work, 'starter', 'mcp', 'package.json'), 'utf8')).version, '2.22.0');
  assert.equal(JSON.parse(readFileSync(join(work, 'starter', 'template', 'platform.json'), 'utf8')).kitVersion, '2.22.0');
  assert.equal(JSON.parse(readFileSync(join(work, 'tests', 'kit-versions.json'), 'utf8'))['2.22.0'], 'hash222');
  assert.equal(JSON.parse(readFileSync(join(work, 'tests', 'kit-versions.json'), 'utf8'))['2.21.0'], 'abc');

  applyVersionFiles(work, { version: '2.23.0-dev', contentHash: 'hash222', mode: 'dev', releasedVersion: '2.22.0' });
  assert.equal(readFileSync(join(work, 'VERSION'), 'utf8'), '2.23.0-dev\n');
  assert.equal(JSON.parse(readFileSync(join(work, 'tests', 'kit-versions.json'), 'utf8'))['2.23.0-dev'], 'hash222');
  assert.match(readFileSync(join(work, 'CHANGELOG.md'), 'utf8'), /^## Unreleased \(2\.23\.0-dev\)/m);
  say('applyVersionFiles updates all manifests, kit-versions.json, spec-facts, and CHANGELOG');
} finally {
  rmSync(work, { recursive: true, force: true });
}

const currentHash = computeKitHash(repo);
const recorded = JSON.parse(readFileSync(join(repo, 'tests', 'kit-versions.json'), 'utf8'));
const currentVer = readFileSync(join(repo, 'VERSION'), 'utf8').trim();
assert.equal(currentHash, recorded[currentVer], 'computeKitHash matches recorded hash for current VERSION');

if (currentVer.endsWith('-dev')) {
  const expectedRelease = stripDev(currentVer);
  const dryOut = execFileSync(process.execPath, [join(repo, 'tools', 'promote.mjs'), '--dry-run'], { cwd: repo, encoding: 'utf8' });
  assert.ok(dryOut.includes(`[dry-run] Release: ${currentVer} -> ${expectedRelease}`));
  assert.ok(dryOut.includes(`[dry-run] Next develop version: ${nextMinorDev(expectedRelease)}`));
} else {
  const dryOut = execFileSync(process.execPath, [join(repo, 'tools', 'promote.mjs'), '--finish', currentVer, '--dry-run'], { cwd: repo, encoding: 'utf8' });
  assert.ok(dryOut.includes(`[dry-run] Would tag v${currentVer}`));
}
assert.throws(
  () => execFileSync(process.execPath, [join(repo, 'tools', 'promote.mjs'), 'bad-version', '--dry-run'], { cwd: repo, encoding: 'utf8', stdio: 'pipe' }),
  /Release version must be X\.Y\.Z/,
);
say('real repo computeKitHash and --dry-run CLI');

console.log('test_promote.mjs: all passed');
