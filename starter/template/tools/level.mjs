#!/usr/bin/env node
// Build levels: how much care a student's app deserves while the AI builds it (LEVELS.md).
//
//   npm run level                              what level this project is at, and what that means
//   npm run level -- table [--editor <id>]     the level table (time, questions, plan, checks) and, for an editor, the model and setting to pick
//   npm run level -- suggest --data --signin   the checklist: say which answers are yes; it suggests a level and the lowest one allowed
//   npm run level -- set <level> --editor <id> choose the level (after the student agreed); starts the clock and BUILD_LOG.md
//   npm run level -- log note "text"           write a line in BUILD_LOG.md (also: question [n], milestone "text")
//   npm run level -- approve plan              record that the student said yes (plan, criteria, demo, signoff)
//   npm run level -- verify [--eval]           run the check and the app's tests (and the AI eval) and record the result
//   npm run level -- review <must-fix count>   record the independent review (write REVIEW.md first)
//   npm run level -- done                      stop the clock and show what the level still needs
//
// The level never lowers the platform's hard rules; it decides how many questions are asked, how much is explored, planned, tested and reviewed,
// and how long the work may take. `npm run check` reads the same state (build-state.json) and warns, or at High and Critical can block, when a
// step the level asks for is missing. This file belongs to the platform kit (refreshed with it); tests import its functions.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const STATE_FILE = 'build-state.json';
export const LIMITS_FILE = '.build-limits.json'; // what the teacher allows (written by the status command; never edited by hand)
export const LOG_FILE = 'BUILD_LOG.md';
export const ORDER = ['low', 'medium', 'high', 'critical'];
export const APPROVALS = ['plan', 'criteria', 'demo', 'signoff'];
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '__pycache__', '.venv', '.kit-backup', '.class-storage', '.class-storage-test']);

export const data = JSON.parse(readFileSync(join(here, 'build-levels.json'), 'utf8'));
const rank = (level) => ORDER.indexOf(level);
const max = (a, b) => (rank(a) >= rank(b) ? a : b);
const now = () => new Date();
const stamp = (d = now()) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

