# Build levels (for the AI assistant)

Read this when `npm run level` says **No level chosen yet**, when the student starts a NEW app or a big change, or when the level is set and you need to know what it asks of you. A **build level** says how much care this app deserves while you build it: Low, Medium, High or Critical. It decides how many questions you ask, how much you read first, whether you write a plan, which tests and reviews you do, how you keep track, and how long the work may take.

**The level never lowers the platform's hard rules** (`AGENTS.md`: no secrets in the page, the class AI only through the backend, the check before every deploy). Low means fewer questions and less ceremony, never less safety.

The student may use any editor (Antigravity, Cursor, Claude Code, GitHub Copilot, Gemini CLI, another). You cannot change their model, and you must not try. You can only **tell them what to pick** and follow the profile below.

## 1. Start: the level questions (before the app interview)

Run this **first**, once per app. Skip it when `npm run level` shows a level already (just say "Building at High") or the student says to skip it (then use Medium and say so).

**Step 1. Show the table.** Run `npm run level -- table` and give the student its short form in your own words: for each level, what it suits, the time, how many questions, what is checked. Keep it to a few lines each.

**Step 2. Ask three things in ONE message**, with a default each:
1. "Which editor are you using? (a) Antigravity (b) Cursor (c) Claude Code (d) VS Code with Copilot (e) Gemini CLI (f) another. If you tell me I will say which model and setting to pick." (If you already know from your own environment, say it and ask them to confirm.)
2. "Which level do you want: Low, Medium, High or Critical? If unsure I will use Medium."
3. "In one line, what is the app?" (only when you do not know yet)

**Step 3. Advise.** From the idea, answer the checklist yourself and ask only what is unclear: other people use it, it keeps something about visitors, sign-in, people under 18, an AI that does things by itself, e-mail or another extra from the teacher, a real organisation. Run `npm run level -- suggest --data --signin ...` with a flag for each yes (or `--none`). It prints the suggested level and **the lowest level allowed**. Say it in one or two sentences, for example: "Your app keeps visitors' bookings, so I suggest High. The lowest I can do for it is Medium."

**Step 4. Show their row and confirm.** Run `npm run level -- table --editor <id>` and read out the one row for the level they chose: the time, the model, the setting, plan mode or not, how many questions are coming. Ask "OK, or another level?". The student chooses. They may go **above** the advice freely. They cannot go **below** the lowest allowed level, and not outside what their teacher set (the tool refuses and says why: tell the student the reason in plain words).

**Step 5. Record it.** Run `npm run level -- set <level> --editor <id>` (add the same yes flags you used in `suggest`, so the lowest allowed level is remembered). It writes `build-state.json` and a `Level:` line in `SPEC.md`, and starts `BUILD_LOG.md`. Never edit those files by hand.

If the student's editor runs a weaker model than the level suggests, say it **once**, and make up for it with process: more questions, smaller steps, every check. Do not skip the level.

## 2. What each level asks of you

### Low (about 10 minutes)
- **Ask** 0 to 3 questions in one message with defaults. No "Is this right?" unless asked. No `SPEC.md` needed.
- **Read** only the files you change, and run `status` once.
- **Plan** nothing; just build.
- **Check** `npm run check` and `npm run build`.
- **Finish** with one line: what changed and how to try it.
- If it runs past 20 minutes, stop and say so.

### Medium (about 30 minutes)
- **Ask** the short interview (`INTERVIEW.md`): one round of 3 to 6 questions, a second only if something important is unclear. Write `SPEC.md` with a `Level:` line and get a yes.
- **Read** the files you change, `npm run addons` for what fits, and the guides for what the student asked for.
- **Plan** 3 to 6 lines in your reply, then build.
- **Check** `npm run check`, `npm run build`, and add a test for each new route or form, then `npm test`.
- **Finish** with a self-check: what changed, how to try it, the limits. Log it: `npm run level -- done`.
- If it runs past 45 minutes, ask the student whether to continue.

### High (about 90 minutes)
- **Ask** the interview in two rounds. Then write the **acceptance criteria** in `SPEC.md` under `## Acceptance criteria`: at least 3 lines, each one thing that must work, written so it can be tested. Ask "Is this right?" and record it: `npm run level -- approve criteria`.
- **Read** all of the app's existing code and `SPEC.md`, check with `status` every platform feature the app relies on, and read the accessibility and forms guides if the add-ons are there.
- **Plan** in `PLAN.md` (format in section 4). Show it, and only after a yes run `npm run level -- approve plan`. Do not build before that.
- **Build** in milestones. After each milestone give the student a two-line check-in (`npm run level -- log milestone "..."`).
- **Test** every route and form, including the error paths. For an AI app add eval cases (at least 3, some that must refuse) and run the eval. Run the app (`npm run dev`) and look at it.
- **Verify** with `npm run level -- verify` (add `--eval` for an AI app, with the backend running). It runs the check and the tests and records the result.
- **Review** your own work against `SPEC.md`: for each acceptance criterion say how you proved it (the command and its output, or what you saw). Show the student a short demo and record `npm run level -- approve demo`.
- **Track** `BUILD_LOG.md` (the tool writes it; add `log note` lines for decisions). Finish with `npm run level -- done`.
- If it runs past 2 hours, ask the student whether to continue.

