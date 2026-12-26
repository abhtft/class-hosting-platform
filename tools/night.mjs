#!/usr/bin/env node
/**
 * Night runs: build the features Ani picked in the night sheet with Claude Code, one at a time, while the laptop is free.
 *
 *   npm run night -- --dry-run          # read the sheet, show which rows would run and the exact command; changes nothing
 *   npm run night                       # run every picked row: numbered ones first, then by Priority, then in sheet order
 *   npm run night -- --only F-error-pages --max-rows 1   # one row, for a watched first run
 *   npm run night -- --sheet rows.csv --dry-run          # read a downloaded CSV in place of the published link
 *
 * The sheet: a Google Sheet ("Night runs") published to the web as CSV, one link per tab. It tracks all work; its columns are
 *   Date | Order | Model | Effort | Repo | Label | Feature | State | Plan | Next for Ani | Priority | Who
 *   - A row runs when Model (dropdown: Opus 5.6, Sonnet 5.6, Haiku 5.5) and Effort (low, medium, high, xhigh, max) are both filled.
 *   - Order (1, 2, 3...) is optional: numbered rows go first. The rest go by Priority (Critical, High, Medium, Low), then in sheet order.
 *   - A row whose State says nothing is left to build (Released, Deployed, PR open...) is skipped and reported.
 *   - Repo is platform or studio (blank means platform). Plan is the plan's path in that repo,
 *     blank means docs/plans/<Label>.md.
 *
 * Settings live outside the repo in <night folder>/night.config.json (example: tools/night/night.config.example.json):
 * the sheet's published CSV link and where each repo is on this laptop. The night folder is ../night beside this repo,
 * or --dir, or NIGHT_DIR.
 *
 * Rows run one after another, and each one is built on top of the last one that finished well in the same repo, so the night's pull requests do not
 * collide. For each row: a fresh worktree on a new branch, one headless Claude Code run that builds
 * what is still unbuilt of the whole plan, the repo's tests, a push of that one branch and a draft PR to the base
 * branch. Nothing is pushed to the base branch and nothing is merged. Guide: docs/NIGHT_RUNS.md.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..');
const isWin = process.platform === 'win32';

/** What the sheet's Model cell may say (lower-cased) and what `claude --model` then gets. The first three are the sheet's dropdown. */
export const MODELS = {
  'opus 5.6': 'claude-opus-5-6',
  'sonnet 5.6': 'claude-sonnet-5-6',
  'haiku 5.5': 'claude-haiku-5-5',
  opus: 'opus',
  sonnet: 'sonnet',
  haiku: 'haiku',
};
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const PRIORITIES = ['critical', 'high', 'medium', 'low']; // most urgent first; a blank or unknown one goes last
export const DEFAULTS = {
  maxRows: Infinity, // rows per night: every picked row, unless --max-rows says otherwise
  stopAt: '06:00', // no new row starts after this local time
  maxTurns: 80, // per row
  maxUsd: 6, // per row; Claude Code's own estimate, a size guard on a plan login
  maxMinutes: 90, // per row, then the run is stopped
  testMinutes: 30,
  limitWaitMs: 2 * 60 * 60 * 1000, // wait up to 2 hours for a session limit to reset
};

/** The repos a row can name. `dir` is filled from night.config.json; the platform defaults to this checkout. */
export const REPO_DEFAULTS = {
  platform: { dir: REPO, base: 'develop', test: 'node tests/run.mjs' },
  studio: { dir: '', base: 'develop', test: 'npm run check' },
};

