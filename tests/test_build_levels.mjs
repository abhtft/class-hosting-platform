// Build levels (docs/future ... plans/CRITICALITY_LEVELS_PLAN.md, docs/BUILD_LEVELS.md): the level table and checklist, `npm run level`, the gates that
// `npm run check` reads, the live-eval caps, and the guides the AI editors read. Runs on a freshly built kit; no AWS, no network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (m) => console.log(`  ok  ${m}`);
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'build-levels-'));

const level = (kit, ...args) => {
  const r = spawnSync(process.execPath, [join('tools', 'level.mjs'), ...args], { cwd: kit, encoding: 'utf8' });
  return { status: r.status, text: `${r.stdout}${r.stderr}` };
};
const check = (kit) => {
  const r = spawnSync(process.execPath, [join('tools', 'check.mjs'), '--json'], { cwd: kit, encoding: 'utf8' });
  const data = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  return { status: r.status, results: data.results, errors: data.errors };
};
const levelResults = (kit) => check(kit).results.filter((x) => x.id.startsWith('level-'));
const ids = (list) => list.map((x) => x.id).sort();
const read = (kit, rel) => readFileSync(join(kit, rel), 'utf8');
const readJson = (kit, rel) => JSON.parse(read(kit, rel));
const write = (kit, rel, text) => { mkdirSync(dirname(join(kit, rel)), { recursive: true }); writeFileSync(join(kit, rel), text); };
const fresh = (name) => { const kit = join(work, name); buildKit(kit); return kit; };

