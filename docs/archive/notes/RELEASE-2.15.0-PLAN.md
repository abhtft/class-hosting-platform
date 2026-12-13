# Release 2.15.0 plan: docs, notes cleanup, changelog, tag

> **Archived 2026-12-13.** Done: 2.15.0 was released; the platform is on 2.20.0. What is true today: [CHANGELOG.md](../../../CHANGELOG.md). Kept as the record of what was decided and why; git keeps the history.

Status: **approved by the owner 2026-12-05.** Executed on branch `feat/release-2.15.0` (worktree `worktrees/release-2.15.0/platform`). Not merged, tagged or pushed: those wait for the owner's yes.
Date: 2026-12-05. Written from a snapshot; the working tree and branches were moving while it was made, so Phase 0 re-checks everything.

## 1. Where things stand (snapshot)

- Last release tag: `v2.14.0` (annotation subject is just `2.14.0`; the commit is `a55c2a5 Release 2.14.0: ...`, published 2026-11-25).
- `VERSION` is `2.14.0`. `CHANGELOG.md` has an `## Unreleased` section with 12 entries (students settings and people tokens, quick topics Q1a/Q1b, two live-test fixes, Studio test chat media view, Connect to Chatwoot from Studio, Hindi keyword search, today's date in answers, the "sent again" fix).
- `main` has 30 commits since `v2.14.0`, the last one `5949a47 docs(notes): Phase A latency handover`.
- Branch `feat/sheets-executor` is 4 commits ahead of `main` (`9e2cfbc`, `8b19f09`, `0caade8`, `94b8f6c`: keyless Sheets access, class schedule tool, ownership check). Not in `main`.
- Uncommitted work: 8 modified files (`lambda/portal.py`, `tests/run.mjs`, `tests/test_portal.py`, `web/shared.css`, `web/student.html`, `web/student.js`, `web/teacher.html`, `web/teacher.js`) and 1 untracked file (`tests/test_student_view_pages.mjs`). Earlier snapshots also showed `lambda/chatwoot_*.py` changes; they are no longer in the diff, so someone committed or reverted them in between.
- Commits with **no** `CHANGELOG` line yet (checked by subject): Studio projects, request e-mail and photo descriptions (`72fd5a1`), shelf embedding migration (`e0a828a`), books "replace" (`f2d149d`), backend variable name rules and default of 50 (`3f17049`), capacity: per-student requests, throttles, 1 GB (`f4a34d3`), student page UI rework (`118a019`).
- Kit: the release bump writes one number for the platform, the kit and the editor package (`VERSION`, `starter/template/platform.json` `kitVersion`, `starter/mcp/package.json`, `teacher-mcp/package.json`, `starter/template/tools/addons/catalog.json`, `README.md`, `docs/TECHNICAL_SPECIFICATION.md`). `tests/kit-versions.json` records a hash per kit version. Nothing under `starter/` or `student/` changed since `v2.14.0`, so the kit hash stays the same and only the version number moves. Re-check in Phase 0.

## 2. Decisions the owner must make (defaults in brackets)

- **D1. Sheets branch** [exclude]. Release `main` only. The Sheets work stays on `feat/sheets-executor` and goes into 2.16.0 after it is merged to `main`. Including it means finishing and testing Phase 4 first.
- **D2. Uncommitted `web/` and `lambda/portal.py` changes** [ask per file]. Commit them as part of this release (if finished and tested), or hold them out. I will not commit them without your word.
- **D3. Version number** [2.15.0]. Many features since 2.14.0, so a minor bump, following 2.13 → 2.14.
- **D4. Temporary notes** [archive, delete nothing]. Finished plans move to `docs/notes/archive/`; open plans stay and are listed in `docs/notes/README.md`. The gitignored `.temp/` folder (96 local scratch files) is not part of the release and stays as it is.
- **D5. Old tag messages** [leave them]. `v2.13.0` and `v2.14.0` have bare subjects. Published tags are not rewritten; the new tag gets the full message.
- **D6. Live check before tagging** [one smoke run on `test_claude`]. Many changes touch Chatwoot, People and capacity settings that behave differently on real AWS. The memory rule is to test on `test_claude` after such changes. Costs: existing infrastructure only, no new AWS resources. Confirm before running.

## 3. Phases (each has a done criterion)

### Phase 0: Freeze and snapshot
- Stop feature work. Record `git status`, `git log v2.14.0..main`, branch heads.
- Apply D1 and D2. Working tree clean, or every remaining change is named in the plan.
- Re-check the kit: `git diff --stat v2.14.0 HEAD -- starter student` must be empty.
- **Done when:** the snapshot is written at the top of this file and the owner has answered D1–D2.

### Phase 1: Changelog
- Rename `## Unreleased` to `## 2.15.0 - <date>`. Group entries by theme, most visible first: Students and people; Chatwoot agents (Studio, quick topics, media); Knowledge; Platform and capacity; Fixes; Docs-only changes are not listed.
- Add the six missing entries (section 1). Each entry keeps the **To apply:** line that the changelog format requires.
- **Done when:** every commit in `v2.14.0..HEAD` (on the release branch) maps to one changelog entry or is marked docs-only.

### Phase 2: Docs for handoff
- `docs/ARCHITECTURE.md`: new modules (`chatwoot_projects.py`, `chatwoot_topics.py`, `student_limits.py`, `knowledge_store.py` migration path, People token derivation).
- `docs/DECISIONS.md`: decisions taken in the commits (token derived from the signing secret, no 30-day limit; a collection migrates to new embedding settings and never mixes models; quick topics numbered as plain text; capacity figures).
- `docs/RUNBOOK.md`: rebuild of keyword search after the Hindi fix, timezone setting for "today", new alarms and what they mean, the migration check.
- `docs/API_REFERENCE.md`: new routes (`/api/student/limit-requests`, `/api/admin/tokens/{id}/limit-requests/...`, `/api/student/google/sites/{id}/...`, media link route, connection routes).
- `docs/SETTINGS.md`: **regenerate** from `config/settings.json` with the generator. Do not hand-edit.
- `docs/CHATWOOT_ADAPTER.md`, `docs/TECHNICAL_SPECIFICATION.md`: check against the code; update version strings.
- `docs/notes/README.md`: index of open plans.
- **Done when:** a new person can find each feature in the docs; `SETTINGS.md` matches the registry; no stale `2.14.0` remains in docs outside the changelog history.

### Phase 3: Temporary notes cleanup (`docs/notes/`, about 50 files)
- Triage each file: **done** (shipped, moved to `archive/`), **open** (kept, indexed), **superseded** (moved to `archive/` with a line on what replaced it).
- No file is deleted in this release.
- **Done when:** `docs/notes/` root lists only open plans; the owner has reviewed the list of moves.

### Phase 4: Version bump and checks
- Bump to `2.15.0` in: `VERSION`, `starter/template/platform.json`, `starter/mcp/package.json`, `teacher-mcp/package.json`, `starter/template/tools/addons/catalog.json` (addon version line, if it follows the platform number), `README.md`, `docs/TECHNICAL_SPECIFICATION.md`.
- `tests/kit-versions.json`: add `"2.15.0"` with the same hash as `2.14.0` (kit unchanged).
- Run: full local suite (`tests/run.mjs`, Python tests). Fix only what the release changes.
- If D6 is yes: one smoke run on `test_claude` (student sign-in, People token, a Chatwoot reply, a Studio settings change). Owner confirms before it runs.
- **Done when:** suite passes locally and the smoke run (if chosen) is recorded in `docs/notes/`.

### Phase 5: Commit, tag, publish
- Commit on `main` (no feature branch, per the owner's rule). Message ends with the Co-Authored-By line.
- Annotated tag, in the same style as 2.11.0 onwards:
  - Tag: `v2.15.0`
  - Message subject: `Release 2.15.0: <one line, the main theme>`
  - Body: the top 5 entries from the changelog, and the line about what to apply.
- **Push needs your yes.** Then `git push origin main` and `git push origin v2.15.0`. The Release workflow tests, builds the teacher package and publishes the GitHub Release.
- **Done when:** the workflow is green and the GitHub Release shows the 2.15.0 `upgrade` command.

### Phase 6: After the release
- Refresh the memory notes that still say older versions (for example 2.4.0 and 2.5.1 are mentioned as current).
- Owner tests after deploy.

## 4. Tag rhythm from now on

- Each feature commit adds its own `CHANGELOG` line under `## Unreleased` and updates the `docs/` file it touches, in the same commit. No catch-up at release time.
- Count the feature items since the last tag. At **3 to 5** items (or a live-test fix that users need), Claude asks: *"Tag a release now? (yes, no, or which version)"*. No tag without the answer.
- Proposed addition to `CLAUDE.md` (not applied; the owner approves it):

```diff
+ ## Releases
+ - After every 3 to 5 feature items since the last tag, ask the owner whether to tag a release. Never tag without a yes.
+ - Each feature commit updates CHANGELOG.md (Unreleased) and the docs file it touches.
```

## 5. Risks

- The working tree and branches change while work is ongoing. Phase 0 re-checks.
- A failed Release workflow after the tag is pushed. Fixing it means a new patch version, not moving the tag, unless the owner decides otherwise.
- Kit hash: if anything under `starter/` or `student/` changed, the test "kit 2.x: its contents match" fails. Stop and ask before bumping the kit.

## 6. Execution notes (2026-12-05)

- D1 changed: the Sheets commits were already merged into `main` and deployed (`90d69de`, `ac8db82`, `8c05a71`), so the release includes them. Their changelog entry says the live Google sign-in is still refused.
- D2: the uncommitted `web/` and `lambda/portal.py` changes were committed by another session before this release; nothing was taken from them.
- Phase 4 checks run: `node tests/run.mjs` (68 suites, no failures), `cfn-lint` (no findings), Checkov on `template.yaml` (35 passed, 0 failed).
- Phase 3: `docs/notes/` is indexed in its README; the archive moves are proposed, not done, because code, tests and notes link to those files.
- Phase 1 changelog: the 15 Unreleased entries are grouped by theme, and 8 entries were added for work that had none.
