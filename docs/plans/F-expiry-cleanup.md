# F-expiry-cleanup: the daily clean-up must never delete an archive
**PRs:** #PRNUM (plan)

Criticality: **critical** (data loss). Size: small, two checkpoints. One permission change in `template.yaml`. No kit change.

## Problem

When a project expires, the daily job should move its files from `sites/<slug>/` to `archive/<slug>/`. It can delete them instead. Found in the storage history of one live project (23 December 2026).

## Cause (confirmed in the code)

1. `archive_site` (`lambda/app.py`, line 494) copies the files, deletes the originals, and then calls `alias_of`, which reads `slug#<name>` and `tok#<token>`.
2. `SweeperFunction` may read only `extras#*` and `ra#*` (`template.yaml`, line 2949). The read is refused and the run fails before the project is marked as archived.
3. AWS runs the failed job again. `sites/<slug>/` is now empty, so the line "leftovers of an older archive" treats every archived file as a leftover and deletes it.

There is a second way to the same loss. `delete_keys` works in groups of 1,000. If the job stops between two groups, the next run sees only the second group and deletes the first one from the archive. `move_folder` (line 462) has this fault too; it only guards against an empty source.

A refused read also means that the copy under a public name is never taken offline.

## Decisions

1. **Leftovers are removed only on a fresh move.** A move is fresh when the source still has its `index.html`; every published site has one.
2. **`index.html` leaves the source last**, in its own delete call after all others. A move that stopped halfway therefore never looks fresh, and the next run only adds to the archive.
3. The same rule goes in `archive_site` and `move_folder`, through one shared helper.
4. **The permission is narrow:** a separate statement, `dynamodb:GetItem` only, for `slug#*` and `tok#*`.
5. The job keeps failing loudly when a site fails. Do not hide the error.
6. Bringing back files that were already deleted is the owner's own step, not part of this build.

## CP1: safe moves

- Write the helper in `lambda/app.py` and use it in both places. An empty source changes nothing at the destination.
- `restore_site` never deletes at its destination. Leave it as it is.

Tests in `tests/test_portal_deploy.py`:
- the move finishes, the next step fails, and the job runs again: every file is still in the archive;
- a site with more than 1,000 files whose second delete call fails, then a second run: every file is in the archive;
- a fresh move over an older archive still removes the old leftovers (an existing test, keep it);
- the same halfway case for a preview folder (`tests/test_preview.py`).

## CP2: the permission

- Add the statement to `SweeperFunction` in `template.yaml`, with a comment that says why.
- Follow every read in the daily job's path: `portal.sweep`, `take_offline`, `playground.on_closed`, `ai.sweep`, `extras.daily`, `domains.finish_pending_removals` and `platform_logs.daily`. List them in the PR. Add only keys that are really read, and leave a comment for each.
- New `tests/test_template_sweeper.py`: the statement is there, it is read-only, and it names no other keys.
- Test that an expired project with a public name loses that copy as well.

## Done when

Both checkpoints pass their tests, the full suite passes, and `docs/RUNBOOK.md` has three lines on what the job does and how to bring a site back.

## How to test (morning, dev)

1. Dev `plan`: one changed policy on the clean-up function, no data resource replaced. Then `apply`.
2. Make a `zz-` project with a site and a public name. Set its expiry more than three days back.
3. Run the dev clean-up function once by hand. The site is offline, its files are in `archive/`, and the public name's copy is gone.
4. Run it a second time. The archive is unchanged.
5. Extend the project. The site comes back with all its files.

**Until this is live, extend any real project that is close to its expiry.**

## Rules for the night

- Build on `develop`, on this feature's own branch. Commit after each checkpoint.
- No AWS change, deploy, deletion, secret or payment. Dev `plan` and `apply` are the owner's steps in the morning.
- If something here turns out to be wrong, take the safest choice that can be undone and list it under "How to test". Do not widen the scope.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`. Do not change `VERSION`.
- Line numbers are from `develop` at `dd9ba76` (3.3.0-dev). Search for the name if they have moved.
