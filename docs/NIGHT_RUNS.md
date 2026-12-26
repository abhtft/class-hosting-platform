# Night runs: Claude Code builds the features you pick

`tools/night.mjs` (`npm run night`) builds features with Claude Code on your laptop while you sleep. You pick what runs, on which model, in a Google Sheet. Every run ends as a **draft PR** for you to review. The script never merges and never pushes to `develop` or `main`.

## The sheet

The Google Sheet **"Night runs - features for Claude Code"** in your Drive lists the features of the platform and Studio. It is also the tracker of all work: every feature has a row, and a row without Model and Effort is only tracked, never run:

| Column | Who fills it | What it means |
|---|---|---|
| Date | the AI tools | the day the row's work last moved; the newest rows are at the top |
| Order | you, optional | 1 runs first, then 2, and so on. Numbered rows go before all others. Use it only to overrule Priority. |
| Model | you, dropdown | `Opus 5.6`, `Sonnet 5.6` or `Haiku 5.5`. Blank: the row does not run. |
| Effort | you, dropdown | `low`, `medium`, `high`, `xhigh` or `max`. Blank: the row does not run. |
| Repo | Claude | `platform` or `studio`. Blank means platform. |
| Label | Claude | The feature label, like `F-error-pages`. The branch and PR carry it. |
| Feature, State, Next for Ani | Claude | What it is and where it stands. The script only reads them, and runs a row only when State says work is left. |
| Plan | Claude | The plan's path in that repo. Blank means `docs/plans/<Label>.md`. |
| Priority | Claude, you may change it | `Critical`, `High`, `Medium` or `Low`. It sets the order of the night. Blank goes last. |
| Who | Claude, you may change it | Who feels the change most: `Visitor`, `Client`, `User`, `Owner/Admin` or `Internal`. It says whose sign-in to test with. |

**Priority.** `Critical`: data or an enquiry is lost, a site or bot is down, or a security hole. `High`: a main task fails or misleads people, with no loss. `Medium`: it works, with friction. `Low`: polish.

**Who.** `Visitor`: someone on a published site, or a customer of a bot. `Client`: the business, in the client app. `User`: the person who builds a site or a bot. `Owner/Admin`: runs the platform. `Internal`: our own tools and process.

**Filling Model and Effort is the only switch**: that row runs the next night. Clear either one to stop it. A row with a mistake (only one of the two filled, Order `two`, Model `gpt`) is skipped and the morning report says why.

A finished row keeps its Model and Effort, so State is checked too: the row runs only when State is blank or says `planned`, `in progress`, `building` or `not started`. A row that says `Released`, `Deployed` or `PR open` and nothing else is skipped, and the report says so.

## The order of a night

1. **One after another**, never side by side. All rows you picked run; there is no limit.
2. **Order** first (1, 2, 3...), then **Priority**: Critical, High, Medium, Low. Equal rows run as they stand in the sheet.
3. **Each feature is built on top of the last one that finished well** in the same repo. An unfinished feature, or one with failing tests, is left on its own branch and the next one starts from the feature before it.
4. When the plan limit or the time runs out, the rows that are left keep their place for the next night. The most urgent work is done by then.

This is why the pull requests do not collide, and why the **last** one of a repo holds the whole night: its one CI run tests everything together. Merging it marks the others as merged. The price: to drop a feature from the middle, its commits are taken out of the last branch and CI runs once more.

Decide on a night's pull requests before the next night. A new night starts from `develop`, so work that is still waiting is not in it.

## Before a night

Saying "put it in the night run" starts this, not the build:

1. **Discuss it** until Ani and the AI tool both think it is right. The tool says what it would do differently.
2. **Write the plan** with every decision taken and its phases, in `docs/plans/<Label>.md`, and merge it to `develop`. Nothing may be left that needs Ani during the night.
3. **Add the row** to the sheet. Ani fills Model and Effort; that queues it.

If a feature is too big for one night, split it before queueing, so that each piece can be tested on its own.

The night builds the **whole plan**, phase by phase, with its documentation and a "How to test" section. The next day Ani tests it and keeps it (merge) or drops it (close the PR).

## Run it in the cloud, without the laptop (recommended)

