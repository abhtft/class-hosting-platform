# Night runs: Claude Code builds the features you pick

`tools/night.mjs` (`npm run night`) builds features with Claude Code on your laptop while you sleep. You pick what runs, on which model, in a Google Sheet. Every run ends as a **draft PR** for you to review. The script never merges and never pushes to `develop` or `main`.

## The sheet

The Google Sheet **"Night runs - features for Claude Code"** in your Drive lists the features of the platform and Studio. It is also the tracker of all work: every feature has a row, and a row without Order and Model is only tracked, never run:

| Column | Who fills it | What it means |
|---|---|---|
| Order | you | 1 runs first, then 2, and so on. Blank: the row does not run. |
| Model | you | `opus`, `sonnet` or `haiku`. Blank: the row does not run. |
| Effort | you | `low`, `medium`, `high`, `xhigh` or `max`. Blank: the model's default (medium). |
| Repo | Claude | `platform` or `studio`. Blank means platform. |
| Label | Claude | The feature label, like `F-error-pages`. The branch and PR carry it. |
| Feature, State, Next for Ani | Claude | What it is and where it stands. The script only reads them. |
| Plan | Claude | The plan's path in that repo. Blank means `docs/plans/<Label>.md`. |

A row runs **only when Order and Model are both filled**. Leave a row blank if you are not sure about its plan yet. A row with a mistake (Order `two`, Model `gpt`) is skipped and the morning report says why.

Pick features whose plan is decided. A night run never answers a plan's open question for you: it stops and asks in the PR.

## One-time setup

1. **Publish the sheet as CSV**, so the script can read it without signing in: in the sheet, File > Share > Publish to web, pick the sheet's tab and **Comma-separated values (.csv)**, press Publish and copy the link. Anyone who has that link can read the feature list, so keep it to yourself. To stop it, use Publish to web > Stop publishing.
2. **Make the night folder** beside this repo: `../night/`. Copy [tools/night/night.config.example.json](../tools/night/night.config.example.json) there as `night.config.json`, paste the link as `sheetCsvUrl`, and set where each repo is on this laptop. The platform's folder defaults to this checkout; Studio rows are skipped until you set Studio's `dir`. Check Studio's `test` command too: `npm run check` is a starting guess.
3. **Claude Code** must be signed in with your Claude plan (`claude` then `/login` once) and be on your PATH. The script removes `ANTHROPIC_API_KEY` from the run so a key in your environment is not billed; pass `--use-api-key` only if you want the key used.
4. **GitHub CLI** (`gh`, signed in) is optional. With it the script opens each draft PR. Without it the report gives a link to open the PR yourself, and you delete a night branch once its PR is merged or closed.

## Check before the first night

```
npm run night -- --dry-run
```

It reads the sheet and prints the rows that would run, in order, with the exact `claude` command for each, and the rows it skips and why. It changes nothing. Then watch one real row:

```
npm run night -- --only F-error-pages --max-rows 1
```

## Start it every night at 11:55 PM

Windows Task Scheduler starts it. Run this once in a Command Prompt, with your own path:

```
schtasks /Create /SC DAILY /ST 23:55 /TN "Claude night run" /TR "cmd /c cd /d C:\path\to\class-hosting-platform && npm run night >> ..\night\task.log 2>&1"
```

The laptop has to be on and not asleep at 11:55 PM: set sleep to Never while plugged in, or in Task Scheduler open the task > Conditions and tick "Wake the computer to run this task". To stop the nightly start: `schtasks /Delete /TN "Claude night run"`.

## What a night does

For each picked row, lowest Order first:

1. Skips the row if an earlier night PR for it is still open, so you review one checkpoint at a time.
2. Skips it if the plan file is not on the repo's base branch (`develop` for the platform, `main` for Studio).
3. Makes a fresh worktree from the base branch on a new branch `claude/<Label>-night-<date>`.
4. Runs Claude Code once (`claude -p`) on your Model and Effort with [tools/night/rules.md](../tools/night/rules.md): build the **next unfinished checkpoint** of the plan, stop there, never guess an open decision, commit only on this branch.
5. Runs the repo's tests, pushes that one branch and opens a **draft PR** to the base branch with the checkpoint, a summary, the test result and any questions.

Limits per night: 4 rows, no new row after 06:00, and per row 80 turns, 90 minutes and Claude Code's own size estimate of $6. Change them with `--max-rows` and `--stop-at`. If a model's limit is reached, later rows on that model wait for another night; a session or weekly limit ends the night. If you turned on paid usage credits, a run may draw on them when a limit is reached, so check that setting.

## In the morning

- **Report:** `../night/reports/<date>.md`, one line per row with the PR link, and questions from the run.
- **Logs:** `../night/runs/<date>-<repo>-<label>/` keeps the brief, Claude Code's JSON result, the test output and the PR text.
- A run that stopped early keeps its worktree in `../night/worktrees/` so you can look. Remove it with `git worktree remove <path>` when done.

Review and merge the draft PR as usual. Leave the row picked and the next night builds the next checkpoint.

## Plans

A row needs its plan in the repo. Studio's plans are already in `docs/`. Platform plans go in `docs/plans/<Label>.md` (see [docs/plans/README.md](plans/README.md)).

## What keeps a run safe

The run's tools are limited by an allow list and a deny list: no `git push`, branch switching, `gh`, AWS, package installs, `curl` or web access. These lists stop mistakes, not a determined run: tests need `node` and `python`, which can do anything. The real guard is that each run works in its own worktree on its own branch, and nothing reaches `develop` or `main` until you merge the draft PR.
