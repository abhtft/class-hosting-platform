# Build levels: how much care an AI gives a student's app

**Status:** phases L1, L2 and L3 built (kit 2.20.0, unreleased; L3 is portal code only, no new AWS resource or permission). Phase L4 (the teacher approves the first public deploy of a Critical app) are in [future/CRITICALITY_LEVELS_PLAN.md](future/CRITICALITY_LEVELS_PLAN.md). How to test it: [learning/testing/BUILD_LEVELS_TESTING.md](learning/testing/BUILD_LEVELS_TESTING.md).

## 1. What it is, in plain words

When a student's AI editor builds an app, the amount of care it takes should match what the app is. A personal page should take ten minutes and no questions. A booking app for a real institute that keeps students' details should take hours, with many questions, a written plan, tests and a review.

Every project has a **build level**: **Low**, **Medium**, **High** or **Critical**. The level decides:

| | Low | Medium (default) | High | Critical |
|---|---|---|---|---|
| Good for | personal page, quick change | a normal class project | other people use it, saved data or sign-in, an AI answer that matters | a real institute or business app, under-18 users, e-mail or extras, an AI that acts alone |
| Time | about 10 min | about 30 min | about 90 min | up to 3 h |
| Questions | 0 to 3 | 3 to 6 (one round, a second only if needed) | two rounds, acceptance criteria, a plan to approve, check-ins | two to three rounds, risks and data, a plan with milestones, check-ins, sign-off |
| Reads first | the files it changes | + add-ons and guides that fit | + all existing code and `SPEC.md`, every feature it relies on | + the data flow, security and accessibility guides |
| Plan | none | 3 to 6 lines | `PLAN.md`, approved | `PLAN.md` with milestones, approved, and `TASKS.md` |
| Tests | check and build | + a test per new route or form | + every route and form with error paths, AI eval, runs the app | + edge cases, 10 or more AI eval cases, a note on undoing a bad deploy |
| Review | none | self-check summary | self-review with proof and a demo | independent review (a fresh chat or subagent), student sign-off |
| Tracking | one line | `BUILD_LOG.md` | + phases, times, questions | + `TASKS.md`, `DECISIONS.md`, a checkpoint every 30 min |
| Effort to ask for (Claude Code) | low | medium | high | xhigh (never max) |

The level **never lowers the platform's hard rules** (no secrets in the page, class AI only through the backend, the check before every deploy). Low is fewer questions and less ceremony, not less safety.

## 2. The student chooses, the editor can be anything

Students use different editors: Antigravity, Cursor, Claude Code, GitHub Copilot, Gemini CLI, others. The platform **cannot and does not set a model or a thinking level** in any of them. It does three things:

