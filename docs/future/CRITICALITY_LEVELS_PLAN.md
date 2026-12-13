# Criticality levels for AI-built student apps: plan

**Status:** Building · L1 to L3 built (live in 2.20.0, guide [../BUILD_LEVELS.md](../BUILD_LEVELS.md)); L4 open; decisions CL-D2, D3, D4, D6 to D9 open. *(Checked 2026-12-13; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

**Status:** Phases L1, L2 and L3 built (PR #58, kit 2.20.0 unreleased; see [../BUILD_LEVELS.md](../BUILD_LEVELS.md)); L4 not built. Class default is Low to Critical (no cap), not the High cap in section 12. This is the plan as agreed on 12 Dec 2026. Written 12 Dec 2026 for ani. **Revised 12 Dec 2026 (v2)** after ani's review: the student chooses the level first, from a questionnaire that shows a level table (time, questions, suggested model for *their* editor); every editor gets suggestions only, nothing is forced. 
**Levels:** Low, Medium, High, Critical.
**One line:** the level becomes one setting on each project. It decides how many questions the AI asks, how far it explores, how hard it thinks, which model tier it uses, how much it tests and reviews, how it tracks its progress, and how long it may take. The kit carries the rules, the platform stores the level, and `npm run check` / deploy enforce the parts that must not be skipped.

---

## 1. Executive summary

1. **What exists today (checked in the repo, 12 Dec):** no level, effort, rigour or profile setting anywhere in the kit, the portal or the MCP tools. What does exist and becomes the base of this feature: the short interview (`INTERVIEW.md`: at most two rounds of 3 to 6 questions, then `SPEC.md` and "Is this right?"), the gates (`npm run check`, `npm test`, `npm run eval`), the live `status` tool that tells the AI what the teacher switched on, the add-on skills, and the K7 plan to split `AGENTS.md` into skills. The "budgets" you may remember (steps, seconds, tokens) belong to `class_agent`, the agent **inside** a student's app at run time, not the AI that **builds** the app. The teacher's model choice (`ai.defaultModel`, Gemini or Bedrock Haiku/Sonnet) is also run-time only. So the feature is new, but most of its parts are already there to reuse.
2. **The key fact that shapes the design:** the AI that builds the app runs in the **student's own editor** (Claude Code, Antigravity, VS Code with Copilot, Cursor, Gemini CLI), on the student's own plan. The platform cannot force a model or a thinking level in most of them. So the plan uses three levers, strongest last:
   - **Instructions** (every editor): the level picks a "build profile" the AI follows (questions, exploration, plan, tests, tracking, time).
   - **Suggestions per editor** (owner decision, v2): the student may use any editor (Antigravity, Cursor, Claude Code, Copilot, others). The level table tells them which model, thinking or effort setting and mode to pick **in their own editor**. The kit writes no editor settings and forces no model.
   - **Gates** (enforced, editor-independent): `npm run check` and deploy refuse a High or Critical project that lacks what its level requires (an approved spec, tests, an AI eval, a review note). A prompt can be ignored; a gate cannot. This matches Anthropic's own guidance: "enforce the rules that can't have exceptions", and "give Claude a check to run".
3. **Who sets the level (v2):** at the very start, before any app questions, the AI runs a short **level questionnaire**: it shows the level table (time, how many questions, plan, tests, review, the suggested model and setting for the student's editor), asks which editor they use and which level they want, and adds its own advice from a short checklist (whose data, sign-in, minors, AI acting alone, e-mail or AWS extras). The **student chooses**. The checklist sets a minimum (an app that keeps other people's data cannot be Low) and the teacher can set a **floor and ceiling** per class and project. Once the level is set, the questions, plan, tests, tracking and review for that level follow (section 4). See section 6.
4. **Time targets** (soft budgets the AI tracks and reports, never a hard kill): Low about 10 minutes, Medium about 30, High about 90, Critical up to 3 hours with checkpoints.
5. **Cost:** building costs the **student's editor plan**, not the class AI allowance. The class allowance is only touched when tests call the live AI; the plan keeps evals on the offline mock by default, allows live evals only at High and Critical with a case cap, and the existing allowance cap (`insufficient_quota`) still stops everything at the limit. The teacher's ceiling stops students from picking Critical for every small change.
6. **Phases:** L1 kit rules and skills (no AWS change, about 2 to 3 days of PRs), L2 gates and a `level` command / MCP tool (kit only, 2 to 3 days), L3 teacher floor and ceiling in the portal plus level on every deploy (Lambda code only, no new AWS resource), L4 optional Critical "teacher approves the first deploy" and per-level eval runs. A platform-hosted builder that picks the model itself (on Bedrock, charged to a separate build allowance) is listed as a later option, not recommended now.
7. **Decisions:** ani agreed the plan on 12 Dec with two changes: the student picks the level first from the questionnaire and table, and editors get suggestions only. CL-D1 and CL-D5 are now decided that way; the rest stay on their recommended defaults (section 12) unless ani says otherwise.

---

## 2. What is in the repo today (step 1 findings)

| Area | What is there | File | Use for levels |
|---|---|---|---|
| AI editor rules | One shared rules file copied for every editor: `AGENTS.md`, `GEMINI.md`, `CLAUDE.md` (imports AGENTS), `.claude/skills/class-platform/SKILL.md`, `.cursor/rules/class-platform.mdc`, `.github/copilot-instructions.md`. 335 lines. Refreshed automatically by `status` / deploy. | `starter/rules/AGENTS.md`, `starter/build-kit.mjs` lines 31 to 35 | Add a short "Build level" section and an index line to the level guide |
| Interview | At most two rounds of 3 to 6 plain questions with a default each; skip when the idea is detailed or the student says "just build it"; write `SPEC.md`; build only after "yes" | `starter/template/INTERVIEW.md` | Becomes the Medium profile; Low shortens it, High and Critical extend it |
| Spec | `SPEC.md`, one page, the student's words, sections for pages, data, AI, look, logo, baseline | same | Add a `Level:` line and, at High and Critical, acceptance criteria and risks |
| Gates | `npm run check` (layout, limits, secrets, baseline), `npm test` (K6: Python unittest / node --test / Vitest; warns in CI), `npm run eval` (AI cases in `evals/*.json` against the running backend) | `starter/template/tools/check.mjs`, `test.mjs`, `eval.mjs` | Level-aware rules: which gate is required, warn or block |
| Live feature status | `status` tool / `node portal-deploy.mjs status` prints "Features for you" read live from the token, and syncs the kit | `student/portal-deploy.mjs` `featureList()` | Add one line: "Build level: High (teacher floor: Medium)" |
| MCP tools | 18 tools: `init_project`, `check_project`, `deploy`, `status`, `logs`, project sync, add-ons, `make_icons`, extras requests, `update_kit` | `starter/mcp/server.mjs` | Add `build_level` (show, suggest, set with confirm) |
| Add-on skills | Guides in `skills/<name>.md`: frontend-design, accessibility, responsive, forms, charts, onboarding, performance, two-languages, offline, portfolio, search | `starter/template/tools/addons/skills/` | High and Critical profiles load accessibility and security checklists |
| Kit eval harness | Fresh agent per scenario, independent `verify.mjs`, results table (rounds 1 and 2, 13 of 13 passed) | `starter/eval/` | Measure each level: time, turns, gate pass rate |
| Planned | K7: AGENTS.md down to about 120 lines plus kit-managed skills (`books`, `agents-and-jobs`, `sign-in`, `storage-and-data`, `design-system`, `forms-and-schemas`, `testing`, `deploying`) and an eval re-run | `docs/future/KIT_PHASE2_PLAN.md` 5.7 | Build levels ride on K7: one more skill per level |
| Run-time AI (not build) | Teacher picks provider and model per student (Gemini, OpenRouter, Bedrock `claude-haiku-5-5`, `claude-sonnet-5-5`), spending cap per student (`ai.defaultLimitUsd`), answer time limit | `lambda/ai.py`, `lambda/bedrock.py`, `lambda/student_limits.py`, `config/settings.json` | Only for live evals (cost guard, section 9) |
| Run-time agent budgets | `class_agent`: step, time and token budgets, human approval | `starter/template/PATTERNS.md` | Not the builder; a Critical app with an agent must use approval |

Not found: any `level`, `effort`, `rigor`, `criticality`, `profile` or `thinking` setting in kit, portal, settings or MCP tools.

---

## 3. What current best practice says (step 2, official sources)

| Topic | What the official docs say | What we take from it |
|---|---|---|
| Effort levels (Anthropic) | Five levels: `low`, `medium`, `high`, `xhigh`, `max`. Effort changes all output: thinking, the number of tool calls, plans and summaries. Lower effort makes "fewer and terser tool calls". Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2 default to `medium` in Claude Code. `xhigh` is for long agentic coding (over 30 minutes). `max` "tends to overthink" on ordinary tasks. Effort is a behaviour signal, not a hard budget. | Low = `low`, Medium = `medium`, High = `high`, Critical = `xhigh`. Never `max` (cost, and the Claude Code settings key does not accept it). |
| Setting effort in Claude Code | `/effort <level>`, `--effort`, `CLAUDE_CODE_EFFORT_LEVEL`, `effortLevel` in **project** settings (honoured there; ignored in user settings for the newest models), `effort` and `model` in skill frontmatter (for the turn when run with `/name`), `maxEffortLevel` managed cap. | Possible, but by ani's decision (v2) the kit only tells the student which `/effort` and `/model` to use; it writes no settings. |
| Model choice (Anthropic) | Smaller model (Sonnet) for routine work; larger (Opus, Fable for the hardest) for subtle bugs, unfamiliar domains, architecture and ambiguous tasks. Larger models can finish hard work in fewer steps, so total cost can be lower. Haiku suits simple subagents. `opusplan` = Opus for planning, Sonnet for doing. | Model tier per level (section 5), with names kept in one data file so they can change without rewriting rules. |
| Plan first, interview | "Interview me until you could write the spec, then write it to SPEC.md." Multiple-choice questions until the answers add up to a spec; then build from it in a clean session. A specific prompt (what "done" looks like) saves rounds. | Our interview already matches. High and Critical add acceptance criteria and a plan the student approves. |
| Verification | "Claude stops when the work looks done." Give it something that returns pass or fail (tests, build exit code, linter, screenshot). Ask for evidence (the command and its output). `/verify` builds and runs the app. Review against the spec by someone who did not write the code, "skip style". Enforce must-pass checks with a goal or a Stop hook. | Gates per level; Critical adds an independent review against `SPEC.md` and an enforced "done" condition. |
| Thinking levels (Google Gemini) | `thinking_level`: `minimal`, `low`, `medium`, `high` (by model). Lower thinking is the recommended way to save cost. | Same four-step idea for Gemini-based editors (Antigravity, Gemini CLI). |
| Antigravity modes | Modes: default (review each diff), auto, accept-edits, **plan** (a structured outline for approval before code). | High and Critical: plan mode and diff review; Low: auto. |
| Agent Skills standard | `SKILL.md` folders are read by Claude Code and a growing list of other agents (agentskills.io). | One skill per level, shipped in the editors' skill folders as K7 already plans. |

Sources are listed at the end.

---

## 4. Levels at a glance

| | **Low** | **Medium** (default) | **High** | **Critical** |
|---|---|---|---|---|
| Typical app | A personal page, a one-screen tool, a quick visual change | A normal class project: a few pages, maybe class AI or storage | Others' data, sign-in, a public audience, an AI feature that matters | Real users of an institute, minors' data, e-mail or AWS extras, an AI that acts on its own, leads or anything that would embarrass the school if wrong |
| Time target | about 10 min | about 30 min | about 90 min | up to 3 h |
| Questions to the student | 0 to 3, one round, defaults stated, no "Is this right?" unless asked | 1 round of 3 to 6 (today's interview), optional 2nd round, spec "Is this right?" | 2 rounds, then acceptance criteria and a plan to approve; a check-in after each milestone | 2 to 3 rounds, acceptance criteria, risks and data list, plan approval, milestone check-ins, final demo approval |
| Exploration | Only the files it changes, plus `status` | + `list_addons` and the skill guides that fit | + reads all existing app code and `SPEC.md`, checks every feature it relies on | + data-flow and privacy pass, add-on research, reads the security and accessibility checklists |
| Reasoning (Claude effort / Gemini thinking) | `low` / low | `medium` / medium | `high` / high | `xhigh` / high, plus plan mode |
| Model tier (section 5) | Fast | Balanced | Strong | Strongest (plan) + Strong (do) |
| Plan | None, just do it | 3 to 6 line plan in the reply | Written plan in `PLAN.md`, approved | `PLAN.md` with milestones, approved; `TASKS.md` checklist |
| Tests and gates | `npm run check`, `npm run build` | + `npm test`, one test per new route or form | + tests for every route and form, error paths, `npm run eval` (mock) for AI features, run the app and look at it | + edge cases, eval with at least 10 cases, live eval (capped), accessibility and security checklist, a "rollback" note |
| Review | None | Self-check summary: what changed, how to try it | Self-review against `SPEC.md` with evidence (commands and output), student demo | Independent review against `SPEC.md` (fresh subagent or new session, "skip style"), student sign-off; teacher approves first public deploy (phase L4) |
| Tracking | One-line summary | `BUILD_LOG.md`: start, end, what was done | `BUILD_LOG.md` with phases, times, questions asked | `TASKS.md` ticked live, `BUILD_LOG.md`, `DECISIONS.md`; in Claude Code a goal / Stop hook keeps it going until gates pass |
| Over time | Stops and says so at 20 min | Asks at 45 min | Asks at 2 h | Checkpoints every 30 min; asks at 3 h, never silently continues |
| Who can choose it | Student | Student | Student (AI suggests) | Student with rubric or teacher; teacher ceiling applies |

The level never lowers the platform's **hard rules** (no secrets in the page, class AI only through the backend, the check before deploy). Low is "fewer questions and less ceremony", never "skip safety".

---

## 5. Model tiers and the editors

Model names change every few months, so the rules talk about **tiers**, and one kit file, `tools/build-levels.json`, maps tiers to names per editor. A kit update refreshes the names without touching the rules.

| Tier | Claude Code (today) | Gemini editors (Antigravity, Gemini CLI) | Copilot, Cursor and others |
|---|---|---|---|
| Fast (Low) | Sonnet 5.5 at `low` (Haiku 5.5 if the plan offers only that) | a Flash model, thinking low | the editor's fast or "auto" model |
| Balanced (Medium) | Sonnet 5.5 at `medium` | a Flash model, thinking medium | the default model |
| Strong (High) | Opus 5.5 at `high` | a Pro model, thinking high | the strongest model offered |
| Strongest (Critical) | Opus 5.5 at `xhigh` (Fable 5.2 where the plan has it); `opusplan` is a fair cheaper choice: Opus plans, Sonnet builds | a Pro model, thinking high, plan mode | the strongest model, plan or "ask" mode first |

What the student is told per editor (suggestions only; v2):

| Editor | Where to choose the model | Thinking / effort to pick | Mode to use |
|---|---|---|---|
| Antigravity | model picker in the agent panel | Low/Medium: a Flash model; High/Critical: a Pro model | Low: auto; Medium: default (review diffs); High/Critical: plan mode first |
| Cursor | model picker in the chat box | Low: fast/auto; Medium: default; High/Critical: strongest, thinking on | High/Critical: plan or ask mode first, then agent |
| Claude Code | `/model` | `/effort low`, `medium`, `high`, `xhigh` | High/Critical: plan mode (`Shift+Tab`) first; Critical may use `/model opusplan` |
| VS Code + Copilot | model picker in Chat | fast / default / strongest | High/Critical: plan or ask mode first |
| Gemini CLI | `/model` | Flash for Low/Medium, Pro for High/Critical | High/Critical: plan mode |
| Any other editor | its own picker | "fast", "default", "strongest" | plan first at High/Critical |

The kit writes **no editor settings** and never sets a model. The table lives in `tools/build-levels.json` so model names can change with a kit update.

Rule for the AI: **if the student's editor runs a weaker tier than the level suggests, say so once, and make up for it with process** (more questions, smaller steps, every gate), not by skipping the level.

---

## 6. Choosing the level: the start questionnaire (v2)

**When:** the first message of a new app, or before a big change on an app that has no level yet. It comes **before** the app interview (`INTERVIEW.md`), because the level decides how long that interview is. An app that already has a level skips it (the AI just says "Building at High").

**Step 1. Show the level table** (short, in plain words, filled from `tools/build-levels.json`):

| Level | Good for | Time | Questions | Plan and checks | Suggested for your editor |
|---|---|---|---|---|---|
| Low | a personal page, a quick change | about 10 min | 0 to 3 | just builds; check and build | fast model, low effort |
| Medium | a normal class project | about 30 min | 3 to 6 | short plan; tests for new routes | default model, medium effort |
| High | other people use it, sign-in, saved data, AI that matters | about 90 min | 2 rounds | written plan you approve; tests, AI eval, demo | strongest model, high effort, plan mode |
| Critical | a real institute or business app, under-18 users, e-mail | up to 3 h | 2 to 3 rounds and check-ins | milestones, independent review, teacher OK before first launch | strongest model, highest effort, plan mode |

**Step 2. Ask three things in one message** (with defaults, like the interview):
1. "Which editor are you using? (a) Antigravity (b) Cursor (c) Claude Code (d) VS Code with Copilot (e) other." (The AI often knows already; then it just confirms.)
2. "Which level do you want? If unsure I'll use Medium."
3. "In one line, what is the app?" (only if not already said)

**Step 3. Advise, then confirm.** The AI runs the checklist (seven yes/no points: other users, visitors' data, sign-in, under-18, AI acting alone, e-mail or AWS extras, a real organisation; score 0 = Low, 1 to 2 = Medium, 3 to 4 = High, 5+ = Critical) and says so in one line, for example: "Your app keeps visitors' bookings, so I suggest High; the lowest allowed is Medium." It then shows the **one row** for the chosen level and the student's editor: the model to pick, the effort or thinking setting, plan mode or not, the time, how many questions are coming. The student says yes or picks another level.
- They can go above the advice freely; below it only down to the minimum (visitors' data = at least Medium; sign-in with saved data = at least High).
- The teacher's floor and ceiling (phase L3) limit the choice; the AI says why when a choice is not allowed.

**Step 4. Record it and follow it.** The AI runs `npm run level -- set high` (or the `build_level` tool with `confirm=true`), which writes `"buildLevel"` to `platform.json` and the `Level:` line in `SPEC.md`, and starts `BUILD_LOG.md` (level, editor, model the student said they picked, start time). From here the profile in section 4 applies: the interview length, plan, tests, tracking and review for that level.

**Resolution order:** teacher ceiling > teacher floor > checklist minimum > student's choice > default Medium. `status` prints the result and why ("High: you chose High; teacher floor Medium").

**Per change, not only per app.** A Critical app can still get a Low change ("fix the typo on the About page"): the AI may run one change at a lower profile when it touches no data, sign-in, AI or backend code, and says so. Gates still apply at the project's level at deploy.

**Stored where:** in the project (`platform.json` `buildLevel`, `SPEC.md` `Level:`); on the platform from L3 (`build_level_floor`, `build_level_ceiling` on the project, class defaults in teacher settings; deploy records the level used).

---

## 7. How the level reaches the AI editor

Everything below is kit files, refreshed by the existing kit sync.

1. **`AGENTS.md`: a short "Build level" section** (about 15 lines): read the level from `status` (or `platform.json`), follow `skills/build-levels.md` for that level, run the level questionnaire (section 6) when the project has no level, never go below the minimum or the teacher's floor, and record time in `BUILD_LOG.md`.
2. **`skills/build-levels.md`** (one guide, every editor reads it): the table in section 4 written as instructions, the rubric, the over-time rule, how to resume from `TASKS.md` and `BUILD_LOG.md` in a new session.
3. **`skills/build-level-questionnaire.md`** (all editors): the table, the three questions, the checklist and the wording of the "your row" summary (section 6). Copied into the editors' skill folders with the other kit skills (K7). An optional `review-against-spec` guide tells the AI how to do the Critical independent review in whatever editor it is (a new chat or subagent that has not seen the build, reviewing against `SPEC.md`, "skip style"). No editor settings files are written.
4. **`INTERVIEW.md`:** starts with "run the level questionnaire first if the project has no level", then a line per level for how many rounds, and the extra Critical questions (who must never see the data, what happens if it is down for a day, who approves).
5. **`SPEC.md` template:** `Level:` line; at High and Critical an "Acceptance criteria" list (each one testable) and a "Risks and data" list.
6. **New files the AI writes (student's own, not kit files):** `PLAN.md`, `TASKS.md`, `BUILD_LOG.md`, `DECISIONS.md`, `REVIEW.md` (Critical). Templates in the kit, written only when the level asks for them.
7. **MCP tool `build_level`:** `show` (level, floor, ceiling, why), `suggest` (runs the rubric over `SPEC.md` and `site.json`), `set` (needs `confirm=true` after the student agrees). Same as `npm run level`.
8. **`PROMPTS.md`:** one starter prompt per level ("Build this as a Critical app: ...").

---

## 8. Gates: what `npm run check` enforces per level

Start in **warn** mode for one term (like K6 tests), then block for High and Critical. Low and Medium add nothing new beyond today's rules.

| Gate | Low | Medium | High | Critical |
|---|---|---|---|---|
| Today's check (layout, secrets, baseline) | block | block | block | block |
| `SPEC.md` has a `Level:` line that matches `platform.json` | | warn | block | block |
| Acceptance criteria present (at least 3) | | | block | block |
| `npm test` passes, at least one test per backend route | | warn | block | block |
| `npm run eval` passes when the app uses class AI | | | block (mock) | block (mock, at least 10 cases) |
| `BUILD_LOG.md` exists and has an end entry | | | warn | block |
| `REVIEW.md` from the independent review, no open "must fix" | | | | block |
| Agent with tools uses `needs_approval` for actions that save or send | | warn | block | block |
| Teacher approval of first public deploy (L4) | | | | block |

Deploy sends `{level, gates: {...}, build_minutes}` to the portal (L3) so the teacher sees what was checked.

---

## 9. Protecting cost and the class AI allowance

1. **Building is not paid from the class allowance.** The editor's model is the student's own plan (or free tier). The plan says so in `build-levels.md`, so no one expects the teacher's cap to cover a 3-hour Critical session.
2. **Live AI calls during building** are the only place the class allowance is spent:
   - `npm run eval` keeps using the offline mock by default (today's behaviour).
   - A new `--live` flag is allowed only at High (at most 5 cases) and Critical (at most 20), and prints the estimated cost first from the model's price table (`lambda/gemini.py`, `lambda/bedrock.py`).
   - The existing per-student cap still stops every call at the limit (`ai_proxy.py` answers 429 "Your AI allowance is used up").
3. **Teacher ceiling** (L3) stops "Critical for everything". Class default ceiling recommended: High; Critical by teacher or by the rubric's Critical floor.
4. **The student's own quota.** A 3-hour Critical build can run out of a free plan. `TASKS.md` and `BUILD_LOG.md` make the work resumable in a new session; the AI checkpoints every 30 minutes (a commit or `npm run push`).
5. **No platform-side model spend** in L1 to L4. If a platform-hosted builder is ever added (section 11, later), it gets its own "build allowance", separate from the class AI allowance, with per-level caps.

---

## 10. Measuring whether it works

| What | How | Where |
|---|---|---|
| Time per level vs target | `BUILD_LOG.md` start and end; deploy sends `build_minutes` | Teacher portal Sites table column (L3), export (exports plan) |
| Gate pass rate on first try | `npm run check` result counts per deploy | Deploy record |
| Questions asked | `BUILD_LOG.md` "questions: n" | Same |
| Live quality | Errors in `npm run logs` in the first 7 days, Feedback button count, leads spam | Existing logs, feedback and leads data |
| Level fit | Student or teacher changed the level after building started | Deploy record |
| Kit eval | `starter/eval`: one scenario per level, run per editor; record time, turns, gate pass, verify result | `starter/eval/README.md` results table |

Success after one term: at least 80 percent of builds within 1.5x their time target, High and Critical first-try gate pass at least 70 percent, fewer live errors in Critical apps than in Medium ones.

---

## 11. Phases

| Phase | What | Size | AWS change | Depends on |
|---|---|---|---|---|
| **L1** Kit rules and skills | `AGENTS.md` section, the level questionnaire guide, `skills/build-levels.md`, `tools/build-levels.json` (levels, times, per-editor suggestions), `review-against-spec` guide, `INTERVIEW.md` and `SPEC.md` changes, `PROMPTS.md`, templates for `PLAN.md` / `TASKS.md` / `BUILD_LOG.md` / `REVIEW.md` | M (2 to 3 days of PRs) | None | Fits best alongside K7 (rules into skills); can go first if K7 waits |
| **L2** Command, tool, gates | `npm run level` (show, table, suggest, set), MCP `build_level`, level-aware rules in `check.mjs` (warn mode), `eval --live` with caps, kit eval scenarios per level | M (2 to 3 days) | None | L1 |
| **L3** Teacher floor and ceiling | Teacher settings (class default level, floor, ceiling), per-project override on the project card, `status` returns them, deploy records level, gates and minutes, Sites table column and export | M (3 days) | Lambda code only (new fields on existing DynamoDB items); laptop `sam deploy` via the usual plan/apply, no new resource or permission | L2 |
| **L4** Critical extras | Teacher approves the first public deploy of a Critical project (reuse the approvals pattern from AWS extras), switch gates from warn to block, results table per level | M | Lambda code only | L3, one term of warn data |
| Later (not recommended now) | Platform-hosted builder: the platform runs the agent (Claude on Bedrock or the Claude Agent SDK on the worker) and picks the model and effort itself per level, with a separate build allowance | L | Yes (new resources) | Only if students struggle with their own editors |

---

## 12. Decisions for ani (recommended default in bold)

| # | Question | Options | Recommended |
|---|---|---|---|
| CL-D1 | Who sets the level? | **Decided (ani, 12 Dec): student chooses first from the questionnaire and table; AI advises; checklist minimum and teacher floor/ceiling apply** | Decided |
| CL-D2 | Default level for a new project | Low / **Medium** / High | Medium |
| CL-D3 | Gates: warn or block? | **Warn for one term, then block at High and Critical** / block now / never block | Warn first |
| CL-D4 | Critical needs the teacher's OK before the first public deploy? | **Yes (phase L4)** / no, checklist only | Yes |
| CL-D5 | Model per level | **Decided (ani, 12 Dec): suggestions per editor only (Antigravity, Cursor, Claude Code, others); nothing forced, no editor settings written** | Decided |
| CL-D6 | Live AI evals during building | Never / **High (5 cases) and Critical (20 cases) only, cost shown first** / any level | High and Critical only |
| CL-D7 | Time targets | **Low 10 min, Medium 30, High 90, Critical 180, soft (ask, don't stop)** / hard stops | Soft targets |
| CL-D8 | Class default ceiling | Medium / **High** / Critical | High (Critical by teacher or rubric) |
| CL-D9 | Platform-hosted builder | Now / **later, only if needed** | Later |

---

## 13. Risks and how the plan handles them

| Risk | Handling |
|---|---|
| The AI ignores the profile (editors differ) | Gates in `npm run check`; kit eval per editor measures it |
| Students pick Critical to look serious, then run out of quota | Teacher ceiling; rubric shows why; resumable `TASKS.md` |
| Students pick Low to skip questions on an app with others' data | Rubric floor; check warns when the code uses storage or sign-in below the floor |
| Model names go stale | One JSON file, refreshed with the kit |
| Too much ceremony for beginners | Low and Medium add almost nothing to today's flow |
| Student ignores the suggested model | Fine: it is their choice; the AI says once that process makes up for it, and gates still apply |

---

## 14. Sources

- Anthropic, Effort: https://platform.claude.com/docs/en/build-with-claude/effort
- Claude Code, Best practices (interview, give Claude a check, review against the spec, change model and effort): https://code.claude.com/docs/en/best-practices
- Claude Code, Model configuration (`/effort`, `effortLevel`, aliases, `opusplan`): https://code.claude.com/docs/en/model-config
- Claude Code, Skills (frontmatter `model`, `effort`, `context: fork`): https://code.claude.com/docs/en/skills
- Anthropic blog, Choosing a Claude model and effort level in Claude Code: https://claude.com/blog/claude-model-and-effort-level-in-claude-code
- Google, Gemini thinking (`thinking_level`): https://ai.google.dev/gemini-api/docs/thinking
- Google Antigravity, execution modes (plan mode): https://antigravity.google/docs/cli/modes
- Agent Skills standard: https://agentskills.io/
- Repo files read: `starter/rules/AGENTS.md`, `starter/template/INTERVIEW.md`, `PROMPTS.md`, `PATTERNS.md`, `platform.json`, `starter/build-kit.mjs`, `starter/mcp/server.mjs`, `student/portal-deploy.mjs`, `starter/eval/README.md`, `lambda/ai.py`, `lambda/bedrock.py`, `lambda/student_limits.py`, `lambda/ai_proxy.py`, `config/settings.json`, `docs/future/KIT_PHASE2_PLAN.md`.
