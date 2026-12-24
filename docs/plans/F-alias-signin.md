# F-alias-signin: Google sign-in on a site's public name

> **Checked 25 Dec 2026 (weekly docs run):** plan merged in #163, CP1 built in #187 on `develop` (3.2.0-dev). Not released, not on prod. The text below is the plan as decided.

Status: decided 22 Dec 2026 (Ani took all 3 picks in the main channel). CP1 built 24 Dec in a Claude thread (the night run did not run it), checked against `develop` at ddb3c35 (3.2.0-dev). Changed from the plan below: since 3.1.0 the deploy role has `cognito-idp:UpdateUserPoolClient` (added with F-preview), so the build updates the app's client in place instead of making a new one: the client id stays, the preview function needs nothing, and no client is deleted.

## Request

A visitor who opens a site through its public name (`alias.py`, docs/PUBLIC_NAME.md) and signs in with Google ends on the real name with `?signin=failed`. Seen on prod on a live site with a public name. Sign-in must work for a site that has a public name.

## Cause

- `student/class_auth.py` `_login` (lines 209 to 223) saves the short check cookie `class_auth_tx` on the address the visitor is on (the public name) and sends `redirect_uri` = `CLASS_AUTH_REDIRECT`.
- `lambda/auth.py` `enable_app` (line 169) and `env_for` (line 254) build that return address from `app_base(item["slug"])`, the **real** name, and nothing in `alias.py` changes it.
- Google comes back to `<real name>/api/auth/callback`. A cookie belongs to one host, so `class_auth_tx` is missing there and `_callback` (line 226 on) fails to `CLASS_AUTH_HOME` + `?signin=failed`. `class_auth.mjs` does the same.
- docs/PUBLIC_NAME.md wrongly lists sign-in under "Nothing changes".

## Decisions (all settled, do not reopen)

1. **One sign-in address per site.** A login started on the other address is first sent to the sign-in address by the gateway. Platform only: **no change to the student kit** (`class_auth.py`, `class_auth.mjs`) and no kit release.
2. **The sign-in address is the public name** while one is set, otherwise the real name.
3. **Custom domains are out of scope** (a later task). They have the same bug today.

Defaults chosen in planning (small, reversible; Ani can strike them in review):

- **The gateway bounces to the host of the stored return address** (`item["auth"]["callback"]`), not to a name it works out. So the moment the gateway change is live, a login on the public name goes to the real name and works, even before a site's sign-in settings move to the public name.
- **Change the client by making a new one, not by updating it.** The DeployFunction role has `CreateUserPoolClient` and `DeleteUserPoolClient` but **not** `UpdateUserPoolClient` (template.yaml about line 2680), so a new client avoids a template and IAM change, as `ensure_portal_client` already does. The session key stays the same, so people already signed in stay signed in.
- **Existing sites heal on their next live publish** (`app.py` `live_publish`), so a live site that already has a public name moves its sign-in to the public name when it is published once more. No separate migration step.

## How it works today

| Part | Where | What it does |
|---|---|---|
| Sign-in on | `lambda/auth.py` `enable_app` (line 169) | Makes client `app-<slug>` with `CallbackURLs=[<real>/api/auth/callback]`, `LogoutURLs=[<real>/]`; saves `item["auth"]` = enabled, client_id, callback, logout, pool_id, domain, session_key; `apply_to_function` |
| Env for the app | `auth.py` `env_for` (line 254), `apply_to_function` (line 271) | Seven `CLASS_AUTH_*` values; `CLASS_AUTH_REDIRECT` = `auth.callback`, `CLASS_AUTH_HOME` = `auth.logout` |
| Preview | `auth.py` `ensure_preview_addresses` (line 216), `preview_env_for` (line 240) | Adds the preview host's addresses with `update_user_pool_client`. That call needs `UpdateUserPoolClient`, which the role lacks, so it likely fails quietly today (prints, not fatal). Do not fix it here, but keep `preview_callback`/`preview_logout` on any new client |
| Public name | `lambda/alias.py` `set_name` (line 26), `_remove` (line 56) | Claims `slug#<name>`, copies the files, saves `alias`. Never touches sign-in |
| Gateway | `lambda/gateway.py` `handler` (lines 49 to 69) | The path is `/b/<label>/...`, where `<label>` is the host label the visitor used (CloudFront `BackendRouteFunction`). `load_token` finds the site by its lock, then `slug = item["slug"]` replaces the label (line 69) |
| Live publish | `lambda/app.py` `live_publish` (line 163) | Publishes and copies to the public name |

## What to build

### Server