1. **Asks first.** On a new app the AI reads `LEVELS.md` and, before the usual interview, shows the level table, asks which editor the student uses and which level they want, and says what it advises from a seven-question checklist (other users, visitors' data, sign-in, under 18, an AI that acts alone, e-mail or extras, a real organisation).
2. **Suggests per editor.** For the chosen editor and level it says which model to pick, which effort or thinking setting, and which mode (plan mode first at High and Critical). The suggestions live in `tools/build-levels.json` (kit-managed), so names can change with a kit update without touching the rules. A weaker model is allowed: the AI says so once and makes up for it with smaller steps and every check.
3. **Records and checks.** `npm run level -- set` stores the choice in `build-state.json`, and `npm run check` shows what the level still asks for.

The student **chooses**. The checklist and the teacher set limits:

- **The app's lowest level** (from the checklist): keeping visitors' data means at least Medium; sign-in with data, data of people who may be under 18, or an AI that acts alone means at least High. It is remembered, so a later `set` cannot go lower.
- **The teacher's floor and ceiling** (phase L3): read from `.build-limits.json` when present. the kit writes it on every sign-in (`portal-deploy.mjs status` or a deploy) from the portal's answer, so it is at most one status or deploy old. Without it (offline, never signed in) there are no limits.

## 3. The files

| File | Who owns it | What it is |
|---|---|---|
| `LEVELS.md` | kit (managed) | the guide the AI reads: the start questions, each level's profile, the file formats, the independent review, the commands |
| `tools/build-levels.json` | kit (managed) | the data: levels, time targets, per-editor suggestions, the checklist, `gates.mode` |
| `tools/level.mjs` | kit (managed) | `npm run level` and the gate logic `npm run check` calls |
| `build-state.json` | the student's project | the level, editor, the lowest allowed level, start and end time, questions asked, the student's approvals, the last verify and review. Written only by `npm run level`. Synced with project sync, so a new computer resumes. |
| `BUILD_LOG.md` | the student's project | one line per thing that matters (written by the tool; the AI adds notes) |
| `SPEC.md` | the student's project | gets a `Level:` line; High and Critical add `## Acceptance criteria`, Critical adds `## Risks and data` |
| `PLAN.md`, `TASKS.md`, `DECISIONS.md`, `REVIEW.md` | the student's project | written by the AI when the level asks for them (formats in `LEVELS.md`) |
| `.build-limits.json` | local, not synced, git-ignored | the teacher's floor and ceiling (phase L3) |

## 4. Commands (`npm run level`, or the `build_level` editor tool)

| Command | What it does |
|---|---|
| `npm run level` | the level, the minutes so far, the questions asked and the level's row for the editor |
| `-- table [--editor <id>]` | the level table; with an editor, the model, setting and mode per level. Editors: `antigravity`, `cursor`, `claude-code`, `copilot`, `gemini-cli`, `other` |
| `-- suggest --data --signin ...` / `--none` | the checklist: suggested level, lowest allowed, and why |
| `-- set <level> --editor <id> [flags]` | choose (after the student agreed). Refuses below the lowest allowed level or outside the teacher's limits and writes nothing. Starts the clock, `BUILD_LOG.md` and the `Level:` line |
| `-- log note\|milestone "text"`, `-- log question [n]` | write to `BUILD_LOG.md`, count questions |
| `-- approve plan\|criteria\|demo\|signoff` | record that the student said yes |
| `-- verify [--eval]` | run the check (without the level gates) and `npm test`, and the AI eval with `--eval` (the backend must be running); record the result |
| `-- review <must-fix count>` | record the independent review (needs `REVIEW.md`) |
| `-- done` | stop the clock and list what the level still asks for |

The `build_level` tool (editor tools) has the same actions. `set` and `approve` need `confirm=true`, which the AI may pass only after the student said yes.

## 5. What `npm run check` says

A project that has the `buildLevels` flag in `platform.json` (every new app) or has chosen a level gets these results. An older app with neither sees nothing new.

| Result | When | Severity |
|---|---|---|
| `level-not-set` | no level chosen yet | warning |
| `level-spec`, `level-tests-exist` | Medium and above: `SPEC.md` does not carry the level; no test files | warning (error at High and Critical in block mode) |
| `level-criteria`, `level-plan`, `level-verified` | High and Critical: fewer than 3 acceptance criteria; no approved `PLAN.md`; the last verify run did not pass the tests | warning, error in block mode |
| `level-eval-cases`, `level-eval` | an AI app at High (3 cases) or Critical (10): too few cases, or the eval has not passed in a verify run | warning, error in block mode |
| `level-agent-approval` | the app uses `class_agent` with no `needs_approval` | warning, error in block mode |
| `level-tasks`, `level-review`, `level-signoff`, `level-log-end` | Critical: no `TASKS.md`, no clean independent review, no sign-off, not marked done (High: only the last, as a warning) | warning, error in block mode |
| `level-over-time` | the build is open past its "ask" time (Low 20, Medium 45, High 120 minutes; Critical 180) | warning |
| `level-ok` | everything the level asks for is in place | ok |

**Warn first, block later.** `gates.mode` in `tools/build-levels.json` is `warn`. After a term of warnings the platform flips it to `block` in a kit update, and High and Critical gaps then stop a deploy (Medium and Low never do). `npm run level -- verify` runs the check with `--no-level`, so it cannot wait for itself.

## 6. Cost and the class AI allowance

Building is paid from the **student's own editor plan**, not the class AI allowance. The allowance is only used when a test calls the real class AI:

- `npm run eval` against your own computer (the offline mock) costs nothing and is not limited.
- `npm run eval --url <live site>` uses the allowance, so it is refused below High, and limited to the first 5 cases at High and 20 at Critical. A project with no level behaves as before.
- The per-student spending cap (`ai.defaultLimitUsd`) still stops every live call at the limit.

## 7. How it was built and why

- **Instructions, not settings.** The kit writes no editor settings (no `effortLevel`, no model). The first plan did; the owner chose suggestions only (decision CL-D5, 2026-12-12), because students use any editor and a forced model can leave a student with a plan that lacks it.
- **Gates for what must not be skipped.** A prompt can be ignored; `npm run check` cannot. This follows Anthropic's own guidance ("give Claude a check to run", "enforce the rules that can't have exceptions") in <https://code.claude.com/docs/en/best-practices>.
- **Effort mapping** (Anthropic's effort levels, <https://platform.claude.com/docs/en/build-with-claude/effort>): Low `low`, Medium `medium`, High `high`, Critical `xhigh`; never `max`, which Anthropic says tends to overthink ordinary tasks. Gemini editors use the same four steps through their thinking level; Antigravity's plan mode is suggested at High and Critical.
- **Tests:** `tests/test_build_levels.mjs` (table, checklist, `set`, the gates step by step, block mode, older apps, the clock, the live-eval caps, the guides) and the `build_level` part of `tests/test_mcp.mjs`.

## 8. The teacher's side (phase L3)

Code: `lambda/build_levels.py`, three portal routes, `web/build_levels.js` (the **Build level** section of a project's drawer). No new table, resource or permission: it uses items in the tokens table.

- **Limits.** A lowest and a highest level a student may choose. The class has one pair (`buildlevels#class`; nothing set means Low to Critical, so nothing is limited until the teacher decides); a project may have its own, and its own value wins. An empty value inherits the class. A range is always valid: the portal refuses a lowest above a highest, and if the class later changes so that a project's own value no longer fits, the project's own value wins and the other end follows it.
- **Where they act.** The student's kit reads them (`.build-limits.json`): `npm run level -- set` refuses a level outside the range, and the checklist minimum still applies on top (the highest of the two lowest bounds). They are advice with teeth in the kit, not a security boundary: a student can edit local files. The teacher's record is the report below.
- **The report.** After every deploy the kit sends the level, the editor, the minutes, the number of questions asked, and whether the tests passed. The portal keeps only the last one on the project and shows it in the drawer ("Last deploy"). A bad report is ignored, never an error, and a failing report never stops a deploy.
- **Routes.** `POST /api/admin/tokens/{id}/build-levels {floor?, ceiling?}`, `GET|POST /api/admin/build-levels` (class), `POST /api/student/build-level` (report). The student's own token view (`GET /api/student/me`) and the teacher's token list both carry `build_levels`.

## 9. Not built yet

- **L3 follow-ups:** a column in the Sites table, the gate summary in the deploy report (the report today carries level, editor, minutes, questions and whether tests passed), a push of the limits to students who are not signed in.
- **L4:** the teacher approves the first public deploy of a Critical app; the gates flip from warn to block.
- **A platform-hosted builder** that picks the model itself (not recommended now).
- The kit's own AI evaluation (`starter/eval`) does not yet have one scenario per level.