// Tools a night run may use. Anything else is denied, because nobody is there to answer a prompt.
export const ALLOW = [
  'Read', 'Edit', 'Write', 'Glob', 'Grep', 'TodoWrite',
  'Bash(node *)', 'Bash(python *)', 'Bash(python3 *)', 'Bash(npm test*)', 'Bash(npm run *)',
  'Bash(git add *)', 'Bash(git commit *)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git show*)',
  'Bash(ls *)', 'Bash(cat *)', 'Bash(grep *)',
];
export const DENY = [
  'Bash(git push*)', 'Bash(git checkout*)', 'Bash(git switch*)', 'Bash(git reset*)', 'Bash(git rebase*)', 'Bash(git merge*)',
  'Bash(git worktree*)', 'Bash(git branch*)', 'Bash(git remote*)', 'Bash(gh *)', 'Bash(aws *)', 'Bash(sam *)',
  'Bash(npm install*)', 'Bash(npm i *)', 'Bash(npm ci*)', 'Bash(npx *)', 'Bash(pip *)', 'Bash(curl *)', 'Bash(rm -rf*)',
  'WebFetch', 'WebSearch',
];

// ---------- the sheet ----------

/** Parse CSV text (RFC 4180: quoted cells may hold commas, quotes written "" and line breaks) into rows of cells. */
export function parseCsv(text) {
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const norm = (h) => String(h).trim().toLowerCase().replace(/[^a-z]+/g, ' ').trim();

/** Turn the sheet's rows into feature rows. The header row is the first with Order, Model, Effort and Label. */
export function rowsFromTable(table) {
  const start = table.findIndex((r) => {
    const h = r.map(norm);
    return ['order', 'model', 'effort', 'label'].every((k) => h.includes(k));
  });
  if (start < 0) throw new Error('The night sheet has no header row with Order, Model, Effort and Label columns.');
  const header = table[start].map(norm);
  const rows = [];
  for (let i = start + 1; i < table.length; i++) {
    const cells = table[i];
    const get = (name) => {
      const c = header.indexOf(name);
      return c >= 0 ? String(cells[c] ?? '').trim() : '';
    };
    const label = get('label');
    rows.push({
      line: i + 1, // the sheet's row number
      order: get('order'),
      priority: get('priority').toLowerCase(),
      model: get('model').toLowerCase(),
      effort: get('effort').toLowerCase(),
      repo: (get('repo') || 'platform').toLowerCase(),
      label,
      gist: get('feature'),
      state: get('state'),
      plan: get('plan') || (label ? planPath(label) : ''),
    });
  }
  return rows;
}

/** Does the State leave something to build? Finished rows keep their Model and Effort, so they must not run again. */
export const hasWorkLeft = (state) => !state || /\b(planned|in progress|building|not started)\b/i.test(state);

/** The rows to run tonight. Model and Effort together are the only switch; a row with just one of them is reported. */
export function selectRows(rows, { only, repos = REPO_DEFAULTS } = {}) {
  const selected = [];
  const skipped = [];
  const seen = new Set();
  for (const r of rows) {
    if (!r.model && !r.effort) continue; // only tracked: the normal case
    const why = [];
    if (!r.label) why.push('Label is blank');
    else if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(r.label)) why.push(`Label "${r.label}" has characters a branch name can't take`);
    if (r.order && (!/^\d+$/.test(r.order) || Number(r.order) < 1)) why.push(`Order "${r.order}" is not a whole number from 1`);
    if (!r.model) why.push('Model is blank');
    else if (!Object.hasOwn(MODELS, r.model)) why.push(`Model "${r.model}" is not Opus 5.6, Sonnet 5.6 or Haiku 5.5`);
    if (!r.effort) why.push('Effort is blank');
    else if (!EFFORTS.includes(r.effort)) why.push(`Effort "${r.effort}" is not low, medium, high, xhigh or max`);
    if (!hasWorkLeft(r.state)) why.push(`State "${r.state}" says nothing is left to build`);
    if (!repos[r.repo]) why.push(`Repo "${r.repo}" is not ${Object.keys(repos).join(' or ')}`);
    else if (!repos[r.repo].dir) why.push(`the ${r.repo} folder is not set in night.config.json`);
    if (/(^|[\\/])\.\.([\\/]|$)/.test(r.plan) || isAbsolute(r.plan)) why.push(`Plan "${r.plan}" must be a path inside the repo`);
    const key = `${r.repo}:${r.label}`;
    if (r.label && seen.has(key)) why.push('the same label is picked twice');
    if (why.length) skipped.push({ ...r, why: why.join('; ') });
    else {
      seen.add(key);
      selected.push(r);
    }
  }
  const rank = (r) => (r.order ? Number(r.order) : Number.MAX_SAFE_INTEGER);
  const urgency = (r) => { const at = PRIORITIES.indexOf(r.priority); return at < 0 ? PRIORITIES.length : at; };
  selected.sort((a, b) => rank(a) - rank(b) || urgency(a) - urgency(b)); // stable: equal rows keep the sheet's order
  if (only) {
    for (const r of selected.filter((x) => x.label !== only)) skipped.push({ ...r, why: `--only ${only}` });
    return { selected: selected.filter((x) => x.label === only), skipped };
  }
  return { selected, skipped };
}

