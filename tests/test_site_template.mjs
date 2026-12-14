// Site template repos (plans/SITE_TEMPLATE_PLAN.md): a clean kit repo on GitHub with no token, copied once per site with "Use this template".
// 1. deploy.yml: with no PORTAL_TOKEN secret the Deploy step ends green and publishes nothing; with one it runs portal-deploy.mjs.
// 2. kit-update.yml: is in the kit and in "managed", and its pull-request step commits only kit changes (never .kit-backup, never workflow
//    files, which a run's own token may not push), names held-back workflow files, opens one pull request, and does nothing when nothing changed.
// 3. The rules tell the AI about both.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
const bash = (script, cwd, env = {}) => spawnSync('bash', ['-e', '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

// ---- 1. deploy without a token ----
{
  const deploy = join(kit, '.github', 'workflows', 'deploy.yml');
  const script = stepScript(deploy, 'Deploy');
  const site = join(work, 'deploy');
  mkdirSync(site);
  writeFileSync(join(site, 'portal-deploy.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('ran.txt', process.env.PORTAL_TOKEN);\n");
  const none = bash(script, site, { PORTAL_TOKEN: '' });
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /::notice title=Not deployed::.*no PORTAL_TOKEN secret/);
  assert.ok(!existsSync(join(site, 'ran.txt')), 'with no token nothing may be published');
  const withToken = bash(script, site, { PORTAL_TOKEN: 'test-value' });
  assert.equal(withToken.status, 0, withToken.stderr);
  assert.equal(read(join(site, 'ran.txt')), 'test-value', 'with a token the step runs portal-deploy.mjs');
  assert.match(read(deploy), /run: node tools\/check\.mjs/, 'the platform check still runs in a template');
  say('deploy.yml: no PORTAL_TOKEN = a green "Not deployed" notice and nothing published; with one it runs portal-deploy.mjs');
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
  assert.match(text, /run: node tools\/platform\.mjs sync/, 'it uses the kit\'s own sync');
  assert.doesNotMatch(text, /secrets\./, 'it uses no secret');
  say('kit-update.yml: in the kit, managed, weekly + manual, contents/pull-requests write only, no secret');
}
{
  const script = stepScript(update, 'Open a pull request when something changed');
  const bin = join(work, 'bin');
  mkdirSync(bin);
  const ghLog = join(work, 'gh.log');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${ghLog}'\nif [ "$1" = pr ] && [ "$2" = list ]; then echo 0; fi\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: 'x' };

  const remote = join(work, 'remote.git');
  git(work, 'init', '-q', '--bare', '-b', 'main', remote);
  const site = join(work, 'site');
  git(work, 'clone', '-q', remote, site);
  bash(`cp -R '${kit}/.' .`, site);
  git(site, 'add', '-A');
  git(site, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'start');
  git(site, 'push', '-q', 'origin', 'HEAD:main');

  // nothing changed: no branch, no pull request
  let r = bash(script, site, env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /already the same/);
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
