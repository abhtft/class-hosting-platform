# F-backend-after-publish: a site's backend answers by itself after a publish
**PRs:** #PRNUM (plan)

Criticality: **critical**. Size: medium, two checkpoints. No template or kit change.

## Problem

After a publish or an undo from a chat, the site's `/api/...` can answer 404 `no_backend` until someone opens the project's status. On live it stayed that way for 52 to 90 seconds, until the status was opened. On dev a first Make live showed the same thing.

## Cause (confirmed in the code)

1. `backends.publish` (`lambda/backends.py`, line 300) saves `state="creating"`, also when it only updates the code of a backend that is already running.
2. Only `backends.advance` moves it to `ready`. It is called when someone asks for the status: the portal's backend card (`lambda/portal.py`, line 1257), the chat's `site_status` (`lambda/connector_site.py`, line 388) and `releases.settle_backend`. After a chat publish nobody asks.
3. The gateway answers `no_backend` for every state but `ready` (`lambda/gateway.py`, line 106).

So a running backend is hidden although AWS still serves it. During a code update, Lambda keeps answering with the old code until the new code is in place.

## Decisions

1. **The gateway serves a live backend that is `creating`.** It has a function; AWS knows best whether it can run.
2. **A function that is still being made** answers with `ResourceConflictException`. The gateway turns that into 503 `backend_starting` with `retry-after: 3`, not "no backend".
3. **The gateway gets no new permission** and never changes the project's record. It stays a reader.
4. **A chat publish and undo wait briefly for the backend**, so that the saved state is right as well. At most 8 seconds in total, one `advance` a second; the function has 29. An error or a timeout here is never a failed publish.
5. **Preview side:** while `env_pending` is true the variables are not in place yet, so the gateway answers `backend_starting`. After that it serves `creating` like the live side.
6. A backend in the state `failed` is treated as today.

## CP1: the gateway

- Change the state check for both sides as decided. `enabled`, revoked, offline and expired are still checked before the call.
- Keep the short cache time for a record that is not `ready` (`load_token`), so `ready` is seen soon.
- `invoke`: map `ResourceConflictException` as in decision 2. `ResourceNotFoundException` stays `no_backend`.
- Tests in `tests/test_backend.py`: an update in progress is served with no status call; a first create gives 503 and then 200 with no status call; switched off, revoked, offline and expired are still refused while `creating`; a project without a function still gets `no_backend`; a preview with `env_pending` gets 503.
- `tests/test_backend.py`, lines 635 to 638, describe the short cache. Keep their meaning.

## CP2: chat publish and undo

- Add one helper that calls `advance` until the state is no longer `creating` or the time is up, for the live and the preview side. Take the clock and the sleep as arguments so that tests do not wait.
- Use it in `connector_site._publish`, which serves both publish and undo.
- The answer says "The backend is ready." or "The backend is still starting; it will answer by itself in a moment." Remove the advice to call `site_status` first.
- Log the slug, the side, the final state and the milliseconds.
- Tests in `tests/test_connector_site.py`: ready at the second look; never ready; an error from AWS. The publish succeeds in all three.

## Done when

Both checkpoints pass their tests, the full suite passes, and `docs/RUNBOOK.md` explains `backend_starting`.

## How to test (morning, dev)

1. Dev `plan` and `apply`. Expect code changes only.
2. On a `zz-` project with a backend, publish a small backend change from a chat. Without opening any status, call `/api/...` every two seconds for a minute: no `no_backend`, and the new answer appears.
3. Undo from the chat and watch the same way.
4. On a new project, press Make live for the first time and open the site at once: at most a short "starting", then the backend answers by itself.

## Rules for the night

- Build on `develop`, on this feature's own branch. Commit after each checkpoint.
- No AWS change, deploy, deletion, secret or payment. Dev `plan` and `apply` are the owner's steps in the morning.
- If something here turns out to be wrong, take the safest choice that can be undone and list it under "How to test". Do not widen the scope.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`. Do not change `VERSION`.
- Line numbers are from `develop` at `dd9ba76` (3.3.0-dev). Search for the name if they have moved.