try {
  const mod = await import(pathToFileURL(join(repo, 'starter', 'template', 'tools', 'level.mjs')).href);
  const { data, suggest, allowed, criteriaCount, specLevel, ORDER } = mod;

  // ---- the data ----
  assert.deepEqual(ORDER, ['low', 'medium', 'high', 'critical']);
  assert.deepEqual(Object.keys(data.levels), ORDER);
  const minutes = ORDER.map((id) => data.levels[id].minutes);
  assert.deepEqual(minutes, [10, 30, 90, 180], 'the time targets are the owner\'s: about 10 minutes for Low up to about 3 hours for Critical');
  assert.deepEqual(ORDER.map((id) => data.levels[id].effort), ['low', 'medium', 'high', 'xhigh'], 'never max');
  for (const id of ORDER) assert.ok(data.levels[id].overMinutes >= data.levels[id].minutes);
  for (const [editorId, editor] of Object.entries(data.editors)) {
    for (const tier of ['fast', 'balanced', 'strong', 'strongest']) {
      for (const field of ['model', 'setting', 'mode']) assert.ok(editor.tiers[tier]?.[field], `${editorId} ${tier} has a ${field}`);
    }
  }
  for (const editor of ['antigravity', 'cursor', 'claude-code', 'copilot', 'gemini-cli', 'other']) assert.ok(data.editors[editor], `${editor} has suggestions`);
  assert.equal(data.checklist.length, 7);
  assert.equal(data.gates.mode, 'warn', 'one term of warnings first (decision CL-D3)');
  say('the table: four levels with the owner\'s time targets, effort low/medium/high/xhigh (never max), and a model, setting and mode for every editor and tier');

  // ---- the checklist ----
  assert.deepEqual([suggest({}).suggested, suggest({}).minimum], ['low', 'low']);
  assert.deepEqual([suggest({ others: true }).suggested, suggest({ others: true }).minimum], ['medium', 'low']);
  assert.equal(suggest({ data: true }).minimum, 'medium');
  assert.equal(suggest({ data: true, signin: true }).minimum, 'high');
  assert.equal(suggest({ data: true, under18: true }).minimum, 'high');
  assert.equal(suggest({ agent: true }).minimum, 'high');
  assert.equal(suggest({ extras: true, under18: true }).suggested, 'critical', 'e-mail or an extra with under-18 users is Critical');
  assert.equal(suggest(Object.fromEntries(data.checklist.map((i) => [i.id, true]))).suggested, 'critical');
  assert.equal(suggest({ others: true, data: true, signin: true }).suggested, 'high');
  assert.equal(suggest({ data: true }).suggested, 'medium', 'the suggestion is never below the minimum');
  assert.ok(suggest({ data: true, signin: true }).reasons.length >= 2, 'it says why');
  say('the checklist: no yes = Low; visitors\' data = at least Medium; sign-in with data, under-18 with data, or an agent = at least High; 5 yes or an extra with under-18 = Critical');

  // ---- who may choose what ----
  assert.equal(allowed('medium', { minimum: 'medium' }).ok, true);
  assert.equal(allowed('low', { minimum: 'medium' }).ok, false);
  assert.match(allowed('low', { minimum: 'medium' }).why, /at least Medium/);
  assert.equal(allowed('critical', { ceiling: 'high' }).ok, false);
  assert.match(allowed('critical', { ceiling: 'high' }).why, /High as the highest level/);
  assert.equal(allowed('low', { floor: 'medium' }).ok, false);
  assert.equal(allowed('high', { floor: 'medium', ceiling: 'high' }).ok, true);
  say('a level is refused below the app\'s minimum or the teacher\'s floor and above the teacher\'s ceiling, with the reason in words');

  // ---- spec parsing ----
  assert.equal(specLevel('# App\n\nLevel: High   (written by x)\n'), 'high');
  assert.equal(specLevel('# App\n\n**Level:** Critical\n'), 'critical');
  assert.equal(specLevel('# App\n\nNo level here\n'), null);
  assert.equal(criteriaCount('# A\n## Acceptance criteria\n- one\n- two\n3. three\n\n## Look\n- not counted\n'), 3);
  assert.equal(criteriaCount('# A\n## Look\n- x\n'), 0);
  say('SPEC.md: the Level line and the acceptance criteria are read correctly (bullets and numbers, stopping at the next section)');

  // ---- a fresh kit ----
  const kit = fresh('kit');
  const platform = readJson(kit, 'platform.json');
  assert.equal(platform.buildLevels, true);
  assert.ok(platform.managed.includes('LEVELS.md') && platform.managed.includes('tools/'), 'the guide and the tool follow the teacher\'s kit');
  assert.ok(platform.managedScripts.includes('level'));
  assert.equal(readJson(kit, 'package.json').scripts.level, 'node tools/level.mjs');
  for (const file of ['LEVELS.md', 'tools/level.mjs', 'tools/build-levels.json']) assert.ok(existsSync(join(kit, file)), `${file} is in the kit`);
  for (const file of ['AGENTS.md', 'GEMINI.md', '.cursor/rules/class-platform.mdc', '.github/copilot-instructions.md', '.windsurfrules', '.claude/skills/class-platform/SKILL.md']) {
    const text = read(kit, file);
    assert.match(text, /Build level/);
    assert.match(text, /LEVELS\.md/);
    assert.match(text, /npm run level/);
  }
  assert.match(read(kit, 'INTERVIEW.md'), /First: the build level/);
  assert.match(read(kit, 'INTERVIEW.md'), /Acceptance criteria/);
  assert.match(read(kit, 'PROMPTS.md'), /Choose how much care/);
  assert.match(read(kit, '.gitignore'), /\.build-limits\.json/);
  say('a fresh kit has LEVELS.md, tools/level.mjs, the data, the npm script, and every editor\'s rules file points to the level questions');

  let shown = level(kit);
  assert.equal(shown.status, 0);
  assert.match(shown.text, /No level chosen yet/);
  assert.match(shown.text, /LOW:[\s\S]*MEDIUM:[\s\S]*HIGH:[\s\S]*CRITICAL:/);
  const rowText = level(kit, 'table', '--editor', 'antigravity').text;
  assert.match(rowText, /Antigravity/);
  assert.match(rowText, /Plan mode first/);
  assert.equal(level(kit, 'table', '--editor', 'nope').text.includes('Unknown editor'), true);
  const suggested = level(kit, 'suggest', '--data', '--signin');
  assert.match(suggested.text, /Suggested level: High/);
  assert.match(suggested.text, /Lowest level allowed for this app: High/);
  assert.match(level(kit, 'suggest').text, /No answers were given/);
  assert.deepEqual(ids(levelResults(kit)), ['level-not-set']);
  assert.equal(check(kit).results.find((x) => x.id === 'level-not-set').level, 'warn', 'a new app is nudged, never blocked');
  assert.equal(check(kit).status, 0);
  say('npm run level shows the table, the editor row and the checklist; a new app with no level gets one warning from the check, never an error');

  // ---- set ----
  let r = level(kit, 'set', 'extreme');
  assert.equal(r.status, 1);
  assert.match(r.text, /Choose one of/);
  r = level(kit, 'set', 'low', '--data', '--signin', '--editor', 'cursor');
  assert.equal(r.status, 1, 'below the lowest level the checklist allows');
  assert.match(r.text, /at least High/);
  assert.equal(existsSync(join(kit, 'build-state.json')), false, 'nothing is written when it refuses');
  write(kit, '.build-limits.json', JSON.stringify({ floor: 'medium', ceiling: 'high' }));
  r = level(kit, 'set', 'critical', '--editor', 'cursor');
  assert.equal(r.status, 1);
  assert.match(r.text, /Your teacher set High as the highest/);
  r = level(kit, 'set', 'low', '--editor', 'cursor');
  assert.equal(r.status, 1);
  assert.match(r.text, /Your teacher set Medium as the lowest/);
  rmSync(join(kit, '.build-limits.json'));
  write(kit, 'SPEC.md', '# Booking app\n\nFor: my class\n');
  r = level(kit, 'set', 'high', '--data', '--signin', '--editor', 'cursor');
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /High it is/);
  assert.match(r.text, /Cursor/);
  assert.match(r.text, /Plan mode first, then Agent/);
  const state = readJson(kit, 'build-state.json');
  assert.equal(state.level, 'high');
  assert.equal(state.editor, 'cursor');
  assert.equal(state.minimum, 'high', 'the lowest allowed level is remembered');
  assert.ok(state.startedAt && state.endedAt === null);
  assert.match(read(kit, 'SPEC.md'), /^Level: High$/m);
  assert.match(read(kit, 'BUILD_LOG.md'), /Level set to High \(editor: Cursor; lowest allowed: High\)/);
  r = level(kit, 'set', 'medium', '--editor', 'cursor');
  assert.equal(r.status, 1, 'the remembered minimum holds on a later set');
  r = level(kit, 'set', 'critical', '--editor', 'cursor');
  assert.equal(r.status, 0);
  assert.match(read(kit, 'SPEC.md'), /^Level: Critical$/m);
  assert.equal(read(kit, 'SPEC.md').match(/^Level:/gm).length, 1, 'one Level line, updated in place');
  assert.match(read(kit, 'BUILD_LOG.md'), /changed from High to Critical/);
  assert.equal(level(kit, 'set', 'high', '--editor', 'toaster').status, 1);
  say('set: refuses a level below the minimum or outside the teacher\'s limits and writes nothing; otherwise it writes build-state.json, the Level line in SPEC.md and BUILD_LOG.md, and remembers the minimum');

  // ---- log, approve, done ----
  assert.equal(level(kit, 'log', 'question', '3').status, 0);
  assert.equal(level(kit, 'log', 'note', 'chose a shared table').status, 0);
  assert.equal(level(kit, 'log', 'milestone', 'booking page works').status, 0);
  assert.equal(level(kit, 'log', 'note').status, 1);
  assert.equal(level(kit, 'approve', 'lunch').status, 1);
  assert.equal(level(kit, 'approve', 'plan').status, 0);
  const afterLog = readJson(kit, 'build-state.json');
  assert.equal(afterLog.questions, 3);
  assert.ok(afterLog.approvals.plan);
  assert.match(read(kit, 'BUILD_LOG.md'), /Milestone: booking page works/);
  assert.match(read(kit, 'BUILD_LOG.md'), /The student approved: plan/);
  assert.match(level(kit).text, /Build level: Critical \(editor: Cursor; lowest allowed: High\)/);
  assert.match(level(kit).text, /Questions asked: 3/);
  say('log, approve and show keep the clock, the question count, the approvals and BUILD_LOG.md');

  // ---- the gates, step by step (warn mode) ----
  let results = levelResults(kit);
  for (const id of ['level-criteria', 'level-plan', 'level-verified', 'level-review', 'level-signoff', 'level-tasks', 'level-log-end']) assert.ok(results.some((x) => x.id === id), `Critical asks for ${id}: ${ids(results).join(', ')}`);
  assert.ok(results.every((x) => x.level === 'warn'), 'warn mode: nothing blocks yet');
  assert.equal(check(kit).status, 0, 'the check passes in warn mode');
  write(kit, 'PLAN.md', '# Plan\n');
  write(kit, 'TASKS.md', '# Tasks\n- [ ] one\n');
  edit(kit, 'SPEC.md', (t) => `${t}\n## Acceptance criteria\n- a visitor can book a slot\n- a slot cannot be booked twice\n- the owner sees the list\n`);
  results = levelResults(kit);
  assert.ok(!results.some((x) => x.id === 'level-plan' || x.id === 'level-criteria' || x.id === 'level-tasks'));
  assert.ok(results.some((x) => x.id === 'level-verified'));
  say('the gates tick off one by one as the plan, the criteria and the tasks appear');

  // verify really runs the check and the tests of the starter
  r = level(kit, 'verify');
  assert.match(r.text, /check: passed/);
  const verified = readJson(kit, 'build-state.json').verify;
  assert.equal(verified.check, 'passed');
  assert.ok(['passed', 'none'].includes(verified.tests), `tests: ${verified.tests}`);
  assert.match(read(kit, 'BUILD_LOG.md'), /Verify: check: passed/);
  say(`verify ran the check and the starter's tests (tests: ${verified.tests}) and recorded it`);
  // make the rest of the state explicit so the test does not depend on the computer having Python
  write(kit, 'evals/critical.json', JSON.stringify({ endpoint: '/study', field: 'question', cases: Array.from({ length: 8 }, (_, n) => ({ id: `k${n}`, input: `q${n}` })) }));
  const forced = readJson(kit, 'build-state.json');
  writeFileSync(join(kit, 'build-state.json'), JSON.stringify({ ...forced, verify: { ...forced.verify, tests: 'passed', eval: 'passed' } }, null, 2));
  results = levelResults(kit);
  assert.ok(!results.some((x) => x.id === 'level-verified' || x.id === 'level-eval' || x.id === 'level-eval-cases'), ids(results).join(','));
  assert.ok(results.some((x) => x.id === 'level-review'));
  assert.equal(level(kit, 'review', '0').status, 1, 'REVIEW.md is needed first');
  write(kit, 'REVIEW.md', '# Review\nNothing must be fixed.\n');
  assert.equal(level(kit, 'review', '2').status, 0);
  assert.ok(levelResults(kit).some((x) => x.id === 'level-review' && /2 "must fix"/.test(x.text)));
  assert.equal(level(kit, 'review', '0').status, 0);
  assert.equal(level(kit, 'review', 'x').status, 1);
  level(kit, 'approve', 'signoff');
  r = level(kit, 'done');
  assert.equal(r.status, 0);
  assert.match(r.text, /Finished: Critical build took \d+ minutes/);
  assert.match(r.text, /Everything this level asks for is in place/);
  assert.deepEqual(ids(levelResults(kit)), ['level-ok']);
  assert.match(check(kit).results.find((x) => x.id === 'level-ok').text, /everything it asks for is in place/);
  assert.match(read(kit, 'BUILD_LOG.md'), /Done after \d+ minutes/);
  say('Critical: verify, the independent review (REVIEW.md and a must-fix count), the student\'s sign-off and done clear every gate, and the check says so');

  // ---- an AI app at High needs eval cases; an agent needs approval ----
  const ai = fresh('ai');
  write(ai, 'SPEC.md', '# Quiz\n');
  level(ai, 'set', 'high', '--editor', 'claude-code');
  writeFileSync(join(ai, 'build-state.json'), JSON.stringify({ ...readJson(ai, 'build-state.json'), verify: { tests: 'passed' }, approvals: { plan: 'x' } }));
  write(ai, 'PLAN.md', '# Plan\n');
  edit(ai, 'SPEC.md', (t) => `${t}\n## Acceptance criteria\n- a\n- b\n- c\n`);
  results = levelResults(ai);
  const starterCases = JSON.parse(read(ai, 'evals/study.json')).cases.length;
  assert.equal(results.some((x) => x.id === 'level-eval-cases'), starterCases < 3, `the starter has ${starterCases} eval case(s)`);
  write(ai, 'evals/more.json', JSON.stringify({ endpoint: '/study', field: 'question', cases: [1, 2, 3].map((n) => ({ id: `c${n}`, input: `q${n}` })) }));
  results = levelResults(ai);
  assert.ok(!results.some((x) => x.id === 'level-eval-cases'));
  assert.ok(results.some((x) => x.id === 'level-eval'), 'enough cases, but the eval has not passed yet');
  writeFileSync(join(ai, 'build-state.json'), JSON.stringify({ ...readJson(ai, 'build-state.json'), verify: { tests: 'passed', eval: 'passed' } }));
  assert.ok(!levelResults(ai).some((x) => x.id === 'level-eval'));
  write(ai, 'backend/agent_demo.py', 'import class_agent\nagent = class_agent.Agent(tools=[])\n');
  assert.ok(levelResults(ai).some((x) => x.id === 'level-agent-approval'));
  write(ai, 'backend/agent_demo.py', 'import class_agent\nagent = class_agent.Agent(tools=[{"needs_approval": True}])\n');
  assert.ok(!levelResults(ai).some((x) => x.id === 'level-agent-approval'));
  say('High: an AI app needs enough eval cases that passed, and an agent must ask a person before it acts');

  // ---- Low and Medium ask for little ----
  const low = fresh('low');
  level(low, 'set', 'low', '--editor', 'other');
  assert.deepEqual(ids(levelResults(low)), ['level-ok'], 'Low asks for nothing beyond the check');
  const med = fresh('medium');
  level(med, 'set', 'medium', '--editor', 'copilot');
  write(med, 'SPEC.md', '# App\n\nLevel: Medium\n');
  assert.ok(!levelResults(med).some((x) => x.id === 'level-criteria' || x.id === 'level-plan' || x.id === 'level-review'));
  assert.ok(levelResults(med).every((x) => x.level === 'warn' || x.level === 'ok'));
  say('Low asks for nothing extra; Medium only warns about tests');

  // ---- the gate mode: block turns the strict gates into errors, never Medium ----
  const blocking = fresh('blocking');
  edit(blocking, 'tools/build-levels.json', (t) => t.replace('"mode": "warn"', '"mode": "block"'));
  level(blocking, 'set', 'high', '--editor', 'claude-code');
  let c = check(blocking);
  assert.equal(c.status, 1, 'High stops a deploy when its steps are missing and the platform says block');
  assert.ok(c.results.some((x) => x.id === 'level-criteria' && x.level === 'error'));
  assert.ok(c.results.some((x) => x.id === 'level-log-end' && x.level === 'warn'), 'finishing the log is only ever a warning at High');
  const blockingMed = fresh('blocking-medium');
  edit(blockingMed, 'tools/build-levels.json', (t) => t.replace('"mode": "warn"', '"mode": "block"'));
  level(blockingMed, 'set', 'medium', '--editor', 'claude-code');
  assert.equal(check(blockingMed).status, 0, 'Medium never blocks');
  c = spawnSync(process.execPath, [join('tools', 'check.mjs'), '--no-level'], { cwd: blocking, encoding: 'utf8' });
  assert.equal(c.status, 0, 'verify runs the check without the level gates, so it cannot wait for itself');
  say('with gates.mode = block High and Critical stop a deploy and Medium still only warns; --no-level leaves the gates out for verify');

  // ---- older apps are untouched ----
  const old = fresh('old');
  edit(old, 'platform.json', (t) => t.replace('"buildLevels": true,', ''));
  assert.deepEqual(levelResults(old), [], 'an app that never asked for levels sees nothing new');
  assert.equal(check(old).status, 0);
  level(old, 'set', 'medium', '--editor', 'cursor');
  assert.ok(levelResults(old).length > 0, 'but choosing a level turns the gates on');
  say('an older app without the flag sees no new check until it chooses a level');

  // ---- the clock ----
  const slow = fresh('slow');
  level(slow, 'set', 'low', '--editor', 'cursor');
  const s = readJson(slow, 'build-state.json');
  writeFileSync(join(slow, 'build-state.json'), JSON.stringify({ ...s, startedAt: new Date(Date.now() - 50 * 60000).toISOString() }));
  const over = levelResults(slow).find((x) => x.id === 'level-over-time');
  assert.ok(over, 'a Low build open for 50 minutes is far past its time');
  assert.match(over.fix, /ask/i);
  say('a build past its time gets a warning that tells the AI to stop and ask');

  // ---- live eval: only High and Critical, with a cap ----
  const live = fresh('live');
  write(live, 'evals/study.json', JSON.stringify({ endpoint: '/study', field: 'question', cases: Array.from({ length: 8 }, (_, n) => ({ id: `c${n}`, input: `q${n}`, contains: ['x'] })) }));
  const evalRun = (kit, url) => spawnSync(process.execPath, [join('tools', 'eval.mjs'), '--url', url], { cwd: kit, encoding: 'utf8' });
  let e = evalRun(live, 'https://nobody.invalid/api');
  assert.match(e.stdout + e.stderr, /Could not reach/, 'no level chosen: unchanged behaviour');
  level(live, 'set', 'medium', '--editor', 'cursor');
  e = evalRun(live, 'https://nobody.invalid/api');
  assert.equal(e.status, 2);
  assert.match(e.stderr, /only High and Critical/);
  level(live, 'set', 'high', '--editor', 'cursor');
  e = evalRun(live, 'https://nobody.invalid/api');
  assert.match(e.stdout, /first 5 of 8 cases/);
  level(live, 'set', 'critical', '--editor', 'cursor');
  e = evalRun(live, 'https://nobody.invalid/api');
  assert.doesNotMatch(e.stdout, /first \d+ of/, '8 cases are under the Critical cap of 20');
  level(live, 'set', 'medium', '--editor', 'cursor');
  e = evalRun(live, 'http://127.0.0.1:1/api');
  assert.doesNotMatch(e.stderr, /only High and Critical/, 'against your own computer nothing is spent and nothing is limited');
  say('npm run eval against the live site is refused below High and capped at 5 (High) and 20 (Critical) cases; against the computer it is unchanged');

  // ---- the status line ----
  process.env.PORTAL_DEPLOY_NO_MAIN = '1';
  const { buildLevelLine } = await import(`${pathToFileURL(join(repo, 'student', 'portal-deploy.mjs')).href}?levelline`);
  assert.match(buildLevelLine(kit), /^Build level: Critical \(\d+ minutes?, finished\)/);
  assert.match(buildLevelLine(fresh('status')), /not chosen yet/);
  const oldDir = fresh('status-old');
  edit(oldDir, 'platform.json', (t) => t.replace('"buildLevels": true,', ''));
  assert.equal(buildLevelLine(oldDir), null);
  say('the status command prints one build level line, and nothing for an older project');

  // ---- the teacher's limits reach the kit, and the deploy reports the level ----
  const deploy = await import(`${pathToFileURL(join(repo, 'student', 'portal-deploy.mjs')).href}?levelline`);
  const limitsDir = fresh('limits');
  assert.equal(deploy.saveBuildLimits({ build_levels: { floor: 'medium', ceiling: 'high' } }, limitsDir), true);
  assert.deepEqual(JSON.parse(read(limitsDir, '.build-limits.json')), { floor: 'medium', ceiling: 'high' });
  assert.equal(level(limitsDir, 'set', 'critical', '--editor', 'cursor').status, 1, 'above the teacher\'s highest level is refused');
  assert.equal(level(limitsDir, 'set', 'low', '--editor', 'cursor').status, 1, 'below the teacher\'s lowest level is refused');
  assert.equal(level(limitsDir, 'set', 'high', '--editor', 'cursor').status, 0);
  assert.equal(deploy.saveBuildLimits({ build_levels: { floor: 'x' } }, limitsDir), false, 'a reply without limits writes nothing');
  assert.equal(deploy.saveBuildLimits({}, limitsDir), false);
  const oldProject = fresh('limits-old');
  edit(oldProject, 'platform.json', (t) => t.replace('"buildLevels": true,', ''));
  assert.equal(deploy.saveBuildLimits({ build_levels: { floor: 'low', ceiling: 'high' } }, oldProject), false, 'a project that never uses build levels gets no file');
  const { createServer } = await import('node:http');
  const seen = [];
  const server = createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"recorded":true}'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const { spawn } = await import('node:child_process');
  const runReport = (dir, url) => new Promise((resolve) => {
    const child = spawn('node', ['--input-type=module', '-e', `process.env.PORTAL_DEPLOY_NO_MAIN='1'; const m = await import(${JSON.stringify(pathToFileURL(join(repo, 'student', 'portal-deploy.mjs')).href)}); console.log(await m.reportBuildLevel('sess123', ${JSON.stringify(dir)}));`], { env: { ...process.env, PORTAL_URL: url } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.on('close', () => resolve(out));
  });
  const reported = await runReport(limitsDir, `http://127.0.0.1:${port}`);
  server.close();
  assert.match(reported, /true/);
  assert.equal(seen[0].url, '/api/student/build-level');
  assert.equal(seen[0].auth, 'Bearer sess123');
  assert.equal(seen[0].body.level, 'high');
  assert.equal(seen[0].body.editor, 'cursor');
  assert.match(await runReport(oldProject, 'http://127.0.0.1:1'), /false/, 'no build-state.json, nothing reported, no failure');
  say('the teacher\'s limits are written to .build-limits.json and honoured; a deploy reports the level (best effort, never fails)');

  // ---- the guide says what the tool does ----
  const guide = read(kit, 'LEVELS.md');
  for (const word of ['Step 1', 'Step 2', 'Step 3', 'Step 4', 'Step 5', 'Low (about 10 minutes)', 'Medium (about 30 minutes)', 'High (about 90 minutes)', 'Critical (up to 3 hours)', 'PLAN.md', 'TASKS.md', 'REVIEW.md', 'independent review', 'never lowers']) {
    assert.ok(guide.toLowerCase().includes(word.toLowerCase()), `LEVELS.md mentions ${word}`);
  }
  for (const editor of ['Antigravity', 'Cursor', 'Claude Code', 'Copilot', 'Gemini CLI']) assert.ok(guide.includes(editor), `LEVELS.md offers ${editor}`);
  for (const command of ['table', 'suggest', 'set', 'log', 'approve', 'verify', 'review', 'done']) assert.ok(new RegExp(`npm run level -- ${command}`).test(guide), `LEVELS.md documents ${command}`);
  assert.doesNotMatch(guide, /effortLevel|settings\.json/, 'the guide never tells the AI to change editor settings');
  say('LEVELS.md walks through the five start steps, each level\'s profile, the files, the review and every command, and never touches an editor\'s settings');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('test_build_levels.mjs: all passed');

function edit(kit, rel, change) {
  const file = join(kit, rel);
  writeFileSync(file, change(readFileSync(file, 'utf8')));
}
