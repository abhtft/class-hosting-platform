// Site template repos (plans/SITE_TEMPLATE_PLAN.md): a clean kit repo on GitHub with no token, copied once per site with "Use this template".
// 1. deploy.yml runs tools/ci.mjs (kit 2.21.0): with no PORTAL_TOKEN secret it ends green and publishes nothing; with one it runs portal-deploy.mjs;
//    a failed check stops it; failed tests do not.
// 2. kit-update.yml: is in the kit and in "managed", and its pull-request step commits only kit changes (never .kit-backup, never workflow
//    files, which a run's own token may not push), names held-back workflow files, opens one pull request, and does nothing when nothing changed.
// 3. The rules tell the AI about both.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'site-template-'));
const kit = join(work, 'kit');
buildKit(kit);
const say = (m) => console.log(`  ok  ${m}`);
const read = (p) => readFileSync(p, 'utf8');

/** The `run: |` block of the named step, with the YAML indentation taken off (what GitHub hands to bash). */
function stepScript(workflow, name) {
  const lines = read(workflow).replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, `${workflow} has no step "${name}"`);
  const runAt = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = lines[runAt + 1].match(/^ */)[0].length;
  const body = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() && line.match(/^ */)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}
const bashExe = process.platform === 'win32'
  ? (['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'].find((p) => existsSync(p)) || 'bash')
  : 'bash';