// ---------- state ----------
export const readState = (root) => readJson(join(root, STATE_FILE));
export const writeState = (root, state) => writeFileSync(join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
export const readLimits = (root) => {
  const limits = readJson(join(root, LIMITS_FILE));
  if (!limits || typeof limits !== 'object') return { floor: null, ceiling: null };
  return { floor: ORDER.includes(limits.floor) ? limits.floor : null, ceiling: ORDER.includes(limits.ceiling) ? limits.ceiling : null };
};
/** Build levels are on for a project that has the flag in platform.json (new apps) or that already chose a level (an older app that adopted it). */
export const levelsOn = (root) => readJson(join(root, 'platform.json'))?.buildLevels === true || readState(root) !== null;

// ---------- the checklist ----------
/** answers: { others, data, signin, under18, agent, extras, org } booleans. Returns the suggestion and the lowest level that is allowed. */
export function suggest(answers = {}) {
  const yes = data.checklist.filter((item) => answers[item.id]).map((item) => item.id);
  const score = yes.length;
  let suggested = score === 0 ? 'low' : score <= 2 ? 'medium' : score <= 4 ? 'high' : 'critical';
  let minimum = 'low';
  const reasons = [];
  const need = (level, why) => { if (rank(level) > rank(minimum)) minimum = level; reasons.push(`${why}: at least ${data.levels[level].label}.`); };
  if (answers.data) need('medium', 'It keeps something about visitors');
  if (answers.data && answers.signin) need('high', 'It has sign-in and keeps visitors\' data');
  if (answers.data && answers.under18) need('high', 'It keeps data of people who may be under 18');
  if (answers.agent) need('high', 'An AI decides or does things by itself');
  if (answers.extras && answers.under18) suggested = max(suggested, 'critical');
  suggested = max(suggested, minimum);
  return { score, yes, suggested, minimum, reasons };
}

/** The teacher's limits (and the app's own minimum) applied to a wanted level. Returns { ok, level, why }. */
export function allowed(level, { minimum = 'low', floor = null, ceiling = null } = {}) {
  if (floor && rank(level) < rank(floor)) return { ok: false, why: `Your teacher set ${data.levels[floor].label} as the lowest level for this project.` };
  if (ceiling && rank(level) > rank(ceiling)) return { ok: false, why: `Your teacher set ${data.levels[ceiling].label} as the highest level for this project. Ask your teacher if the app needs more care.` };
  if (rank(level) < rank(minimum)) return { ok: false, why: `This app needs at least ${data.levels[minimum].label}: see the reasons from \`npm run level -- suggest\`.` };
  return { ok: true };
}

// ---------- what to show ----------
const tierOf = (level) => data.levels[level].tier;
export function row(level, editor = 'other') {
  const l = data.levels[level];
  const e = data.editors[editor] ?? data.editors.other;
  return { level, ...l, editor: e.name, where: e.where, suggestion: e.tiers[l.tier] };
}

export function tableText() {
  const lines = ['Build levels: pick how much care your app needs. A higher level takes longer, asks more questions and checks more.', ''];
  for (const id of ORDER) {
    const l = data.levels[id];
    lines.push(`${l.label.toUpperCase()}: ${l.goodFor}`);
    lines.push(`  time: about ${l.minutes} minutes   questions: ${l.questions}`);
    lines.push(`  plan: ${l.plan}`);
    lines.push(`  checks: ${l.tests}`);
    lines.push(`  review: ${l.review}`);
    lines.push('');
  }
  lines.push('The model and setting to pick depend on your editor: npm run level -- table --editor <' + Object.keys(data.editors).join('|') + '>');
  return lines.join('\n');
}

export function editorTableText(editor) {
  const e = data.editors[editor];
  if (!e) return `Unknown editor "${editor}". Use one of: ${Object.keys(data.editors).join(', ')}.`;
  const lines = [`In ${e.name}, choose these (${e.where}):`, ''];
  for (const id of ORDER) {
    const l = data.levels[id];
    const t = e.tiers[l.tier];
    lines.push(`${l.label.toUpperCase()} (about ${l.minutes} minutes): model: ${t.model}; setting: ${t.setting}; mode: ${t.mode}`);
  }
  lines.push('', 'These are suggestions: use what your plan has. A weaker model is fine if you let the AI ask more questions and take smaller steps.');
  return lines.join('\n');
}

export function rowText(level, editor) {
  const r = row(level, editor);
  return [
    `${r.label}: ${r.goodFor}`,
    `  time: about ${r.minutes} minutes (it asks you before going past ${r.overMinutes})`,
    `  questions: ${r.questions}`,
    `  plan: ${r.plan}`,
    `  checks: ${r.tests}`,
    `  review: ${r.review}`,
    `  in ${r.editor} (${r.where}): model: ${r.suggestion.model}; setting: ${r.suggestion.setting}; mode: ${r.suggestion.mode}`,
  ].join('\n');
}

// ---------- reading the project ----------
function walk(dir, test, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, test, out);
    else if (test(entry.name, path)) out.push(path);
  }
  return out;
}

const HELPER = /(^|[\\/])(class_[a-z_]+|feedback|study)\.(py|mjs)$/;
function backendCode(root, backend) {
  const dir = join(root, backend);
  return walk(dir, (name, path) => /\.(py|mjs|js)$/.test(name) && !/[\\/]tests[\\/]/.test(path) && !HELPER.test(path)).map((p) => readFileSync(p, 'utf8'));
}

/** Facts about the project the gates need. */
export function facts(root) {
  const platform = readJson(join(root, 'platform.json')) ?? {};
  const backend = platform.backend || 'backend';
  const frontend = platform.frontend || 'frontend';
  const code = backendCode(root, backend);
  const all = code.join('\n');
  const testFiles = [
    ...walk(join(root, backend, 'tests'), (n) => /^test_.*\.py$|\.test\.m?js$/.test(n)),
    ...walk(join(root, frontend, 'src'), (n) => /\.test\.[jt]sx?$/.test(n)),
  ];
  const evalCases = walk(join(root, 'evals'), (n) => /\.json$/.test(n)).reduce((sum, f) => sum + (readJson(f)?.cases?.length ?? 0), 0);
  const spec = existsSync(join(root, 'SPEC.md')) ? readFileSync(join(root, 'SPEC.md'), 'utf8') : null;
  return {
    usesAi: /\bclass_ai\b|\bfrom class_ai\b|class_ai\.mjs|class_agent|class_quality/.test(all),
    usesAgent: /\bclass_agent\b|class_agent\.mjs/.test(all),
    agentApproval: /needs_approval|needsApproval/.test(all),
    tests: testFiles.length,
    evalCases,
    spec,
  };
}