A [Claude Code Project](https://code.claude.com/docs/en/claude-projects) can do the night run on Anthropic's machines, so the laptop can stay off. The first night ran on 25 December 2026: eight features, side by side, of which four collided. Since then they go one after another.

1. In the project at claude.ai/code, add both repos (the platform and Studio) and check that the Google Sheets connector is connected on your claude.ai account. The sheet does not need to be published.
2. Merge the branch with this guide into `develop` first: the project's threads read the repo's default branch.
3. Send the project this message once. If it has an older one, ask it to replace that scheduled task, so that only one runs:

```
Every night at 11:55 PM Asia/Kolkata, run the night sheet as a scheduled task.
Read the tabs "deploy" and "studio" of my Google Sheet "Night runs - features for Claude Code".
Find columns by their header, not by their letter.
Pick every row with Model and Effort both filled whose State says work is left. There is no limit on the number.
Skip a row whose plan is not on develop or whose night PR is open and finished; continue an unfinished one on its branch.
Sort them: numbered Order first, then Priority (Critical, High, Medium, Low, blank last), then sheet order, "deploy" before "studio".
Run them ONE AFTER ANOTHER. Start the next thread only when the one before has pushed its work, opened its PR and its tests are done. Never run two at once.
The first feature of a repo starts from the newest develop. Each later one starts from the branch of the last feature of that repo that is fully built with passing tests.
Do not build on an unfinished or failing one: leave it on its own branch and start from the one before it.
Each thread uses the row's Model and Effort, builds the whole plan and writes "How to test". It follows tools/night/rules.md, except that
it runs in the cloud, pushes its own branch claude/<Label>-night-<date> and opens a draft PR into develop. The PR says which branch it is built on.
After each feature write its State and "Next for Ani" at once, so that a night that ends early leaves the sheet right.
If a usage limit stops you, leave the remaining rows as they are for the next night.
At the end report in order: what was built, what was skipped and why, and the last branch of each repo, which holds the whole night.
Never change Order, Priority, Who, Model or Effort. Never merge, deploy or run AWS commands.
```

The Project documentation says a task can ask for its own model. It does not say the same for effort: threads take the effort set in Project settings > General. After the first run, open a thread and check which model and effort it used.

The rest of this guide is for the laptop script, the fallback.

## One-time setup

1. **Publish the sheet as CSV**, so the script can read it without signing in: in the sheet, File > Share > Publish to web, pick a tab and **Comma-separated values (.csv)**, press Publish and copy the link. Do it for the `deploy` tab and the `studio` tab. Anyone who has that link can read the feature list, so keep it to yourself. To stop it, use Publish to web > Stop publishing.
2. **Make the night folder** beside this repo: `../night/`. Copy [tools/night/night.config.example.json](../tools/night/night.config.example.json) there as `night.config.json`, paste the two links into `sheetCsvUrl` (one link on its own also works), and set where each repo is on this laptop. The platform's folder defaults to this checkout; Studio rows are skipped until you set Studio's `dir`. Check Studio's `test` command too: `npm run check` is a starting guess.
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

For each picked row, in the order above:

1. Skips the row if an earlier night PR for it is still open, so you decide on one before the next.
2. Skips it if the plan file is not on the repo's base branch (`develop` for both repos).
3. Makes a fresh worktree on a new branch `claude/<Label>-night-<date>`, from the last feature of the night that finished well in that repo, or from the base branch.
4. Runs Claude Code once (`claude -p`) on your Model and Effort with [tools/night/rules.md](../tools/night/rules.md): build **everything in the plan that is still unbuilt**, phase by phase, never stopping to ask, and write "How to test" in the plan.
5. Runs the repo's tests, pushes that one branch and opens a **draft PR** to the base branch with what was built, a summary, the test result and any questions.

Limits: no new row after 06:00, and per row 80 turns, 90 minutes and Claude Code's own size estimate of $6. Change them with `--max-rows` and `--stop-at`. If a model's limit is reached, later rows on that model wait for another night; a session or weekly limit ends the night. If you turned on paid usage credits, a run may draw on them when a limit is reached, so check that setting.

## In the morning

- **Report:** `../night/reports/<date>.md`, one line per row with the PR link, and questions from the run.
- **Logs:** `../night/runs/<date>-<repo>-<label>/` keeps the brief, Claude Code's JSON result, the test output and the PR text.
- A run that stopped early keeps its worktree in `../night/worktrees/` so you can look. Remove it with `git worktree remove <path>` when done.

Test with "How to test" in the plan, then merge the draft PR to keep the feature or close it to drop it. If a run ran out of time or limit, the report says what is left; merge what is there and the next night continues, with a State such as `In progress: phases 1 and 2 merged`.

## Plans

A row needs its plan in the repo. Studio's plans are already in `docs/`. Platform plans go in `docs/plans/<Label>.md` (see [docs/plans/README.md](plans/README.md)).

## What keeps a run safe

The run's tools are limited by an allow list and a deny list: no `git push`, branch switching, `gh`, AWS, package installs, `curl` or web access. These lists stop mistakes, not a determined run: tests need `node` and `python`, which can do anything. The real guard is that each run works in its own worktree on its own branch, and nothing reaches `develop` or `main` until you merge the draft PR.