1. **`auth.signin_base(item)`**: `app_base(item.get("alias") or item["slug"])`.
2. **`enable_app`** uses `signin_base(item)` for the new client's addresses and `auth.callback`/`auth.logout`. Its client also lists the real name's addresses when a public name is set (see step 3's address list).
3. **`auth.sync_signin_address(item)`**: no-op unless sign-in is on. Wanted callback = `signin_base(item) + CALLBACK_PATH`. If `auth.callback` already equals it, return the item unchanged. Otherwise:
   - Create a new client (same settings as `enable_app`, `ClientName=f"app-{slug}"`) with `CallbackURLs` = sorted set of: the wanted callback, the real name's callback, and `auth.preview_callback` if present; `LogoutURLs` likewise with the `/` addresses and `auth.preview_logout`.
   - Save `auth` with the new `client_id`, `callback`, `logout` = `signin_base + "/"`, everything else kept (same `session_key`, `pool_id`, `domain`, preview fields). Call `apply_to_function`.
   - If saving or `apply_to_function` fails: delete the new client, put the old `auth` back, and raise the `PortalError` (409 "function updating" stays a 409).
   - Only after success, delete the old client (ignore `ResourceNotFoundException`; any other error is logged and not raised).
   - Never log the session key or client secrets (there are none).
4. **`alias.set_name` and `alias._remove`**: after the `alias` field is saved and sign-in is on, call `auth.sync_signin_address(saved)`. A failure here must not undo the name change: log `public_name_signin_failed` (slug, name, reason up to 200 chars) and return the saved item; the next live publish retries.
5. **`app.live_publish`**: after a successful publish, when sign-in is on and `auth.callback` differs from `signin_base(item) + CALLBACK_PATH`, call `sync_signin_address`. A failure is a warning in the publish answer, never a failed publish (same pattern as `alias_note`).
6. **`gateway.handler`**: keep the label from the path before line 69 replaces it. On the **live** side only, when the method is `GET`, `rest == "/auth/login"`, sign-in is on (`item["auth"]["enabled"]`) and the label differs from the first label of the host in `item["auth"]["callback"]`, answer `302` with `location: https://<that host>/api/auth/login` plus `?` and the original `rawQueryString` when there is one, and `cache-control: no-store`. Take the host only from the stored callback (`urllib.parse.urlparse`), never from the request. Every other path, and the preview side, is unchanged.
   - Note: a custom domain's `/api` reaches the gateway with the real name as label, so after a site moves its sign-in to the public name, a login on its custom domain is also sent to the public name. That is accepted for now (decision 3).
7. **No change** to `student/class_auth.py`, `student/class_auth.mjs`, the kit, `template.yaml`, CloudFront functions or IAM.

### Tests

- **`tests/test_auth.py`** (its fake Cognito already records `create_user_pool_client` / `delete_user_pool_client`):
  - `enable_app` on an item with `alias` uses the public name's addresses and lists the real name's too.
  - `sync_signin_address`: no-op when the callback already matches (no Cognito call); with a new public name it creates a client, saves the new `client_id` and addresses, keeps `session_key` and preview fields, applies the env (`CLASS_AUTH_REDIRECT` and `CLASS_AUTH_HOME` on the public name), then deletes the old client; after removing the public name it moves back to the real name.
  - When `apply_to_function` raises 409, the new client is deleted and `auth` is unchanged.
- **`tests/test_alias.py`**: setting, changing and removing a public name on a site with sign-in on moves the sign-in address; a Cognito failure still sets the name and logs `public_name_signin_failed`; a site with sign-in off makes no Cognito call. A live publish of a site whose callback is still on the real name (set before this change) moves it.
- **Gateway** (in `tests/test_alias.py`, which already imports `gateway`): `GET /b/<public>/auth/login?next=%2Fjoin` with the callback on the real name gives 302 to `https://<real>.example.com/api/auth/login?next=%2Fjoin`; with the callback on the public name, the same request on the real name's label is sent to the public name, and on the public name's label it reaches the function; `/auth/callback`, `/auth/me`, a `POST`, the preview side and a site with sign-in off are never redirected.
- Run `node tests/run.mjs`. Fix what breaks.

### Docs

- `docs/PUBLIC_NAME.md`: move sign-in from "Nothing changes" to "Changes": Google sign-in runs on the public name; a login on the real name is sent there; people signed in on the real name sign in once more on the public name. Add the custom-domain note.
- `docs/SIGN_IN.md` (or wherever the app sign-in addresses are described): one line on public names.
- `CHANGELOG.md` under Unreleased: "**Sign-in on a public name (Lambda only; no AWS resource change; no kit change).**" with what Ani must do (`plan`, `apply`, then publish once each site that has a public name and sign-in on) and the tests.
- `FEATURES.md`: update the `F-alias-signin` row (state PR open, next for Ani).

## Hard constraints

- Branch from `develop`; the PR goes to `develop`; Ani merges. No plan, apply or deploy.
- No change to the student kit, `template.yaml`, CloudFront functions, IAM, Studio or Chatwoot. No new package or platform setting.
- Never call `update_user_pool_client` in new code (the role cannot).
- A failed sign-in move never fails a rename or a publish, and never leaves the site without a working client.
- The gateway redirect host comes only from the stored callback.
- `node tests/run.mjs` passes at the end.

## Checkpoints

1. **CP0, plan merged.** This file on `develop`. Nothing else.
2. **CP1, built (the night run, all of "What to build" in one go).** Server, gateway, tests and docs. Done when `node tests/run.mjs` passes. The run stops here and opens the draft PR.
3. **CP2, Ani's dev check (not a night run; clear the row's Order after CP1).** Merge the PR, then on dev: `plan`, `apply`. On a `zz-` site with a ready backend and sign-in on:
   - Set a public name. Open `<public>/join`, sign in with Google: you land signed in on the public name.
   - Open the real name and sign in: you are sent to the public name and land signed in there.
   - Change the public name, then remove it: sign-in follows each time, and works on the real name after removal.
   - On prod after release: publish the live site that has a public name once, then sign in from its public name's `/join` page.

## Out of scope

Custom domains (later task), sign-in on both addresses at once, a redirect of the whole real address to the public name, fixing the preview side's `update_user_pool_client` permission, and any kit change.