export function specLevel(spec) {
  const m = spec && /^\s*(?:\*\*)?Level:?(?:\*\*)?:?\s*(low|medium|high|critical)\b/im.exec(spec);
  return m ? m[1].toLowerCase() : null;
}

export function criteriaCount(spec) {
  if (!spec) return 0;
  const lines = spec.split('\n');
  const start = lines.findIndex((line) => /^##\s+Acceptance criteria/i.test(line));
  if (start === -1) return 0;
  let count = 0;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (/^\s*(?:[-*]|\d+[.)])\s+\S/.test(line)) count++;
  }
  return count;
}

// ---------- gates ----------
/**
 * What this project's level still asks for. Returns [{ level: 'warn' | 'error', id, text, fix }]. Empty when the project did not ask for build levels.
 * Medium's checks only ever warn; High and Critical warn too until the platform switches gates.mode to "block" (a kit update does that).
 */
export function evaluateGates(root) {
  if (!levelsOn(root)) return [];
  const out = [];
  const state = readState(root);
  const add = (severity, id, text, fix) => out.push({ level: severity, id, text, fix });
  if (!state || !ORDER.includes(state.level)) {
    add('warn', 'level-not-set', 'No build level has been chosen for this app yet.', 'Ask your AI assistant to run the level questions (LEVELS.md), or run: npm run level -- table');
    return out;
  }
  const level = state.level;
  const hard = data.gates.mode === 'block' ? 'error' : 'warn';
  const strict = rank(level) >= rank('high');
  const sev = (always) => (always ? 'warn' : strict ? hard : 'warn');
  const f = facts(root);
  const needs = (from) => rank(level) >= rank(from);

  if (needs('medium')) {
    const wanted = specLevel(f.spec);
    if (wanted !== level) add(sev(!strict), 'level-spec', f.spec ? `SPEC.md says ${wanted ? `Level: ${data.levels[wanted].label}` : 'nothing about the level'}, but this app is built at ${data.levels[level].label}.` : 'There is no SPEC.md for a Medium or higher app.', `Write a "Level: ${data.levels[level].label}" line in SPEC.md (npm run level -- set ${level} does it).`);
    if (!f.tests) add(sev(!strict), 'level-tests-exist', `${data.levels[level].label} apps have tests, and this app has none.`, 'Add a test for each backend route and form (see the examples in backend/tests/ and frontend/src/*.test.tsx), then run npm test.');
  }
  if (needs('high')) {
    if (criteriaCount(f.spec) < 3) add(sev(false), 'level-criteria', 'SPEC.md needs an "Acceptance criteria" list of at least 3 things you can check.', 'Add a "## Acceptance criteria" section to SPEC.md: each line one thing that must work, written so it can be tested.');
    if (!existsSync(join(root, 'PLAN.md')) || !state.approvals?.plan) add(sev(false), 'level-plan', 'A written plan the student approved (PLAN.md) is missing.', 'Write PLAN.md (steps, files, risks), show it, and after the student says yes run: npm run level -- approve plan');
    const verify = state.verify;
    if (!verify || verify.tests !== 'passed') add(sev(false), 'level-verified', verify ? `The last verify run says tests: ${verify.tests}.` : 'The tests have not been run through the level check yet.', 'Run: npm run level -- verify (it runs the check and npm test and records the result).');
    if (f.usesAi) {
      const minCases = level === 'critical' ? 10 : 3;
      if (f.evalCases < minCases) add(sev(false), 'level-eval-cases', `The AI eval has ${f.evalCases} case(s); ${data.levels[level].label} needs at least ${minCases}.`, 'Add cases to evals/*.json (include some that must refuse). See PATTERNS.md.');
      else if (state.verify?.eval !== 'passed') add(sev(false), 'level-eval', 'The AI eval has not passed in a verify run.', 'Start the backend (npm run dev -- --backend-only) and run: npm run level -- verify --eval');
    }
    if (f.usesAgent && !f.agentApproval) add(sev(false), 'level-agent-approval', 'The app uses an AI agent but nothing asks the person before it saves, sends or deletes.', 'Use needs_approval for each tool that changes something (PATTERNS.md, "Human approval").');
    if (!state.endedAt) add(level === 'critical' ? sev(false) : 'warn', 'level-log-end', 'The build is not marked done (the time and the log are not finished).', 'Run: npm run level -- done');
  }
  if (needs('critical')) {
    if (!existsSync(join(root, 'TASKS.md'))) add(sev(false), 'level-tasks', 'Critical apps keep a TASKS.md checklist and it is missing.', 'Write TASKS.md from the plan and tick items as they are done.');
    if (!existsSync(join(root, 'REVIEW.md')) || !state.review || state.review.mustFix !== 0) add(sev(false), 'level-review', state.review ? `The independent review still has ${state.review.mustFix} "must fix" item(s).` : 'There is no independent review yet.', 'Review the work against SPEC.md in a fresh chat or with a subagent that did not build it ("report gaps that affect correctness, skip style"), write REVIEW.md, fix what must be fixed, then run: npm run level -- review 0');
    if (!state.approvals?.signoff) add(sev(false), 'level-signoff', 'The student has not signed off the finished app.', 'Show the finished app, and after the student says yes run: npm run level -- approve signoff');
  }
  // the clock: a build far past its time is worth saying out loud
  if (state.startedAt && !state.endedAt) {
    const minutes = Math.round((now() - new Date(state.startedAt)) / 60000);
    const over = data.levels[level].overMinutes;
    if (minutes > over && minutes < 60 * 24) add('warn', 'level-over-time', `This ${data.levels[level].label} build has been open for ${minutes} minutes (it was planned for about ${data.levels[level].minutes}).`, 'Tell the student, and ask whether to keep going, to stop here, or to move the rest to a new session (BUILD_LOG.md and TASKS.md keep the place).');
  }
  return out;
}