export const planPath = (label) => `docs/plans/${label}.md`;

/** night.config.json merged over the defaults. Unknown repo names are kept, so a third repo can be added later. */
export function loadConfig(json) {
  const cfg = json ? JSON.parse(json) : {};
  const repos = {};
  for (const [name, def] of Object.entries(REPO_DEFAULTS)) repos[name] = { ...def, ...(cfg.repos?.[name] ?? {}) };
  for (const [name, r] of Object.entries(cfg.repos ?? {})) if (!repos[name]) repos[name] = { base: 'main', test: 'npm test', ...r };
  for (const r of Object.values(repos)) if (r.dir) r.dir = resolve(r.dir);
  return { sheets: [cfg.sheetCsvUrl ?? []].flat().filter(Boolean), repos };
}

/** The sheet as text: a published CSV link (https) or a CSV file on this laptop. */
export async function readSheet(source, { fetchImpl = globalThis.fetch } = {}) {
  if (!source) throw new Error('No sheet: put its published CSV link in night.config.json as "sheetCsvUrl", or pass --sheet.');
  if (/^https:\/\//i.test(source)) {
    const res = await fetchImpl(source, { redirect: 'follow' });
    if (!res.ok) throw new Error(`The sheet link answered ${res.status}. Check that the sheet is still published as CSV.`);
    const text = await res.text();
    if (/^\s*</.test(text)) throw new Error('The sheet link sent a web page, not CSV. Publish the sheet as "Comma-separated values (.csv)".');
    return text;
  }
  if (/^http:\/\//i.test(source)) throw new Error('The sheet link must start with https://.');
  return readFileSync(source, 'utf8');
}

/** The rows of every tab, in the order the links are given. */
export async function readRows(sources, opts) {
  if (!sources.length) return readSheet('', opts);
  const tabs = [];
  for (const s of sources) tabs.push(rowsFromTable(parseCsv(await readSheet(s, opts))));
  return tabs.flat();
}

// ---------- one run ----------

/** The per-row instructions, appended to Claude Code's system prompt after tools/night/rules.md. */
export function buildBrief(row, rules, repo, before = '') {
  return `${rules.trim()}

## Tonight's row

- Feature label: ${row.label}
- Feature: ${row.gist || '(not described in the sheet)'}
- Repo: ${row.repo}; this branch starts from ${before ? `${before}, tonight's feature before this one. Its work is already here: build on it, and do not change or undo it` : `origin/${repo.base}`}
- Plan: ${row.plan}
- Tests to run before you finish: \`${repo.test}\`

Read the plan and the repo's AGENTS.md (or CLAUDE.md) first. Work out what of the plan is already built on this branch: read the code and \`git log --oneline -30\`. Then build everything in the plan that is still unbuilt, phase by phase, committing after each phase, and add the "How to test" section to the plan file.
`;
}

export function buildSettings() {
  return { permissions: { allow: ALLOW, deny: DENY } };
}

/** Arguments for `claude`; the prompt itself is fixed, the row's brief goes in through the system prompt file. */
export function buildClaudeArgs(row, { settingsFile, briefFile, maxTurns = DEFAULTS.maxTurns, maxUsd = DEFAULTS.maxUsd } = {}) {
  return [
    '-p', 'Start the night run described in your instructions.',
    '--model', MODELS[row.model] ?? row.model,
    ...(row.effort ? ['--effort', row.effort] : []),
    '--max-turns', String(maxTurns),
    '--max-budget-usd', String(maxUsd),
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--strict-mcp-config',
    '--settings', settingsFile,
    '--append-system-prompt-file', briefFile,
    '--output-format', 'json',
  ];
}

/** The environment for a run: the plan login, never an API key unless asked; the row's Effort is not overridden. */
export function buildEnv(base, { useApiKey = false, limitWaitMs = DEFAULTS.limitWaitMs } = {}) {
  const env = { ...base };
  delete env.CLAUDE_CODE_EFFORT_LEVEL; // it would override --effort
  if (!useApiKey) {
    delete env.ANTHROPIC_API_KEY; // in a -p run a key in the environment is always used, and billed
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  env.CLAUDE_CODE_RETRY_WATCHDOG = '1';
  env.CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS = String(limitWaitMs);
  return env;
}

/** Claude's last message ends with a status block (tools/night/rules.md). */
export function parseStatus(text) {
  const t = String(text ?? '');
  const one = (key) => t.match(new RegExp(`^\\s*${key}:\\s*(.*)$`, 'mi'))?.[1].trim() ?? '';
  const q = t.match(/^\s*QUESTIONS:\s*([\s\S]*)$/mi)?.[1].trim() ?? '';
  return {
    status: one('STATUS').toLowerCase().split(/\s/)[0] || 'unknown',
    checkpoint: one('CHECKPOINT'),
    summary: one('SUMMARY'),
    questions: /^(none\.?|-)?$/i.test(q) ? '' : q,
  };
}

/** Which usage limit ended a failed run, from Claude Code's own message. */
export function classifyLimit(text) {
  const t = String(text ?? '').toLowerCase();
  if (/weekly limit/.test(t)) return 'weekly';
  if (/opus limit/.test(t)) return 'opus';
  if (/sonnet limit/.test(t)) return 'sonnet';
  if (/session limit|spend limit|usage limit/.test(t)) return 'session';
  return null;
}

/** The night's stop time: the next HH:MM after the start (06:00 after a 23:55 start is the next morning). */
export function stopTime(start, hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  if (!m) throw new Error(`--stop-at wants HH:MM, got "${hhmm}".`);
  const t = new Date(start);
  t.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (t <= start) t.setDate(t.getDate() + 1);
  return t;
}

export function parseArgs(argv) {
  const flags = { dryRun: false, only: '', maxRows: DEFAULTS.maxRows, stopAt: DEFAULTS.stopAt, dir: '', sheet: '', useApiKey: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value.`);
      return argv[++i];
    };
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--only') flags.only = next();
    else if (a === '--max-rows') flags.maxRows = Number(next());
    else if (a === '--stop-at') flags.stopAt = next();
    else if (a === '--dir') flags.dir = next();
    else if (a === '--sheet') flags.sheet = next();
    else if (a === '--use-api-key') flags.useApiKey = true;
    else if (a === '--help' || a === '-h') flags.help = true;
    else throw new Error(`Unknown option ${a}. Try --help.`);
  }
  if (flags.maxRows !== Infinity && (!Number.isInteger(flags.maxRows) || flags.maxRows < 1)) throw new Error('--max-rows wants a whole number from 1.');
  stopTime(new Date(), flags.stopAt); // validates
  return flags;
}

// ---------- shell helpers ----------

// On Windows only npm and claude need cmd.exe (they are .cmd files). git and gh are started directly, so text from the sheet or
// from a run (the PR title) stays one plain argument and can never become a second command.
const NEEDS_CMD = new Set(['npm']);

/** One argument for cmd.exe. A quote, % or line break can't be carried safely there, so it is refused. */
export function quoteForCmd(a) {
  const s = String(a);
  if (/["%\r\n]/.test(s)) throw new Error(`This can't be passed to a Windows command safely: ${JSON.stringify(s)}`);
  return `"${s.replace(/\\+$/, '$&$&')}"`; // a backslash at the end would otherwise swallow the closing quote
}

/** How to start a program: the arguments to pass and whether a shell is needed. */
export function commandFor(cmd, args, win = isWin) {
  const shell = win && NEEDS_CMD.has(cmd);
  return { args: shell ? args.map(quoteForCmd) : args, shell };
}

export function run(cmd, args, opts = {}) {
  const c = commandFor(cmd, args);
  const r = spawnSync(cmd, c.args, { encoding: 'utf8', shell: c.shell, windowsHide: true, ...opts });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}`, err: `${r.stderr ?? ''}${r.error ? r.error.message : ''}` };
}

/** Run a command line from the config (like "node tests/run.mjs") through the shell. */
function runLine(line, cwd, timeout) {
  const r = spawnSync(line, { cwd, encoding: 'utf8', shell: true, windowsHide: true, timeout });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}`, err: `${r.stderr ?? ''}${r.error ? r.error.message : ''}` };
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function hasGh() {
  return run('gh', ['auth', 'status']).code === 0;
}

function runClaude({ cwd, args, env, timeoutMs }) {
  return new Promise((done) => {
    const bin = process.env.CLAUDE_BIN || 'claude';
    const child = spawn(bin, isWin ? args.map(quoteForCmd) : args, { cwd, env, shell: isWin, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let timedOut = false;
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on('error', (e) => { err += e.message; });
    child.on('close', (code) => { clearTimeout(timer); done({ code, out, err, timedOut }); });
  });
}

/** The JSON result Claude Code prints with --output-format json. */
export function parseResult(stdout) {
  const text = String(stdout ?? '').trim();
  const tries = [text, ...text.split('\n').reverse().filter((l) => l.trim().startsWith('{'))];
  for (const t of tries) {
    try {
      const j = JSON.parse(t);
      if (j && typeof j === 'object') return j;
    } catch {
      /* try the next */
    }
  }
  return null;
}

const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const clock = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function repoSlug(dir) {
  const url = git(['remote', 'get-url', 'origin'], dir);
  return url.match(/github\.com[:/](.+?)(\.git)?$/)?.[1] ?? '';
}

/** Branches of earlier night runs of this label whose PR is still open (or, without gh, that still exist). */
function pendingNightBranches(label, dir, gh) {
  const prefix = `claude/${label}-night-`;
  const branches = git(['ls-remote', '--heads', 'origin'], dir)
    .split('\n')
    .map((l) => l.split('refs/heads/')[1] ?? '')
    .filter((b) => b.startsWith(prefix));
  if (!gh) return branches;
  return branches.filter((b) => {
    const r = run('gh', ['pr', 'list', '--head', b, '--state', 'open', '--json', 'number'], { cwd: dir });
    return r.code === 0 && r.out.trim() !== '[]';
  });
}

function freeBranchName(label, date, dir) {
  for (let n = 1; n < 50; n++) {
    const name = `claude/${label}-night-${date}${n > 1 ? `-${n}` : ''}`;
    const local = run('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { cwd: dir }).code === 0;
    const remote = git(['ls-remote', '--heads', 'origin', `refs/heads/${name}`], dir) !== '';
    if (!local && !remote) return name;
  }
  throw new Error(`No free branch name for ${label} tonight.`);
}

function prBody(row, repo, s, result, tests, before = '') {
  const cost = typeof result?.total_cost_usd === 'number' ? `about $${result.total_cost_usd.toFixed(2)} (Claude Code's own estimate)` : 'not reported';
  return `## Feature

- **Label:** ${row.label}
- **State this PR leaves it in:** In progress
- **What comes next:** ${s.questions ? 'answer the questions below in the plan, then leave the row picked for another night' : 'test it with "How to test" in the plan, then merge to keep it or close this PR to drop it'}

${before ? `**Built on \`${before}\`**, so this PR also shows that work until it is merged. Merge the night's PRs in the order they were built; merging the last one brings in all of them.\n\n` : ''}## What and why

Night run of \`tools/night.mjs\` on **${row.model}**${row.effort ? `, effort **${row.effort}**` : ''}, from the plan \`${row.plan}\`.

- **Status:** ${s.status}
- **Checkpoint reached:** ${s.checkpoint || 'not stated'}
- **Summary:** ${s.summary || 'not stated'}
- **Tests (\`${repo.test}\`):** ${tests.ok ? 'passed' : 'FAILED, see below'}
- **Turns:** ${result?.num_turns ?? 'not reported'}; **cost:** ${cost}
${s.questions ? `\n### Questions for Ani\n\n${s.questions}\n` : ''}${tests.ok ? '' : `\n### Failing tests\n\n\`\`\`\n${tests.tail}\n\`\`\`\n`}
## Checklist
- [x] PR title starts with \`[${row.label}]\` and the branch name has the label
- [ ] The feature's row in \`FEATURES.md\` is updated in this PR (where the repo has one)
- [${tests.ok ? 'x' : ' '}] \`${repo.test}\` passes
- [ ] New parameters default to "off / no change"
- [ ] Docs and \`CHANGELOG.md\` updated
- [ ] I did not change \`VERSION\` (maintainers do that)
- [ ] No keys, account ids, domains or emails

Opened as a draft by the night script. Nothing was merged.
`;
}

/** Does the plan file exist on the repo's base branch (as last fetched)? */
function planOnBase(row, repo) {
  return run('git', ['cat-file', '-e', `origin/${repo.base}:${row.plan}`], { cwd: repo.dir }).code === 0;
}

// ---------- the night ----------

async function runRow(row, ctx) {
  const { night, date, gh, flags, rules, report, repos } = ctx;
  const repo = repos[row.repo];
  const dir = repo.dir;
  const line = (s) => report.push(`- **${row.label}** (${row.repo}, ${row.model}${row.effort ? `, ${row.effort}` : ''}): ${s}`);

  if (!existsSync(join(dir, '.git'))) {
    line(`skipped: ${dir} is not a git checkout. Fix the ${row.repo} folder in night.config.json.`);
    return {};
  }
  git(['fetch', 'origin', repo.base], dir);
  if (!planOnBase(row, repo)) {
    line(`skipped: the plan ${row.plan} is not on ${repo.base} yet.`);
    return {};
  }
  const pending = pendingNightBranches(row.label, dir, gh);
  if (pending.length) {
    line(`skipped: an earlier night run is waiting for your review (${pending.join(', ')})${gh ? '' : '. Delete that branch once its PR is merged or closed'}.`);
    return {};
  }

  const branch = freeBranchName(row.label, date, dir);
  const wt = join(night, 'worktrees', branch.replace(/[\\/]/g, '_'));
  const before = ctx.lastGood[row.repo] ?? ''; // the last feature that finished well tonight in this repo
  const startRef = before || `origin/${repo.base}`;
  git(['worktree', 'add', '-b', branch, wt, startRef], dir);

  for (const sub of ['portal', 'frontend']) {
    if (!existsSync(join(wt, sub, 'package-lock.json'))) continue;
    const i = run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: join(wt, sub), timeout: 15 * 60 * 1000 });
    if (i.code !== 0) report.push(`  - note: \`npm ci\` in ${sub}/ failed; the run went on without it.`);
  }

  const runDir = join(night, 'runs', `${date}-${row.repo}-${row.label}`);
  mkdirSync(runDir, { recursive: true });
  const settingsFile = join(runDir, 'settings.json');
  const briefFile = join(runDir, 'brief.md');
  writeFileSync(settingsFile, JSON.stringify(buildSettings(), null, 2));
  writeFileSync(briefFile, buildBrief(row, rules, repo, before));

  const args = buildClaudeArgs(row, { settingsFile, briefFile });
  const env = buildEnv(process.env, { useApiKey: flags.useApiKey });
  const started = Date.now();
  const r = await runClaude({ cwd: wt, args, env, timeoutMs: DEFAULTS.maxMinutes * 60 * 1000 });
  writeFileSync(join(runDir, 'claude.json'), r.out);
  if (r.err) writeFileSync(join(runDir, 'claude-stderr.txt'), r.err);
  const result = parseResult(r.out);
  const minutes = Math.round((Date.now() - started) / 60000);

  if (!result || result.is_error) {
    const limit = classifyLimit(`${result?.result ?? ''} ${r.err}`);
    line(`stopped after ${minutes} min${r.timedOut ? ' (time limit)' : ''}${limit ? ` (${limit} limit)` : ''}. Worktree kept at ${wt}. Log: ${join(runDir, 'claude.json')}`);
    return { started: true, limit };
  }

  const s = parseStatus(result.result);
  if (run('git', ['status', '--porcelain'], { cwd: wt }).out.trim()) {
    git(['add', '-A'], wt);
    git(['commit', '-m', `[${row.label}] Night run: changes the run left uncommitted`], wt);
  }
  const ahead = Number(git(['rev-list', '--count', `${startRef}..HEAD`], wt));
  if (!ahead) {
    git(['worktree', 'remove', '--force', wt], dir);
    git(['branch', '-D', branch], dir);
    line(`no changes (${s.status}). ${s.summary}${s.questions ? ` Questions: ${s.questions.replace(/\n/g, ' ')}` : ''}`);
    return { started: true };
  }

  const t = runLine(repo.test, wt, DEFAULTS.testMinutes * 60 * 1000);
  const tests = { ok: t.code === 0, tail: `${t.out}${t.err}`.split('\n').filter((l) => /✖|FAIL|Error/.test(l)).slice(0, 40).join('\n') };
  writeFileSync(join(runDir, 'tests.txt'), `${t.out}${t.err}`);

  git(['push', '-u', 'origin', branch], wt);
  const title = `[${row.label}] Night run: ${s.checkpoint || 'next checkpoint'}`.slice(0, 120);
  const bodyFile = join(runDir, 'pr.md');
  writeFileSync(bodyFile, prBody(row, repo, s, result, tests, before));
  let where = `https://github.com/${repoSlug(dir)}/compare/${repo.base}...${branch}?expand=1 (open the draft PR there)`;
  if (gh) {
    const pr = run('gh', ['pr', 'create', '--draft', '--base', repo.base, '--head', branch, '--title', title, '--body-file', bodyFile], { cwd: wt });
    if (pr.code === 0) where = pr.out.trim().split('\n').pop();
  }
  git(['worktree', 'remove', '--force', wt], dir);
  if (tests.ok && s.status === 'built') ctx.lastGood[row.repo] = branch; // an unfinished or failing feature is never built upon
  line(`${s.status}, ${s.checkpoint || 'checkpoint not stated'}; tests ${tests.ok ? 'passed' : 'FAILED'}; ${minutes} min. ${where}${s.questions ? `\n  - questions: ${s.questions.replace(/\n/g, ' ')}` : ''}`);
  return { started: true };
}

const capText = (flags) => (Number.isFinite(flags.maxRows) ? `Up to ${flags.maxRows} row(s)` : 'Every picked row, one after another');

/** What tonight would do, as text. */
export function dryRunText({ selected, skipped, repos, flags, planExists = () => true }) {
  const out = [`Night plan (dry run). ${capText(flags)}; no new row after ${flags.stopAt}.`, ''];
  if (!selected.length) out.push('No row is ready to run (Model and Effort both filled, work left), so nothing would run.');
  selected.forEach((r, i) => {
    const plan = planExists(r) ? r.plan : `${r.plan} (NOT FOUND on ${repos[r.repo].base}: the row would be skipped)`;
    const over = i >= flags.maxRows ? '  (over the row cap: waits for another night)' : '';
    out.push(`${i + 1}. ${r.label} (${r.repo}${r.priority ? `, ${r.priority}` : ''}) on ${r.model}${r.effort ? `, effort ${r.effort}` : ', default effort'}${over}`);
    out.push(`   plan: ${plan}`);
    const args = buildClaudeArgs(r, { settingsFile: '<night>/runs/<row>/settings.json', briefFile: '<night>/runs/<row>/brief.md' });
    out.push(`   claude ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`, '');
  });
  for (const r of skipped) out.push(`Not run: ${r.label || `sheet row ${r.line}`}: ${r.why}`);
  out.push('', 'The real run also skips a row whose earlier night PR is still open.');
  return out.join('\n');
}

export async function main(argv) {
  const flags = parseArgs(argv);
  if (flags.help) {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]);
    return;
  }
  const night = resolve(flags.dir || process.env.NIGHT_DIR || join(REPO, '..', 'night'));
  const cfgFile = join(night, 'night.config.json');
  const config = loadConfig(existsSync(cfgFile) ? readFileSync(cfgFile, 'utf8') : '');
  const oneSheet = flags.sheet || process.env.NIGHT_SHEET;
  const rows = await readRows(oneSheet ? [oneSheet] : config.sheets);
  const { selected, skipped } = selectRows(rows, { only: flags.only, repos: config.repos });
  const start = new Date();
  const until = stopTime(start, flags.stopAt);

  if (flags.dryRun) {
    // Reads the sheet and the repos' last-fetched branches; changes nothing.
    const planExists = (r) => existsSync(join(config.repos[r.repo].dir, '.git')) && planOnBase(r, config.repos[r.repo]);
    console.log(dryRunText({ selected, skipped, repos: config.repos, flags, planExists }));
    return;
  }

  mkdirSync(join(night, 'reports'), { recursive: true });
  const lock = join(night, 'night.lock');
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch { /* gone */ }
    if (alive) throw new Error(`A night run is already going (process ${pid}).`);
  }
  writeFileSync(lock, String(process.pid));

  const date = today(start);
  const report = [`# Night run ${date}`, '', `Started ${clock(start)}. ${capText(flags)}, no new row after ${flags.stopAt}.`, ''];
  const reportFile = join(night, 'reports', `${date}.md`);
  const save = () => writeFileSync(reportFile, `${report.join('\n')}\n`);
  try {
    const ctx = { night, date, gh: hasGh(), flags, rules: readFileSync(join(REPO, 'tools', 'night', 'rules.md'), 'utf8'), report, repos: config.repos, lastGood: {} };
    const skipModels = new Set();
    let ran = 0;
    for (const row of selected) {
      if (ran >= flags.maxRows) { report.push(`- **${row.label}**: waits for another night (row cap ${flags.maxRows}).`); continue; }
      if (new Date() >= until) { report.push(`- **${row.label}**: waits for another night (past ${flags.stopAt}).`); continue; }
      if (skipModels.has(row.model)) { report.push(`- **${row.label}**: skipped, the ${row.model} limit was reached tonight.`); continue; }
      console.log(`${clock()} ${row.label} (${row.repo}) on ${row.model}...`);
      let out = {};
      try {
        out = await runRow(row, ctx);
        if (out.started) ran++;
      } catch (e) {
        ran++;
        report.push(`- **${row.label}**: the script failed: ${e.message.split('\n')[0]}`);
      }
      save();
      if (out.limit === 'weekly' || out.limit === 'session') { report.push('', `Stopped: the ${out.limit} limit was reached.`); break; }
      if (out.limit === 'opus' || out.limit === 'sonnet') skipModels.add(out.limit);
    }
    for (const r of skipped) report.push(`- Not run: ${r.label || `sheet row ${r.line}`}: ${r.why}`);
    if (!selected.length) report.push('No row was ready to run (Model and Effort both filled, work left).');
    report.push('', `Finished ${clock()}.`);
  } finally {
    save();
    rmSync(lock, { force: true });
  }
  console.log(`\nReport: ${reportFile}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`\nError: ${e.message}`);
    process.exitCode = 1;
  }
}