const bash = (script, cwd, env = {}) => spawnSync(bashExe, ['-e', '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

// ---- 1. deploy without a token: the thin deploy.yml runs tools/ci.mjs ----
{
  const deploy = join(kit, '.github', 'workflows', 'deploy.yml');
  assert.match(read(deploy), /run: node tools\/ci\.mjs/, 'the workflow runs the kit\'s own CI script');
  assert.doesNotMatch(read(deploy), /portal-deploy\.mjs|npm ci|tools\/check\.mjs/, 'the steps live in tools/ci.mjs, which a kit update can change (a workflow file it cannot)');
  assert.match(read(deploy), /PORTAL_TOKEN: \$\{\{ secrets\.PORTAL_TOKEN \}\}/);
  const site = join(work, 'deploy');
  mkdirSync(join(site, 'tools'), { recursive: true });
  writeFileSync(join(site, 'tools', 'ci.mjs'), read(join(kit, 'tools', 'ci.mjs')));
  writeFileSync(join(site, 'tools', 'check.mjs'), "if (process.env.FAIL_CHECK) process.exit(1);\n");
  writeFileSync(join(site, 'tools', 'test.mjs'), 'process.exit(1);\n'); // failing tests must not stop the deploy (yet)
  writeFileSync(join(site, 'portal-deploy.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('ran.txt', process.env.PORTAL_TOKEN);\n");
  const ci = (env) => spawnSync(process.execPath, [join('tools', 'ci.mjs')], { cwd: site, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true', ...env } });
  const none = ci({ PORTAL_TOKEN: '' });
  assert.equal(none.status, 0, none.stderr + none.stdout);
  assert.match(none.stdout, /::notice title=Not deployed::.*no PORTAL_TOKEN secret/);
  assert.match(none.stdout, /::warning title=Tests failed::/, 'failed tests are shown');
  assert.ok(!existsSync(join(site, 'ran.txt')), 'with no token nothing may be published');
  const withToken = ci({ PORTAL_TOKEN: 'test-value' });
  assert.equal(withToken.status, 0, withToken.stderr + withToken.stdout);
  assert.equal(read(join(site, 'ran.txt')), 'test-value', 'with a token it runs portal-deploy.mjs');
  writeFileSync(join(site, 'ran.txt'), '');
  const broken = ci({ PORTAL_TOKEN: 'test-value', FAIL_CHECK: '1' });
  assert.equal(broken.status, 1, 'a failed platform check fails the run');
  assert.match(broken.stdout, /::error title=Platform check failed::/);
  assert.equal(read(join(site, 'ran.txt')), '', 'after a failed check nothing is published');
  say('deploy.yml only runs tools/ci.mjs: no PORTAL_TOKEN = a green "Not deployed" notice; with one it deploys; a failed check stops it, failed tests do not');
}

// ---- 2. kit-update.yml ----
const update = join(kit, '.github', 'workflows', 'kit-update.yml');
{
  assert.ok(existsSync(update), 'the kit has .github/workflows/kit-update.yml');
  const managed = JSON.parse(read(join(kit, 'platform.json'))).managed;
  assert.ok(managed.includes('.github/workflows/kit-update.yml'), 'kit-update.yml is a managed kit file, so sync brings it to older projects');
  const text = read(update);
  assert.match(text, /schedule:\n\s+- cron: '30 3 \* \* 1'/, 'runs every Monday');
  assert.match(text, /workflow_dispatch:/, 'and from the Actions tab');
  assert.match(text, /contents: write\n\s+pull-requests: write/, 'with only the permissions it needs');
  assert.match(text, /run: node tools\/platform\.mjs update --force --notes "\$RUNNER_TEMP\/kit-notes\.md" \$\{KIT_VERSION:\+--to "\$KIT_VERSION"\}/, 'it takes the newest released kit (or the typed version) with the kit\'s own update, and passes its change notes on');
  assert.match(text, /inputs:\n\s+version:/, '"Run workflow" has a version box (empty = the newest release)');
  assert.match(text, /KIT_VERSION: \$\{\{ inputs\.version \}\}/, 'the typed version goes through an environment variable, never straight into the shell');
  assert.match(text, /KIT_PIN: \$\{\{ vars\.KIT_PIN \}\}/, 'a repository variable KIT_PIN keeps a site on one kit line');
  assert.match(text, /What is new in kit \$version/, 'the pull request carries the release\'s change notes');
  assert.doesNotMatch(text, /secrets\./, 'it uses no secret');
  say('kit-update.yml: in the kit, managed, weekly + manual, contents/pull-requests write only, no secret');
}
{
  const script = stepScript(update, 'Open a pull request when something changed');
  const bin = join(work, 'bin');
  mkdirSync(bin);
  const ghLog = join(work, 'gh.log');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${ghLog.replace(/\\/g, '/')}'\nif [ "$1" = pr ] && [ "$2" = list ]; then echo 0; fi\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { PATH: `${bin}${delimiter}${process.env.PATH}`, GH_TOKEN: 'x' };

  const remote = join(work, 'remote.git');
  git(work, 'init', '-q', '--bare', '-b', 'main', remote);
  const site = join(work, 'site');
  git(work, 'clone', '-q', remote, site);
  cpSync(kit, site, { recursive: true });
  git(site, 'add', '-A');
  git(site, '-c', 'user.name=t', '-c', 'user.email=tester', 'commit', '-q', '-m', 'start');
  git(site, 'push', '-q', 'origin', 'HEAD:main');

  // nothing changed: no branch, no pull request
  let r = bash(script, site, env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /already your teacher's newest released kit/);
  assert.ok(!existsSync(ghLog), 'no pull request when nothing changed');

  // what a sync does: a kit file, a workflow file and the backup folder change
  writeFileSync(join(site, 'AGENTS.md'), `${read(join(site, 'AGENTS.md'))}\nnew rule\n`);
  writeFileSync(join(site, '.github', 'workflows', 'deploy.yml'), `${read(join(site, '.github', 'workflows', 'deploy.yml'))}# changed\n`);
  mkdirSync(join(site, '.kit-backup', 'x'), { recursive: true });
  writeFileSync(join(site, '.kit-backup', 'x', 'AGENTS.md'), 'old');
  r = bash(script, site, env);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const version = JSON.parse(read(join(kit, 'platform.json'))).kitVersion;
  const changed = git(remote, 'diff', '--name-only', 'main', `kit-update/${version}`).trim().split('\n');
  assert.deepEqual(changed, ['AGENTS.md'], 'the pull request branch holds only the kit change');
  const log = read(ghLog);
  assert.ok(log.includes(`pr create --head kit-update/${version} --title Update kit to ${version}`), `one pull request "Update kit to ${version}": ${log}`);
  assert.match(log, /Not included.*\.github\/workflows\/deploy\.yml/s, 'the held-back workflow file is named');
  say('kit-update.yml: one pull request with only kit changes (no .kit-backup, no workflow files, which it names); nothing when nothing changed');
}

// ---- 3. the rules ----
{
  const rules = read(join(kit, 'AGENTS.md'));
  assert.match(rules, /\*\*Use this template\*\*/);
  assert.match(rules, /Never add a token to the template itself/);
  assert.match(rules, /kit-update\.yml/);
  assert.match(rules, /"Not deployed"/);
  say('the rules explain template copies, where the token goes, and the Update kit pull request');
}
