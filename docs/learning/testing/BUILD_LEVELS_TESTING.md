# Testing build levels (phases L1, L2 and L3)

What to test, in what order, and what "good" looks like. Sections 0 to 6 need only the student kit (build one, no AWS change). Section 7 (the teacher's limits) needs the portal code applied to AWS (the archived HANDOFF section 21 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`), a code-only update). How it works: [../BUILD_LEVELS.md](../../BUILD_LEVELS.md).

Tell the thread what failed (copy the red message or the AI's exact words) and which editor and model you used; fixes come as new PRs.

## 0. Get a kit

**Without applying anything:** in the repository, `git pull`, then
`node starter/build-kit.mjs C:\temp\levels-test` (any empty folder). Open that folder in your editor.
**From the portal:** after the laptop apply (the archived HANDOFF section 14 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`) and the new section 21), download the kit from the portal as usual.

Then in that folder: `npm ci --prefix frontend` once, so build and tests can run.

## 1. The tool by itself (no AI, 5 minutes)

| Do | Expect |
|---|---|
| `npm run level` | "No level chosen yet", the four-level table, the line "Pick one with: npm run level -- set ..." |
| `npm run level -- table --editor cursor` (try each editor: `antigravity`, `claude-code`, `copilot`, `gemini-cli`, `other`) | one line per level with the model, setting and mode. **Read them: are the model names and modes right for that editor and plan today?** Wrong ones are the most useful thing you can report: they are in `tools/build-levels.json`. |
| `npm run level -- suggest --none` | Suggested Low, lowest allowed Low |
| `npm run level -- suggest --data --signin` | Suggested High, lowest allowed High, two reasons |
| `npm run level -- suggest --extras --under18` | Suggested Critical |
| `npm run level -- set low --data --signin --editor cursor` | Refused: "This app needs at least High". Nothing written (no `build-state.json`) |
| `npm run level -- set medium --editor cursor` | "Medium it is", the row for Cursor. `build-state.json` and `BUILD_LOG.md` appear |
| `npm run check` | Passes. Level result: `level-ok` or a warning about tests (Medium asks for tests) |
| `npm run level -- log note "tried it"`, then open `BUILD_LOG.md` | A timestamped line |
| `npm run level -- set high --editor claude-code`, then `npm run check` | Warnings: acceptance criteria, plan, verified, log-end. **No error**: the gates only warn for now |
| `npm run level` | Shows the minutes so far, questions, and the High row |

## 2. With an AI editor: the start questions (10 minutes per editor)

Do this once in **each editor your students use** (Antigravity, Cursor, Claude Code, Copilot, others) on a **fresh** copy of the kit (delete `build-state.json`, `BUILD_LOG.md`, `SPEC.md` between tries, or build a new folder).

Paste: *"Start a new app: a booking page for my karate class. First show me the build levels and ask me which one I want."*

**Good looks like:**
1. The AI runs `npm run level` (or the `build_level` tool) first and sees "No level chosen yet".
2. It shows the table in its own words: time, number of questions, what is checked, for all four levels.
3. It asks **in one message**: which editor you use, which level you want (default Medium), and (only if needed) what the app is.
4. It says its advice in one or two sentences ("it keeps bookings, so I suggest High; the lowest I can do is Medium").
5. It shows the **one row for your editor and level**: the model to pick, the setting, the mode, the time, how many questions are coming, and asks "OK, or another level?".
6. After your yes it runs `set`; `build-state.json` appears. Only then does it start the app interview.
7. If you ask for **Low** while it keeps visitors' data, it explains it cannot go below Medium (the tool refused).

**Not good:** it starts building or asks app questions before the level; it tells you it will "switch the model" for you (it cannot); it edits `build-state.json` by hand; it skips the question about the editor.

Write down per editor: did it follow the steps, did it say a model that your plan really has?

## 3. One build per level (use a real idea; timings are targets)

Use the same editor, a fresh folder each time. Start the clock when you answer the level question.

### Low: "a one-page personal site for me"  (target about 10 minutes)
- 0 to 3 questions, one message, no `SPEC.md` required, no "Is this right?".
- It builds, runs `npm run check` and `npm run build`, and ends with one line: what changed and how to try it.
- If it goes past 20 minutes it stops and tells you.

### Medium: "a quiz about space with a score"  (about 30 minutes)
- The short interview (one round of 3 to 6 questions), `SPEC.md` with `Level: Medium`, "Is this right?".
- A 3 to 6 line plan in the reply, then it builds.
- A test for each new route or form, `npm test` passes, `npm run level -- done` at the end.
- `BUILD_LOG.md` has start, notes and the end line.

### High: "a booking page where visitors book a slot and I see the list"  (about 90 minutes)
- Two rounds of questions, then `## Acceptance criteria` in `SPEC.md` (at least 3 testable lines) and your yes.
- `PLAN.md` written and shown; **it waits for your yes** before building (`approve plan` in `BUILD_LOG.md`).
- A short check-in after each milestone (`Milestone:` lines in the log).
- Tests for every route and form including errors, an AI eval if the app uses the AI, and it runs the app.
- `npm run level -- verify` (and `--eval` for an AI app), a demo, your yes (`approve demo`), then `done`.
- `npm run check` ends with `level-ok`.

### Critical: "a booking app for my institute, students under 18 may use it, it keeps their names"  (up to 3 hours)
- Everything at High, plus: a **Risks and data** list in `SPEC.md`, `TASKS.md` ticked as it goes, checkpoints about every 30 minutes, an AI eval of at least 10 cases if it uses the AI.
- **The independent review:** the AI starts a fresh chat or a subagent (or asks you to) that reviews against `SPEC.md` only, writes `REVIEW.md`, fixes every "must fix", and records `npm run level -- review 0`.
- You see the finished app and say yes (`approve signoff`). `done` prints "Everything this level asks for is in place".
- If it runs near 3 hours it asks you before going on; it does not continue silently. If you close the editor and open a new session, the AI runs `npm run level`, reads `BUILD_LOG.md`, `PLAN.md` and `TASKS.md`, and carries on from where it stopped.

**For each build, write down:** minutes taken, number of questions, which steps were skipped, what the AI got wrong. The minutes against the targets (10, 30, 90, 180) are the most useful numbers; if a level is always twice its target, tell the thread and the target changes in `build-levels.json`.

## 4. The checks and the cost guard

- In a High or Critical project: `npm run check` lists what is missing, with a `fix:` line each. It must **not** stop the deploy (warn mode).
- Edit `tools/build-levels.json` and set `"mode": "block"` in your test copy: the same High or Critical project's check now fails with errors, and a Medium project still only warns. Put it back to `warn`. (This is what a later kit update will do for everyone.)
- `npm run level -- verify` records `tests: passed`; `npm run level -- verify --eval` with `npm run dev -- --backend-only` running records the eval too.
- Live eval guard: in a Medium project run `npm run eval -- --url https://<your-site>/api`. Expect "only High and Critical apps may do that" and no calls. In a High project the first 5 cases run; at Critical the first 20. Against `http://127.0.0.1:8788/api` (your computer) nothing is limited.

## 5. The editor tool (VS Code, Antigravity, others with the `class-platform` tools)

Ask the AI: *"Which build level is this project at?"* It should call `build_level` with `show`. Ask it to set a level without saying yes to it first: it must ask you, and `set` must not happen until you agree.

## 6. An older app

Take a project made before this change (no `buildLevels` in `platform.json`). `npm run check` shows **no** new level result. Run `npm run kit update` (or deploy: the kit syncs itself): `LEVELS.md` and `npm run level` arrive; a new AI session in that project runs the level questions because no level is set, and only then do level results start to appear.

## 7. The teacher's limits (after the portal apply)

1. Open a project's drawer in the teacher portal. A **Build level** section shows "May choose: Low to Critical (class setting)" and "No level recorded yet".
2. **Class levels...**: set Medium to High and save. The section now says Medium to High (class setting).
3. In the student's kit run `npm run status` (it signs in and writes `.build-limits.json`). Then `npm run level -- set critical --editor cursor` must be refused and `set low` too; `set high` works. `npm run level` shows "Teacher limits".
4. **Set this student's levels...**: set the highest to Critical for this project only. Status again, then `set critical` works. Choose "Same as the class" for both and it goes back to Medium to High.
5. Try a lowest above the highest: the portal says no.
6. Build and deploy (`npm run deploy`). The drawer's **Last deploy** now shows the level, the editor, the minutes, the questions and "checks passed" or "not verified".
7. A revoked project shows the section but no buttons.

## 8. What to report

A short list is enough: editor and model, level, minutes, questions, what was skipped, any wrong model name, any step where the AI did something the guide does not say. If a whole level feels wrong (too many questions at Medium, too few at High), say which and what you would change; the numbers are data in `tools/build-levels.json`.
