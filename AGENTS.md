# Rules for AI tools working in this repository

These rules are for every AI tool that opens branches or pull requests here (Claude, Claude Code, Antigravity and others). `CLAUDE.md` and `GEMINI.md` import this file.

## Feature labels and FEATURES.md

1. **Every piece of work has one feature label** from [FEATURES.md](FEATURES.md), like `F-preview`. Use the existing label when the work belongs to a feature already listed. For new work, make a short new one: `F-` and one to three lowercase words joined by hyphens.
2. **Put the label in the branch name and the PR title.** Branch: `<prefix>/F-<label>-<short-name>`, for example `claude/F-preview-make-live`. PR title: starts with `[F-<label>]`, for example `[F-preview] Make live and Undo in the portal`.
3. **Update FEATURES.md in the same PR.** Add a row for a new feature at the top, or update the existing row: date started, the label and a one-line gist, state, PR numbers with the tool that opened them, and the next step for Ani. Keep it newest first, one line per feature, and update the "Last checked" line.
4. **Fill in the Feature section of the PR template:** the label, the state the PR leaves the feature in, and what comes next.
5. PRs target `develop`, the default branch. Ani merges.
6. **Keep the tracker sheet current (very important).** The Google Sheet "Night runs - features for Claude Code" has one row for every feature of the platform (tab `deploy`) and Studio (tab `studio`), including plan-only, parked and side work. Add the row when work starts and update State and Next for Ani when they change. Never fill or change Order, Model or Effort unless Ani asks: a row with Model and Effort runs at night. Keep State honest: a finished feature must not read as `planned` or `in progress`. When `FEATURES.md` has a feature the sheet lacks (a tool without Drive access added it), add the row. If your tool cannot reach the sheet, say in the PR that the sheet still needs the row.
7. **"Night run" means the whole feature.** When Ani says something should go in the night run: discuss it until you both think it is right, saying plainly what you would do differently; write the plan with every decision and its phases; get it onto `develop`; add the sheet row and leave Model and Effort to Ani. The night builds all of it, phase by phase, with docs and a "How to test" section, without waiting for input. Night runs go to the cloud (Ani's Claude Code Project), not the laptop. How: [docs/NIGHT_RUNS.md](docs/NIGHT_RUNS.md).