// ---------- BUILD_LOG.md ----------
function logLine(root, text) {
  const file = join(root, LOG_FILE);
  if (!existsSync(file)) writeFileSync(file, '# Build log\n\nWritten by `npm run level`. One line for each thing that matters; the times are UTC.\n\n');
  appendFileSync(file, `- ${stamp()}  ${text}\n`);
}

// ---------- the commands ----------
function parse(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (['editor', 'root'].includes(key)) flags[key] = argv[++i];
      else flags[key] = true;
    } else rest.push(a);
  }
  return { flags, rest };
}

const answersFrom = (flags) => Object.fromEntries(data.checklist.map((item) => [item.id, Boolean(flags[item.id])]));
const hasAnswers = (flags) => data.checklist.some((item) => flags[item.id]) || Boolean(flags.none);

function setLevel(root, level, flags, say) {
  if (!ORDER.includes(level)) return say(`Choose one of: ${ORDER.join(', ')}. (npm run level -- table shows what each means.)`, 1);
  const editor = flags.editor ?? readState(root)?.editor ?? 'other';
  if (!data.editors[editor]) return say(`Unknown editor "${editor}". Use one of: ${Object.keys(data.editors).join(', ')}.`, 1);
  const state = readState(root) ?? {};
  const found = hasAnswers(flags) ? suggest(answersFrom(flags)).minimum : 'low';
  const minimum = max(found, ORDER.includes(state.minimum) ? state.minimum : 'low');
  const verdict = allowed(level, { minimum, ...readLimits(root) });
  if (!verdict.ok) return say(`Not set: ${verdict.why}`, 1);
  const first = !state.startedAt;
  const next = { ...state, level, editor, minimum, startedAt: state.startedAt ?? now().toISOString(), endedAt: null, questions: state.questions ?? 0, approvals: state.approvals ?? {} };
  writeState(root, next);
  if (state.level !== level || first) logLine(root, `Level ${state.level && state.level !== level ? `changed from ${data.levels[state.level].label} to` : 'set to'} ${data.levels[level].label} (editor: ${data.editors[editor].name}${minimum !== 'low' ? `; lowest allowed: ${data.levels[minimum].label}` : ''})`);
  // keep SPEC.md's Level line in step, so the file the student reads says the same
  const specFile = join(root, 'SPEC.md');
  if (existsSync(specFile)) {
    const spec = readFileSync(specFile, 'utf8');
    const line = `Level: ${data.levels[level].label}`;
    const updated = /^\s*(?:\*\*)?Level:?(?:\*\*)?:?\s*\w+.*$/im.test(spec) ? spec.replace(/^\s*(?:\*\*)?Level:?(?:\*\*)?:?\s*\w+.*$/im, line) : spec.replace(/^(# .*\n)/, `$1\n${line}\n`);
    if (updated !== spec) writeFileSync(specFile, updated);
  }
  return say(`${data.levels[level].label} it is.\n\n${rowText(level, editor)}\n\nNext: ${level === 'low' ? 'build it.' : 'the short interview (INTERVIEW.md), then SPEC.md.'} Log what matters with: npm run level -- log note "..."`, 0);
}

function shell(command, args, root, timeout = 600000) {
  const r = spawnSync(process.execPath, [join(root, 'tools', command), ...args], { cwd: root, encoding: 'utf8', timeout });
  return { status: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function verify(root, flags, say) {
  const state = readState(root);
  if (!state) return say('Choose a level first: npm run level -- set <level>', 1);
  const record = { at: now().toISOString() };
  const lines = [];
  const check = shell('check.mjs', ['--json', '--no-level', '--root', root], root);
  let checkErrors = 0;
  try { checkErrors = JSON.parse(check.text.slice(check.text.indexOf('{'))).errors; } catch { checkErrors = check.status === 0 ? 0 : 1; }
  record.check = checkErrors === 0 ? 'passed' : 'failed';
  lines.push(`check: ${record.check}${checkErrors ? ` (${checkErrors} problem(s): run npm run check)` : ''}`);
  const tests = shell('test.mjs', [], root);
  record.tests = tests.status !== 0 ? 'failed' : /✔/.test(tests.text) ? 'passed' : 'none';
  lines.push(`tests: ${record.tests}${record.tests === 'none' ? ' (no tests ran: add some, see backend/tests/)' : record.tests === 'failed' ? ' (run npm test and read the first failure)' : ''}`);
  if (flags.eval) {
    const ev = shell('eval.mjs', [], root);
    record.eval = ev.status === 0 ? 'passed' : 'failed';
    lines.push(`eval: ${record.eval}${ev.status === 2 ? ' (the backend did not answer: start it with npm run dev -- --backend-only)' : ''}`);
    if (ev.status === 2) record.eval = 'skipped';
  } else lines.push(`eval: not run (add --eval for an AI app; the backend must be running)`);
  writeState(root, { ...state, verify: { ...state.verify, ...record, eval: record.eval ?? state.verify?.eval } });
  logLine(root, `Verify: ${lines.join('; ')}`);
  return say(lines.join('\n'), record.check === 'passed' && record.tests !== 'failed' ? 0 : 1);
}

export function main(argv, root = process.cwd()) {
  const { flags, rest } = parse(argv);
  root = resolve(flags.root ?? root);
  const out = [];
  let code = 0;
  const say = (text, status = 0) => { out.push(text); code = status; return { text: out.join('\n'), code }; };
  const cmd = rest[0] ?? 'show';
  const state = readState(root);

  if (cmd === 'table') return say(flags.editor ? editorTableText(flags.editor) : tableText());
  if (cmd === 'suggest') {
    const s = suggest(answersFrom(flags));
    const lines = [`Checklist: ${s.score} of ${data.checklist.length} are yes${s.yes.length ? ` (${s.yes.join(', ')})` : ''}.`, `Suggested level: ${data.levels[s.suggested].label}.`, `Lowest level allowed for this app: ${data.levels[s.minimum].label}.`, ...s.reasons];
    if (!hasAnswers(flags)) lines.push('(No answers were given. Pass the yes answers as flags: ' + data.checklist.map((i) => `--${i.id}`).join(' ') + ', or --none.)');
    const limits = readLimits(root);
    if (limits.floor || limits.ceiling) lines.push(`Your teacher allows ${limits.floor ? `${data.levels[limits.floor].label} up` : 'any level up'}${limits.ceiling ? ` to ${data.levels[limits.ceiling].label}` : ''}.`);
    return say(lines.join('\n'));
  }
  if (cmd === 'set') return setLevel(root, rest[1], flags, say);
  if (cmd === 'show' || cmd === 'status') {
    if (!state || !ORDER.includes(state.level)) return say(`No level chosen yet.\n\n${tableText()}\n\nPick one with: npm run level -- set <level> --editor <id>`);
    const minutes = Math.max(0, Math.round(((state.endedAt ? new Date(state.endedAt) : now()) - new Date(state.startedAt)) / 60000));
    const limits = readLimits(root);
    return say([`Build level: ${data.levels[state.level].label} (editor: ${data.editors[state.editor]?.name ?? state.editor}${state.minimum && state.minimum !== 'low' ? `; lowest allowed: ${data.levels[state.minimum].label}` : ''})`,
      `Time: ${minutes} minutes so far${state.endedAt ? ' (finished)' : ''}; planned about ${data.levels[state.level].minutes}. Questions asked: ${state.questions ?? 0}.`,
      ...(limits.floor || limits.ceiling ? [`Teacher limits: ${limits.floor ? `from ${data.levels[limits.floor].label}` : 'no lowest'}${limits.ceiling ? `, up to ${data.levels[limits.ceiling].label}` : ''}.`] : []),
      '', rowText(state.level, state.editor)].join('\n'));
  }
  if (!state && ['log', 'approve', 'verify', 'review', 'done'].includes(cmd)) return say('Choose a level first: npm run level -- set <level> (npm run level -- table shows the choices).', 1);

  if (cmd === 'log') {
    const kind = rest[1];
    if (kind === 'question') {
      const n = Math.max(1, Number.parseInt(rest[2], 10) || 1);
      writeState(root, { ...state, questions: (state.questions ?? 0) + n });
      logLine(root, `Asked the student ${n} question${n === 1 ? '' : 's'}`);
      return say(`Logged. Questions so far: ${(state.questions ?? 0) + n}.`);
    }
    if (kind === 'note' || kind === 'milestone') {
      const text = rest.slice(2).join(' ').trim();
      if (!text) return say(`Say what to write: npm run level -- log ${kind} "..."`, 1);
      logLine(root, `${kind === 'milestone' ? 'Milestone: ' : ''}${text.slice(0, 300)}`);
      return say('Logged.');
    }
    return say('Use: log note "text", log milestone "text" or log question [n].', 1);
  }
  if (cmd === 'approve') {
    const what = rest[1];
    if (!APPROVALS.includes(what)) return say(`Say what the student approved: ${APPROVALS.join(', ')}. Only after they said yes.`, 1);
    writeState(root, { ...state, approvals: { ...state.approvals, [what]: now().toISOString() } });
    logLine(root, `The student approved: ${what}`);
    return say(`Recorded: the student approved the ${what}.`);
  }
  if (cmd === 'verify') return verify(root, flags, say);
  if (cmd === 'review') {
    const mustFix = Number.parseInt(rest[1], 10);
    if (!Number.isInteger(mustFix) || mustFix < 0) return say('Say how many "must fix" items the review found: npm run level -- review 0', 1);
    if (!existsSync(join(root, 'REVIEW.md'))) return say('Write REVIEW.md first (what was checked against SPEC.md, what is wrong, and what the evidence is).', 1);
    writeState(root, { ...state, review: { at: now().toISOString(), mustFix } });
    logLine(root, `Independent review recorded: ${mustFix} must-fix item(s)`);
    return say(`Recorded. ${mustFix ? `Fix the ${mustFix} item(s), then run the review again and record: npm run level -- review 0` : 'The review is clean.'}`);
  }
  if (cmd === 'done') {
    const end = now();
    const minutes = Math.round((end - new Date(state.startedAt)) / 60000);
    writeState(root, { ...state, endedAt: end.toISOString(), minutes });
    logLine(root, `Done after ${minutes} minutes (planned about ${data.levels[state.level].minutes}), ${state.questions ?? 0} question(s) asked`);
    const open = evaluateGates(root).filter((g) => g.id !== 'level-over-time');
    return say([`Finished: ${data.levels[state.level].label} build took ${minutes} minutes (planned about ${data.levels[state.level].minutes}).`, ...(open.length ? ['', 'Still open for this level:', ...open.map((g) => `  ${g.level === 'error' ? '✖' : '⚠'} ${g.text}\n      fix: ${g.fix}`)] : ['', 'Everything this level asks for is in place.'])].join('\n'));
  }
  return say(`Unknown command "${cmd}". Use: show, table, suggest, set, log, approve, verify, review, done.`, 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = main(process.argv.slice(2), resolve(here, '..'));
  console.log(result.text);
  process.exitCode = result.code;
}
