# Weekly document upkeep (the Thursday night run)

> **Zone: Reference** (how the documents are kept). A repeatable runbook for the weekly night job, **Thursday 1:30 AM IST** (scheduled by the project's coordinator), so that Sunday's apply starts from tidy documents. Any session can also run it by hand. The zones and rules are in [README.md](README.md) section 2.0 and section 4.

## 0. Ground rules for the run

- **Documents only.** Change files under `docs/`, `HANDOFF.md`, the tests that check documents, and the project files copies. Never change code, `template.yaml`, `config/` or the student kit (a kit change needs a new kit version).
- **Never run AWS `plan` or `apply`**, never `setup.mjs` against an account. The owner runs plan and apply on the laptop on Sunday.
- **List, don't delete.** Anything that looks wrong (duplicate, stale, broken) goes in the report. The only files that may disappear are **Moved** pointers whose old path nobody names any more (step 5), and that removal is listed too. Plans are archived, never deleted.
- **Never mark a plan Dropped by yourself.** Only when the owner said so (a thread message or a decision card). Otherwise list it as "looks abandoned?".
- **One pull request** per run, docs only, on the run's own branch, against `develop`. Merge it when CI is green and no other open pull request touches the same files (project rule: merge in order with CI green); otherwise leave it open and say why in the report.
- Owner rules to respect while writing: real-AWS testing is batched (one combined checklist per 3 to 5 features; token, login, IAM and money features tested on their own), at most **3 features in progress**, one apply per week on Sunday.

## 1. Gather what happened this week

1. `git fetch origin develop` and read `git log --oneline <last run's commit>..origin/develop` (work merges to `develop`; `main` only gets the Sunday release, see [ENVIRONMENTS.md](ENVIRONMENTS.md)) (the last run's commit is in the previous report and in the top line of [WORK_TRACKER.md](WORK_TRACKER.md)).
2. List the pull requests merged since the last run (feature work merges to `develop` since 14 Dec; releases go `develop` to `main`): `gh api "search/issues?q=repo:abhtft/class-hosting-platform+is:pr+is:merged+merged:>=<date>&per_page=100"`. Do the same for `margdarshak-sites/Studio`.
3. List the open pull requests (same query with `is:open`) and which of them touch `HANDOFF.md`, `FEATURES.md`, `CHANGELOG.md` or `docs/README.md` (`gh api repos/<repo>/pulls/<n>/files`). Do not edit a file that many open pull requests also edit unless the run needs it (it would hand them merge conflicts); list it instead.
4. Read the project memory notes changed this week (plans and decisions the owner made in threads).
5. Ask: did ani apply on Sunday? Evidence: a thread message, the tracker, or a `DEPLOY-LOG.md` line. If unsure, treat nothing as applied and say so.

## 2. Plans: update headers, archive what is finished

For every file in [future/](future/README.md) and [notes/](notes/README.md):

1. Check its one-line `**Status:**` header against what merged (step 1). Change Planned to Building when a phase merged; update the "open" part.
2. **Built** (every wanted phase merged, and applied if it touches AWS): make sure a reference page describes the behaviour (write or extend one if not: present tense, only what is built). Then archive the plan:
   - `git mv docs/future/X.md docs/archive/plans/X.md` (notes go to `docs/archive/notes/`).
   - Add the banner as line 3: `> **Archived <date>.** <why, one line>. What is true today: [<reference page>](...). Kept as the record of what was decided and why; git keeps the history.`
   - Add a row to [archive/README.md](archive/README.md) and remove the row from [future/README.md](future/README.md) or [notes/README.md](notes/README.md).
   - Rewrite every link and path string in documents and tests to the new path. If code (not tests) names the old path, leave a **Moved** pointer at the old path (copy one of the existing pointers in `docs/future/`).
   - Move any leftover item into [FUTURE.md](FUTURE.md) so nothing unbuilt is lost.
3. **Dropped** (owner said so): same as Built, without the reference page; the banner says why.
4. A plan in the **project files** `plans/` that got built this week now gets its pull request with the code (owner rule); note it.

**Night-run plans** in [plans/](plans/README.md) (`docs/plans/F-<label>.md`, one per feature label, read by `tools/night.mjs`): do not move or archive them, because a night run looks for its plan there. When a feature's pull requests have merged, put one line under the title: `> **Checked <date> (weekly docs run):** built in #N, released in X, applied on dev / prod.` so a later night run does not build it again. Leave the plan text as it was decided.

## 3. Reference: make it say what is true today

1. [STATUS.md](STATUS.md): one row per built area; a feature merged and applied this week gets its row or its row updated (release, guide link).
2. The feature list [../FEATURES.md](../FEATURES.md) (since 13 Dec, maintained by each feature pull request) and [WORK_TRACKER.md](WORK_TRACKER.md) (work before 13 Dec and the "Waiting on Ani" list): every row's state (Planned, Built, Merged, Applied, Tested), PRs and "ani's next step"; the "Last checked" line; the "Waiting on Ani" list; and the count of features in progress (flag more than 3).
3. [FUTURE.md](FUTURE.md): items finished this week leave (they are now in STATUS); new unbuilt items from merged plans are added.
4. [DEPLOY-LOG.md](DEPLOY-LOG.md): one line per Sunday apply that ani reported (date, commit, plan id if known, result). Never invent a plan id; write "not reported".
5. Feature guides: each feature merged this week has its guide in the top level of `docs/`, linked from [README.md](README.md) section 2.3.
6. [README.md](README.md): the map lists every top-level document and every zone index.

## 4. HANDOFF: fold into one section for Sunday

`HANDOFF.md` sections 1 to 6 are permanent. Everything after them is batch work. Each run:

1. **Fold** every section added since the last apply into **one** section titled `## 7. Sunday apply, <date of the coming Sunday>`, with exactly these parts:
   - **What changed** (one line per pull request, newest last).
   - **New AWS resources or permissions** (or "none: code only").
   - **Laptop steps**, exact, in two parts: first **Dev apply** (`git checkout develop`, the same commands with `--stack student-hosting-dev --profile <new account>`, then `verify`), then **Prod apply** after the release pull request is merged: `git checkout main`; `git pull`; `node setup.mjs plan --profile default > plan.txt` (plus any `--enable <feature>` the batch needs); read `plan.txt` and stop if it removes or replaces anything that holds data; `node setup.mjs apply <plan id> --profile default`; then any publish step the batch needs.
   - **Post-apply checklist**: one combined list (batch testing rule), with the token, login, IAM or money items marked "test on its own".
   - Then `### Details by pull request`: each folded section verbatim under `### Was section N: <title>`, so "HANDOFF 24" in older text can still be found. Update references with `git grep -nE "HANDOFF(\.md)?\`? (section )?[0-9]"`.
2. **Archive** the sections of batches that ani already applied: move them verbatim to `docs/archive/handoff/<apply date>.md` (keep their section numbers inside that file, add the banner) and update references such as "HANDOFF 17" in the tracker and the testing guides to point at that file.
3. Keep section 1 ("Where things are") pointing at the zones, the tracker and this runbook.
4. Keep the **Known small faults** table (just above section 7): it is permanent. Remove a line only when its fix is applied to prod; list in the report how many lines it has.

## 5. Hygiene: list what is wrong (do not silently fix)

Run each check and copy the findings into the report. Fix only what is mechanical and safe (a link to a moved file); list the rest.

| Check | How |
|---|---|
| Broken links | `python tests/test_doc_links.py` (also part of `node tests/run.mjs`) |
| Moved pointers no longer needed | for each file whose first line starts `# Moved:`, `git grep -n "<old path>"`; if only the pointer itself matches, delete it (list it) |
| Duplicates | the same file name in two folders (`git ls-files docs | xargs -n1 basename | sort | uniq -d`); two plans with the same subject (for example a `notes/` plan and a `future/` plan); project files copies that differ from the repository master (step 6) |
| Stale status words | `git grep -nE "not released|not merged|not deployed|not pushed|nothing built|plan only" docs/` in files whose feature STATUS.md lists as built |
| Stale numbers | the version in STATUS.md, the tracker and the README equals `VERSION`; "unreleased" next to a version that is released |
| Large files | documents over 60 KB (`find docs -name "*.md" -size +60k`): list as candidates to split, do not split in the night run |
| Code naming moved docs | `git grep -nE "docs/(future|notes|testing)/" -- lambda web template.yaml student starter config`: list paths to update the next time that code is touched |

## 6. Project files: keep the copies in step

The repository is the master for every file that exists in both places. Copy repository to project files (`/mnt/project-files/`); never the other way, and never touch files that exist only in the project files.

| Repository (master) | Project files copy |
|---|---|
| `docs/WORK_TRACKER.md` | `plans/WORK_TRACKER.md` |
| `docs/learning/LEARNING.md`, `docs/learning/PLAYGROUND_LEARNING.md` | `learning/` (same names) |
| `docs/learning/testing/*.md` (feature checklists) | `testing/` (same names) |
| `docs/future/<plan>.md` and `docs/archive/plans/<plan>.md` | `plans/<plan>.md` (only plans that already have a copy there) |
| `docs/BUILD_LEVELS.md`, `docs/LEADS.md`, `docs/EXPORTS.md`, `docs/PLAYGROUND.md` | `plans/BUILD_LEVELS.md`, `plans/LEADS_GUIDE.md`, `plans/EXPORTS_GUIDE.md`, `plans/PLAYGROUND_GUIDE.md` |
| `docs/KIT_PHASE2.md`, `docs/MASTER_SWITCH.md`, `docs/DOC_MAINTENANCE.md` | `kit-phase2/KIT_PHASE2.md`, `master-switch/MASTER_SWITCH.md`, `plans/DOC_MAINTENANCE.md` |

Only in the project files (never copy into the public repository): `learning/SECURITY_LEARNING.md` and its diagrams (open security gaps), unbuilt plans (`plans/KIT_VERSIONING_PLAN.md` and later ones), `plans/PLATFORM_REVIEW_AND_BUSINESS_VERDICT.md`, screenshots. Update the project files `README.md` index when a file is added. Do not move or rename existing project files: earlier threads link to them.

## 7. Check and ship

1. `python tests/test_doc_links.py`, `python tests/test_template_ops.py` (no e-mail addresses in documents) and `node tests/test_diagrams.mjs`; then `node tests/run.mjs` once.
2. Commit with a message that names the run's date, push the run's branch, open one pull request ("Docs: weekly upkeep <date>") with the report as its body, watch CI, merge per section 0.
3. Re-read the project files copies about ten seconds after writing them (the folder is a network mount).

## 8. The report for ani (one screen)

Post this in the thread, under 25 lines, plain sentences, no jargon:

```
Weekly docs run, Thursday <date>, 1:30 AM IST. PR <link>: <merged | open, why>.
Moved to archive: <file: why> (or "none")
Plan status changes: <plan: old -> new>
Reference updated: STATUS <rows>, tracker <rows>, FUTURE <items>, deploy log <yes/no>
HANDOFF: section 7 "Sunday apply, <date>" covers PRs <list>; AWS changes: <none | list>
Needs ani: <decisions, checklists to run, more than 3 features in progress?>
Found, not fixed: <broken links, duplicates, stale lines, large files> (top 5, rest in the PR)
Reminder: <standing reminders, e.g. the AWS account move before 31 Dec 2026>
```