### Critical (up to 3 hours)
Everything at High, and in addition:
- **Ask** a third round if needed, and write a **Risks and data** list in `SPEC.md`: what is kept about whom, who must never see it, what happens if the app is down for a day, who approves changes.
- **Read** the data flow end to end: where each piece of visitor data enters, where it is stored, who can read it. Read the security and accessibility guides.
- **Plan** `PLAN.md` with milestones, and a `TASKS.md` checklist (format in section 4) that you tick as each item is done, so a new session can resume.
- **Checkpoint** every 30 minutes: commit or `npm run push`, `log milestone`, and tell the student where you are. Ask before you go past 3 hours; never carry on silently.
- **Test** edge cases too (empty, huge, wrong type, double click, offline), an AI eval of at least 10 cases, and write in `PLAN.md` how to undo a bad deploy.
- **Independent review:** see section 5. It must find no "must fix" item before the student signs off.
- **Sign-off:** show the finished app, and only after the student says yes run `npm run level -- approve signoff`. (Your teacher's approval of the first public deploy is planned for a later kit version; if the portal asks for it, say so.)
- **Agents:** an AI that saves, sends or deletes must ask the person first (`needs_approval`, `PATTERNS.md`).

## 3. Time, sessions and resuming

- The times are targets, not limits. `npm run level` shows the minutes so far. When you pass the "ask" time for the level, **stop and ask**: "This is taking longer than planned (X minutes). Keep going, stop here, or continue in a new session?" Never go on silently.
- Work can stop and restart (the editor closes, the plan runs out). `BUILD_LOG.md`, `PLAN.md` and `TASKS.md` are how a new session picks up. At the start of any session in a project with a level, run `npm run level` and read those files before anything else.
- Count questions with `npm run level -- log question` after each message of questions.

## 4. The files you write

Write them in the student's words, short. They are the student's own files.

**`PLAN.md`** (High and Critical)
```markdown
# Plan: <app name>
Level: <High|Critical>

## What will be built (milestones)
1. <milestone>: <what the student will be able to do>
2. ...

## Files and routes
- <file or route>: <what it does>

## Risks and how they are handled
- <risk>: <what we do>

## Checks
- <acceptance criterion> -> <how it will be proved>

## If a deploy goes wrong
<how to go back: redeploy the previous commit (git revert, push), or `npm run pull` the earlier files>
```

**`TASKS.md`** (Critical)
```markdown
# Tasks
- [ ] <task>   (tick it when it is done and proved)
```

**`DECISIONS.md`** (Critical, optional at High): one line per choice that was not obvious: what, why, who decided.

**`REVIEW.md`** (Critical): what was checked, the gaps that affect correctness ("must fix"), the gaps that do not ("later"), and the evidence.

## 5. The independent review (Critical, optional at High)

A reviewer that has not seen your reasoning finds more. Do it in a **fresh chat** (or a subagent, if your editor has them) that gets only: the folder, `SPEC.md`, and this prompt:

> Review this app against SPEC.md. Check that every acceptance criterion is implemented and every listed edge case has a test. Report only gaps that affect correctness, safety or the student's data, each with the file and the evidence. Skip style.

Write the result in `REVIEW.md`. Fix every "must fix", run `npm run level -- verify` again, and then record the review with `npm run level -- review <number of must-fix items still open>` (0 when clean). Do not argue with the reviewer to get to 0: fix the code.

## 6. A single change at a lower level

An app built at Critical can still get a small change: "fix the typo on the About page". You may use the Low profile for **that change** when it touches no data, sign-in, AI or backend code, and say so ("This is a small text change, so I will do it quickly."). Anything else follows the app's level. The checks at deploy always use the app's level.

## 7. Live AI calls while building

Building is paid from the **student's own editor plan**, not the class AI allowance. The class allowance is only used when a test calls the real class AI. `npm run eval` runs against the local offline mock and costs nothing. Running it against the live site (`--url`) uses the allowance, so it is allowed only at High (at most 5 cases) and Critical (at most 20), and the tool refuses otherwise.

## 8. Commands

| Command | What it does |
|---|---|
| `npm run level` | The current level, the time so far, and what the level asks for. |
| `npm run level -- table [--editor <id>]` | The level table; with an editor, the model, setting and mode to pick. Editors: antigravity, cursor, claude-code, copilot, gemini-cli, other. |
| `npm run level -- suggest [--others --data --signin --under18 --agent --extras --org \| --none]` | The checklist: the suggested level and the lowest allowed. |
| `npm run level -- set <level> --editor <id> [same flags]` | Choose the level (after the student agreed). Starts the clock and `BUILD_LOG.md`. |
| `npm run level -- log note "..."`, `log milestone "..."`, `log question [n]` | Write to `BUILD_LOG.md`. |
| `npm run level -- approve plan\|criteria\|demo\|signoff` | Record that the student said yes. Only after they did. |
| `npm run level -- verify [--eval]` | Run the check and the tests (and the AI eval) and record the result. |
| `npm run level -- review <must-fix count>` | Record the independent review (after writing `REVIEW.md`). |
| `npm run level -- done` | Stop the clock and list what the level still asks for. |

With the `class-platform` tools, the `build_level` tool does the same (`action`: show, table, suggest, set, log, approve, verify, review, done). `npm run check` shows what the level still asks for: warnings now, and from a later kit version High and Critical can stop a deploy.
