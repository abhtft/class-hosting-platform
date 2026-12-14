#!/usr/bin/env node
// ci: everything the GitHub "Deploy to class hosting" workflow does, in one kit file. The workflow itself only installs Node and Python and runs
// this, so a kit update (the weekly pull request, or npm run kit update) can change the steps. GitHub does not let a run's own token change
// workflow files, so steps that live in the workflow would never get updates in a copy made from the template.
//
//   1. the platform check (npm run check)        a failure stops here: nothing is published
//   2. install the frontend's packages           npm ci when there is a package-lock.json, otherwise npm install
//   3. the tests (npm test)                       a failure is shown but does not stop the deploy yet
//   4. the deploy (npm run deploy)                only when PORTAL_TOKEN is set; without it (a template, or a copy before the secret was added)
//                                                 the run ends green with a "Not deployed" notice
//   5. the visit test (npm run check:visit -- --quick)   after the deploy: the home page in a real browser (speed, accessibility, layout).
//                                                 It only warns and never changes the result; its summary shows on the run's page
//
// It runs on a computer too (npm run ci), the same way, without the GitHub notices.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const onGitHub = process.env.GITHUB_ACTIONS === 'true';
const node = process.execPath;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** Runs one step with its output shown as it happens; returns true when it passed. */
function step(title, command, commandArgs, { cwd = root, shell = false } = {}) {
  console.log(onGitHub ? `::group::${title}` : `\n▶ ${title}`);
  const result = spawnSync(command, commandArgs, { cwd, stdio: 'inherit', shell, env: process.env });
  if (onGitHub) console.log('::endgroup::');
  return result.status === 0;
}

const notice = (kind, title, message) => console.log(onGitHub ? `::${kind} title=${title}::${message}` : `${kind === 'error' ? '✖' : 'ℹ'} ${title}: ${message}`);

function main() {
  if (!step('Platform check', node, [join('tools', 'check.mjs')])) {
    notice('error', 'Platform check failed', 'Nothing was published. Open this run, copy the red message above and paste it to your AI assistant.');
    return 1;
  }
  const frontend = join(root, 'frontend');
  if (existsSync(join(frontend, 'package.json'))) {
    const install = existsSync(join(frontend, 'package-lock.json')) ? ['ci'] : ['install'];
    if (!step(`Install frontend packages (npm ${install[0]})`, npm, install, { cwd: frontend, shell: process.platform === 'win32' })) {
      notice('error', 'Install failed', 'The frontend packages could not be installed, so nothing was published.');
      return 1;
    }
  }
  if (existsSync(join(root, 'tools', 'test.mjs')) && !step('Tests (npm test; a failure is shown but does not stop the deploy yet)', node, [join('tools', 'test.mjs')])) {
    notice('warning', 'Tests failed', 'Some tests failed. The site is still deployed for now; fix them soon.');
  }
  let code = 0;
  if (!process.env.PORTAL_TOKEN) {
    notice('notice', 'Not deployed', 'This repository has no PORTAL_TOKEN secret, so nothing was published. That is right for a template. For a real site: Settings > Secrets and variables > Actions > New repository secret, name PORTAL_TOKEN, then push again.');
  } else {
    code = step('Deploy', node, ['portal-deploy.mjs']) ? 0 : 1;
  }
  // the deploy already built the app; without a deploy the visit test builds it. Warn-only: it never changes the result.
  if (code === 0 && existsSync(join(root, 'tools', 'visit.mjs')) && process.env.CLASS_VISIT !== 'off') {
    step('Visit test (how the home page feels to a visitor; warnings only)', node, [join('tools', 'visit.mjs'), '--quick', ...(process.env.PORTAL_TOKEN ? ['--no-build'] : [])]);
  }
  return code;
}

process.exitCode = main();
