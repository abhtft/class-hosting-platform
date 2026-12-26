// Unit tests for tools/night.mjs: the sheet (CSV) parsing, which rows run, the claude command, the run's environment,
// the status block, limits, the stop time, flags, config and the dry run text. Nothing here runs claude, git or the network; the only program started is node.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildBrief,
  buildClaudeArgs,
  buildEnv,
  buildSettings,
  classifyLimit,
  commandFor,
  dryRunText,
  hasWorkLeft,
  loadConfig,
  MODELS,
  parseArgs,
  parseCsv,
  parseResult,
  parseStatus,
  quoteForCmd,
  readRows,
  readSheet,
  REPO_DEFAULTS,
  rowsFromTable,
  run,
  selectRows,
  stopTime,
} from '../tools/night.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (m) => console.log(`  ok  ${m}`);

// ---------- CSV ----------
assert.deepEqual(parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
assert.deepEqual(parseCsv('\uFEFFa,"b, c","say ""hi"""\r\n1,"two\nlines",3'), [['a', 'b, c', 'say "hi"'], ['1', 'two\nlines', '3']]);
assert.deepEqual(parseCsv('a,b\n,,\n\n1,2'), [['a', 'b'], ['1', '2']], 'blank lines are dropped');
assert.deepEqual(parseCsv('a,\n'), [['a', '']]);
say('CSV: quotes, commas and line breaks inside cells, BOM, CRLF, blank lines');

// ---------- the sheet ----------
const HEAD = 'Order,Model,Effort,Repo,Label,Feature,State,Plan,Next for Ani';
const sheet = (...lines) => rowsFromTable(parseCsv([HEAD, ...lines].join('\n')));
const [dated] = rowsFromTable(parseCsv(`Date,${HEAD}\n24 Dec 2026,,Opus 5.6,high,platform,F-a,A,Planned,docs/plans/F-a.md,`));
assert.deepEqual([dated.model, dated.effort, dated.label], ['opus 5.6', 'high', 'F-a'], 'a Date column in front does not shift the others');
const rows = sheet(
  ',,,platform,F-idle,Not picked,Planned,,',
  '2,Sonnet,medium,platform,F-b,"Second, with a comma",Planned,,',
  '1,opus,high,,F-a,First,Planned,docs/plans/F-a.md,',
  ',,high,platform,F-effort-only,Model is missing,Planned,,',
  '3,gpt,low,platform,F-bad-model,x,Planned,,',
  'two,haiku,low,platform,F-bad-order,x,Planned,,',
  '4,haiku,huge,platform,F-bad-effort,x,Planned,,',
  '5,haiku,low,platform,,no label,Planned,,',
  '6,sonnet,low,studio,F-s,Studio row,Planned,docs/S-PLAN.md,',
  '7,sonnet,low,nowhere,F-r,x,Planned,,',
  '8,haiku,low,platform,F-up,x,Planned,../outside.md,',
  '1,opus,high,platform,F-a,again,Planned,,',
  ',haiku,low,platform,F-no-order,Order is optional,,,',
  '9,haiku,,platform,F-model-only,Effort is missing,Planned,,',
  '9,,,platform,F-order-only,Order alone changes nothing,Planned,,',
  '1,sonnet,medium,platform,F-done,Built already,Released v3.1.0,,',
);
assert.equal(rows.length, 16);
assert.equal(rows[1].model, 'sonnet', 'Model is read case-insensitively');
assert.equal(rows[1].gist, 'Second, with a comma');
assert.equal(rows[2].repo, 'platform', 'blank Repo means platform');
assert.equal(rows[1].plan, 'docs/plans/F-b.md', 'blank Plan means docs/plans/<Label>.md');
assert.equal(rows[1].line, 3, 'line is the sheet row number');
assert.throws(() => rowsFromTable(parseCsv('a,b\n1,2')), /Order, Model, Effort and Label/);
const shuffled = rowsFromTable(parseCsv('Note: fill Order and Model\nLabel,Model,Order,Effort\nF-x,Haiku,1,'));
assert.equal(shuffled[0].label, 'F-x');
assert.equal(shuffled[0].order, '1');
say('sheet rows: header found by name in any order, defaults for Repo and Plan');

const repos = loadConfig(JSON.stringify({ repos: { studio: { dir: '/tmp/studio' } } })).repos;
const { selected, skipped } = selectRows(rows, { repos });
assert.deepEqual(selected.map((r) => r.label), ['F-a', 'F-b', 'F-s', 'F-no-order'], 'numbered rows first, then the rest; Model and Effort both needed');
const why = Object.fromEntries(skipped.map((r) => [r.label || `line ${r.line}`, r.why]));
assert.match(why['F-bad-model'], /not Opus 5\.6, Sonnet 5\.6 or Haiku 5\.5/);
for (const [cell, id] of [['Opus 5.6', 'claude-opus-5-6'], ['Sonnet 5.6', 'claude-sonnet-5-6'], ['Haiku 5.5', 'claude-haiku-5-5']]) {
  const [row] = selectRows(rowsFromTable(parseCsv(`${HEAD}\n,${cell},low,platform,F-pick,x,,,\n`)), { repos: { platform: { dir: 'D:/x' } } }).selected;
  assert.equal(MODELS[row.model], id, `the dropdown value ${cell}`);
}
assert.match(why['F-bad-order'], /whole number/);
assert.match(why['F-bad-effort'], /not low, medium, high, xhigh or max/);
assert.match(why['line 9'], /Label is blank/);
assert.match(why['F-r'], /Repo "nowhere"/);
assert.match(why['F-up'], /inside the repo/);
assert.match(skipped.find((r) => r.gist === 'again').why, /picked twice/);
assert.ok(!skipped.some((r) => r.label === 'F-idle' || r.label === 'F-order-only'), 'tracked rows are not reported');
assert.match(why['F-effort-only'], /Model is blank/);
assert.match(why['F-model-only'], /Effort is blank/);
assert.match(why['F-done'], /nothing is left to build/);
for (const s of ['', 'Planned', 'In progress (approved 6 Dec)', 'K1 to K6 live; K7 to K13 planned', 'Phases 1 and 2 live; 3 to 5 not started']) assert.ok(hasWorkLeft(s), s);
for (const s of ['Released v3.1.0', 'Merged (develop, for 3.2.0)', 'Deployed (Studio 3.1.0)', 'PR open', 'Live (6 Dec)']) assert.ok(!hasWorkLeft(s), s);
const noStudio = selectRows(rows, { repos: loadConfig('').repos });
assert.ok(!noStudio.selected.some((r) => r.label === 'F-s'));
assert.match(noStudio.skipped.find((r) => r.label === 'F-s').why, /studio folder is not set/);
const only = selectRows(rows, { repos, only: 'F-b' });
assert.deepEqual(only.selected.map((r) => r.label), ['F-b']);
assert.ok(only.skipped.some((r) => r.label === 'F-a' && r.why === '--only F-b'));
const urgent = rowsFromTable(parseCsv([`${HEAD},Priority,Who`,
  ',haiku,low,platform,F-low,x,Planned,,,Low,User', ',haiku,low,platform,F-none,x,Planned,,,,', ',haiku,low,platform,F-high-1,x,Planned,,,High,Client',
  ',haiku,low,platform,F-critical,x,Planned,,,CRITICAL,Visitor', ',haiku,low,platform,F-high-2,x,Planned,,,High,Client', '7,haiku,low,platform,F-numbered,x,Planned,,,Low,Internal',
  ',haiku,low,platform,F-medium,x,Planned,,,Medium,Owner/Admin'].join('\n')));
assert.deepEqual(selectRows(urgent, { repos }).selected.map((r) => r.label), ['F-numbered', 'F-critical', 'F-high-1', 'F-high-2', 'F-medium', 'F-low', 'F-none'],
  'Order wins, then Critical, High, Medium, Low, then blank; equal rows keep the sheet order');
const alone = buildBrief(rows[2], 'RULES', repos.platform);
const chained = buildBrief(rows[2], 'RULES', repos.platform, 'claude/F-z-night-2026-12-26');
assert.match(alone, /starts from origin\/develop/);
assert.match(chained, /starts from claude\/F-z-night-2026-12-26, tonight's feature before this one/);
assert.equal(parseArgs([]).maxRows, Infinity, 'no cap: every picked row runs');
assert.match(dryRunText({ selected: [], skipped: [], repos, flags: parseArgs([]) }), /Every picked row, one after another/);
say('order: Order, then Priority, then the sheet; each feature starts from the one before; no cap');
say('row selection: Model and Effort both needed, Order optional, finished rows skipped, bad values and duplicates reported, --only');

// ---------- config and reading the sheet ----------
const def = loadConfig('');
assert.deepEqual(def.sheets, []);
assert.equal(def.repos.platform.dir, resolve(repo), 'the platform defaults to this checkout');
assert.equal(def.repos.platform.base, 'develop');
assert.equal(def.repos.studio.dir, '');
assert.equal(def.repos.studio.base, 'develop');
const cfg = loadConfig(JSON.stringify({ sheetCsvUrl: 'https://example.test/x.csv', repos: { studio: { dir: 'some/where', test: 'npm test' }, extra: { dir: '/x' } } }));
assert.deepEqual(cfg.sheets, ['https://example.test/x.csv'], 'one link still works');
assert.equal(cfg.repos.studio.test, 'npm test');
assert.equal(cfg.repos.studio.base, 'develop', 'unset keys keep their defaults');
assert.equal(cfg.repos.studio.dir, resolve('some/where'));
assert.equal(cfg.repos.extra.base, 'main');
assert.equal(REPO_DEFAULTS.studio.dir, '', 'defaults are not changed by loadConfig');
const example = JSON.parse(readFileSync(join(repo, 'tools', 'night', 'night.config.example.json'), 'utf8'));
assert.equal(loadConfig(JSON.stringify(example)).sheets.length, 2, 'one link per tab');
assert.ok(example.repos.platform && example.repos.studio, 'the example config has every key');

await assert.rejects(readSheet(''), /No sheet/);
await assert.rejects(readRows([]), /No sheet/);
await assert.rejects(readSheet('http://example.test/x.csv'), /https/);
const fakeFetch = (status, body) => async () => ({ ok: status === 200, status, text: async () => body });
assert.equal(await readSheet('https://example.test/x.csv', { fetchImpl: fakeFetch(200, `${HEAD}\n`) }), `${HEAD}\n`);
await assert.rejects(readSheet('https://example.test/x.csv', { fetchImpl: fakeFetch(404, '') }), /answered 404/);
await assert.rejects(readSheet('https://example.test/x.csv', { fetchImpl: fakeFetch(200, '<!DOCTYPE html><html>') }), /web page, not CSV/);
const tmp = mkdtempSync(join(tmpdir(), 'night-'));
try {
  const f = join(tmp, 'rows.csv');
  writeFileSync(f, `${HEAD}\n1,haiku,,,F-a,x,,,\n`);
  const g = join(tmp, 'studio.csv');
  writeFileSync(g, `${HEAD}\n,haiku,low,studio,F-z,x,,,\n`);
  assert.deepEqual((await readRows([f, g])).map((r) => `${r.repo}:${r.label}`), ['platform:F-a', 'studio:F-z'], 'both tabs are read');
  assert.equal(sheet(...(await readSheet(f)).split('\n').slice(1).filter(Boolean))[0].label, 'F-a');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
say('config merged over defaults; the sheet from an https link (CSV only) or a local file');

// ---------- one run ----------
const a = selected[0];
const args = buildClaudeArgs(a, { settingsFile: 's.json', briefFile: 'b.md' });
const val = (flag) => args[args.indexOf(flag) + 1];
assert.equal(args[0], '-p');
assert.equal(val('--model'), 'opus');
assert.equal(val('--effort'), 'high');
assert.equal(val('--permission-mode'), 'acceptEdits');
assert.equal(val('--permission-prompts'), 'none');
assert.equal(val('--settings'), 's.json');
assert.equal(val('--append-system-prompt-file'), 'b.md');
assert.equal(val('--output-format'), 'json');
assert.ok(args.includes('--strict-mcp-config'));
assert.ok(!args.some((x) => /dangerously|bypassPermissions/.test(x)), 'never skips permission checks');
assert.equal(buildClaudeArgs(selected[1], {})[buildClaudeArgs(selected[1], {}).indexOf('--effort') + 1], 'medium');

const env = buildEnv({ PATH: 'p', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_EFFORT_LEVEL: 'max' });
assert.equal(env.PATH, 'p');
assert.equal(env.ANTHROPIC_API_KEY, undefined, 'an API key is not used unless asked');
assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
assert.equal(env.CLAUDE_CODE_EFFORT_LEVEL, undefined, 'the sheet decides the effort');
assert.equal(env.CLAUDE_CODE_RETRY_WATCHDOG, '1');
assert.equal(buildEnv({ ANTHROPIC_API_KEY: 'k' }, { useApiKey: true }).ANTHROPIC_API_KEY, 'k');

const settings = buildSettings();
for (const d of ['Bash(git push*)', 'Bash(gh *)', 'Bash(aws *)', 'Bash(npm install*)', 'WebFetch']) assert.ok(settings.permissions.deny.includes(d), d);
assert.ok(!settings.permissions.allow.some((x) => /push|aws|install/.test(x)));

const rules = readFileSync(join(repo, 'tools', 'night', 'rules.md'), 'utf8');
for (const k of ['STATUS:', 'CHECKPOINT:', 'SUMMARY:', 'QUESTIONS:', 'Do not push']) assert.ok(rules.includes(k), k);
const brief = buildBrief(selected[2], rules, repos.studio);
assert.ok(brief.startsWith(rules.trim()));
assert.match(brief, /Feature label: F-s/);
assert.match(brief, /everything in the plan that is still unbuilt/);
assert.match(brief, /How to test/);
assert.match(brief, /origin\/develop/);
assert.match(brief, /Plan: docs\/S-PLAN\.md/);
assert.match(brief, /`npm run check`/);
say('claude command, environment (no API key, no effort override), tool lists, brief');

// ---------- results ----------
assert.deepEqual(parseStatus('Done.\nSTATUS: built\nCHECKPOINT: CP2\nSUMMARY: Added the 404 page.\nQUESTIONS: none'), {
  status: 'built', checkpoint: 'CP2', summary: 'Added the 404 page.', questions: '',
});
const st = parseStatus('STATUS: stopped (open decision)\nCHECKPOINT: CP1\nSUMMARY: x\nQUESTIONS:\n1. Which colour?\n2. Which font?');
assert.equal(st.status, 'stopped');
assert.match(st.questions, /Which colour\?\n2\. Which font\?/);
assert.equal(parseStatus('no block').status, 'unknown');
assert.equal(classifyLimit("You've hit your weekly limit"), 'weekly');
assert.equal(classifyLimit("You've hit your Opus limit"), 'opus');
assert.equal(classifyLimit("You've hit your Sonnet limit"), 'sonnet');
assert.equal(classifyLimit("You've hit your session limit · resets 3am"), 'session');
assert.equal(classifyLimit('some other error'), null);
assert.deepEqual(parseResult('{"result":"ok","is_error":false}'), { result: 'ok', is_error: false });
assert.deepEqual(parseResult('warning line\n{"result":"x"}'), { result: 'x' });
assert.equal(parseResult('not json'), null);
say('status block, usage limits, Claude Code JSON result');

// ---------- time and flags ----------
const start = new Date(2026, 11, 17, 23, 55);
const until = stopTime(start, '06:00');
assert.equal(until.getDate(), 18);
assert.equal(until.getHours(), 6);
assert.equal(stopTime(new Date(2026, 11, 17, 1, 0), '06:00').getDate(), 17);
assert.throws(() => stopTime(start, '6am'), /HH:MM/);
const f = parseArgs(['--dry-run', '--only', 'F-a', '--max-rows', '2', '--stop-at', '05:30', '--sheet', 'x.csv', '--dir', 'd']);
assert.deepEqual([f.dryRun, f.only, f.maxRows, f.stopAt, f.sheet, f.dir, f.useApiKey], [true, 'F-a', 2, '05:30', 'x.csv', 'd', false]);
assert.throws(() => parseArgs(['--max-rows', '0']), /whole number/);
assert.throws(() => parseArgs(['--bogus']), /Unknown option/);
assert.throws(() => parseArgs(['--only']), /needs a value/);
say('stop time after midnight, flags');

// ---------- dry run ----------
const text = dryRunText({ selected, skipped, repos, flags: { maxRows: 2, stopAt: '06:00' }, planExists: (r) => r.label !== 'F-b' });
assert.match(text, /^Night plan \(dry run\)/);
assert.match(text, /1\. F-a \(platform\) on opus, effort high/);
assert.match(text, /docs\/plans\/F-b\.md \(NOT FOUND on develop/);
assert.match(text, /3\. F-s \(studio\) on sonnet.*over the row cap/);
assert.match(text, /Not run: F-bad-model: Model "gpt"/);
assert.match(dryRunText({ selected: [], skipped: [], repos, flags: { maxRows: 4, stopAt: '06:00' } }), /nothing would run/);
say('dry run text');

// ---------- the repo wiring ----------
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
assert.equal(pkg.scripts.night, 'node tools/night.mjs');
assert.ok(readFileSync(join(repo, 'docs', 'NIGHT_RUNS.md'), 'utf8').includes('npm run night -- --dry-run'));
say('npm run night and the guide');

// ---------- text from the sheet or a run can't become a command ----------
const nasty = 'x" & echo INJECTED & "';
assert.deepEqual(commandFor('gh', ['--title', nasty], true), { args: ['--title', nasty], shell: false }, 'gh gets no shell on Windows');
assert.equal(commandFor('git', ['status'], true).shell, false);
assert.deepEqual(commandFor('npm', ['ci'], true), { args: ['"ci"'], shell: true });
assert.deepEqual(commandFor('npm', ['ci'], false), { args: ['ci'], shell: false });
assert.equal(quoteForCmd('C:\\night\\'), '"C:\\night\\\\"');
for (const bad of [nasty, '%PATH%', 'a\nb']) assert.throws(() => quoteForCmd(bad), /safely/);
const echoed = run('node', ['-e', 'process.stdout.write(process.argv[1])', nasty]);
assert.equal(echoed.out, nasty, 'the argument arrives whole and nothing else runs');
say('command arguments: no shell for git and gh, cmd.exe arguments refuse quotes and %');

console.log('night: all checks passed');
