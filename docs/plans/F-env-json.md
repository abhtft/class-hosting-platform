# F-env-json: a website's backend keys as editable JSON

> **Checked 25 Dec 2026 (weekly docs run):** plan in #162, built in #165, released in 3.1.0, applied on dev. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: decided 22 Dec 2026 (Ani agreed to all 9 points in the main channel). Built by the night run in one checkpoint (CP1). No code, branch or PR for the feature exists yet. Checked against `develop` at commit d5877cb (the PR 161 merge).

## Request

Each website's backend environment variables (keys) can also be seen and edited as JSON, so Ani can copy the JSON, paste it somewhere else, or paste a set from another site over it. Showing the values is fine. The platform's own keys stay protected: shown by name only, never changed or deleted from this screen.

## Decisions (all settled, do not reopen)

1. **Where:** each website's backend settings in the portal: the user's Backend card (Settings) and, for the owner and admins, the Backend feature in a project's details.
2. **Who:** owner, admins and users all get the same editor and the same rights. The editor's admin route is **not** owner-only.
3. **Platform keys:** a read-only list at the top, names only, never values (as the AI and Storage sections already show them).
4. **Platform keys are protected:** nobody can change or delete them from this screen. The server refuses any save whose body names a platform key, even a pasted one, and saves nothing.
5. **Your keys:** a second section below, editable by all three, showing the values.
6. **JSON switch:** one switch, "Edit as JSON", turns the Your keys form into a JSON box. In the box the person can edit, copy, or paste over everything.
7. **Saving:** after a save, the user's keys are exactly what was saved. Keys left out are deleted, but only user keys, never platform keys.
8. **Format:** a flat JSON object `{"KEY": "value"}`, text values only. Numbers, `true`/`false`, `null`, arrays, nested objects, a top-level array or text that is not JSON get a clear error, and nothing is saved.
9. **Values are now readable:** this replaces the old rule "values are write-only" (security requirement R9). Only the user's own values are returned, only by the new read route, never in the token view, never logged, never stored in DynamoDB. Platform key values are never returned.

Defaults chosen in planning (small, reversible; Ani can strike them in review):

- **No switch for the feature.** It is on for every site with a backend, as Ani asked. No new platform setting or template parameter.
- **A confirm step only when a save deletes keys:** "This deletes 2 keys: A, B. Save?" Adding or changing keys saves at once.
- **The old single-key routes stay** (`PUT /api/student/backend/env`, `DELETE /api/student/backend/env/<NAME>`) for anything else that calls them. The portal no longer uses them.

## How it works today

| Part | Where | What it does |
|---|---|---|
| Set one key | `lambda/backends.py` `set_env` (about line 402) | Refuses platform names (see below), checks the name pattern, value up to 1024 characters, at most `backend.maxEnvVars` (50) keys and `backend.maxEnvBytes` (4096) bytes in all, then writes the whole environment with `_write_env` |
| Delete one key | `backends.py` `delete_env` (about line 429) | Same platform-name refusals, then removes the key |
| Write | `backends.py` `_write_env` | `update_function_configuration` on `sd-<slug>`, `jobs.mirror_env` copies it to the job function, saves `env_names` (sorted) on the token item. 409 when the function is still updating |
| Read | `backends.py` `_current_env(name)` | The function's current `Environment.Variables` from Lambda |
| View | `backends.py` `view` | Returns `env_names` (every name, platform and user mixed), never values |
| Routes | `lambda/portal.py` `student_backend` (about line 1150) | `PUT /env`, `DELETE /env/<NAME>`. The owner's user view uses the same routes through a student session marked `p` (logged as `student_preview_write`) |
| Admin backend route | `portal.py` about line 983 | `POST /api/admin/tokens/{id}/backend` (switch, run allowance). No env route for admins today |
| Owner-only list | `lambda/staff.py` `OWNER_ONLY` | `student-session` (the user view) is owner-only, so admins cannot open a user's Backend card today. That is why decision 1 adds the editor to the admin project details |
| UI, user | `portal/src/pages/student/settings/BackendCard.tsx` `EnvSection` | Lists every name in `env_names` with `••••••` and a Delete button (also on platform names: the server refuses), plus a name/value add form |
| UI, owner and admins | `portal/src/pages/teacher/projects/details/features.tsx` `BackendFeature` | Switch, run meter, Edit and Add runs buttons. No keys |
| Preview side | `lambda/preview_backend.py` `environment` and `_platform_names` | The preview function copies the live function's user keys on its next publish or poll; `_platform_names` lists every name the platform could set |
| Strings | `portal/src/lib/strings.ts` `S.student.backend.env` (about line 286) | "Values are write-only: the portal can never show them again." |

**Platform keys** are the names the server refuses in `set_env` today. A name is a platform key when any of these is true for this item:

- `ai.reserved_name(item, n)`: `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `AI_MODEL`, `AI_FALLBACK_MODELS` while the AI connector is on
- `storage.reserved_name(item, n)`: `CLASS_STORAGE_URL`, `CLASS_STORAGE_KEY` while storage is on
- `knowledge.reserved_name(item, n)`: `CLASS_KNOWLEDGE_URL`, `CLASS_KNOWLEDGE_KEY` while knowledge is on
- `auth.reserved_name(item, n)`: the seven `CLASS_AUTH_*` names, always
- `capabilities.reserved_name(item, n)`: a `CLASS_RES_*` name that an admin granted this app
- `n.startswith(ENV_RESERVED)` (`AWS_`, `LAMBDA_`, `_`) or `n in ENV_RESERVED_NAMES` (`TZ`)

Each connector removes its own names when it is switched off (`apply_to_function` in `ai.py`, `storage.py`, `knowledge.py`), so with a connector off, a name such as `OPENAI_API_KEY` is the user's own, as it is today. Keep exactly this rule: do not use `preview_backend._platform_names`, which lists the names whether or not the connector is on.

## What to build

### Server (`lambda/backends.py`, `lambda/portal.py`)

1. **`backends.is_platform_name(item, name)`**: one helper with the rule above. `set_env` and `delete_env` call it in place of their five separate checks, keeping each check's current error message (pick the message by which check matched). Behaviour of the old routes does not change.
2. **`backends.env_split(item)`**: returns `{"ready": bool, "platform": [sorted names], "own": {name: value}}`. With no ready function (`_require_ready` would refuse) it returns `ready: false` and empty lists, never a 409. Platform values are never put in the result.
3. **`backends.replace_own_env(item, own, now)`**: the JSON save.
   - `_require_can_deploy(item, now)` and `_require_ready(item)`, as `set_env`.
   - `own` must be a dict (the body is `{"variables": {...}}`); otherwise 400.
   - Check every entry and collect problems (stop at 10): name must match `ENV_NAME_RE`; value must be a `str` (not `bool`, `int`, `float`, `None`, `list`, `dict`); value at most 1024 characters; name must not be a platform key. Do not strip or trim names or values in this route: a name with a space is an error, so what is saved is what was in the box.
   - Any problem: 400 with `error` = one plain sentence plus the list, for example `"Nothing was saved. OPENAI_API_KEY is a platform key and can't be set here; COUNT must be text (put the number in quotes)."`, and `problems` = `[{"name", "why"}]`. Nothing is written.
   - Read the current environment, keep every platform key with its current value, drop every other key, add `own`. Check the total against `MAX_ENV_VARS` and `MAX_ENV_BYTES` (platform keys count too) with the same message as `set_env`.
   - If the result equals the current environment, return without calling Lambda.
   - Write with `_write_env` (so the job function and `env_names` follow). Return the item.
4. **Routes in `portal.py`:**
   - `GET /api/student/backend/env` → `200 {"env": env_split(item)}` with header `cache-control: no-store` (as the token reveal route does).
   - `PUT /api/student/backend/env/all` with `{"variables": {...}}` → `200 {"token": view(...), "env": env_split(item)}`, also `no-store`.
   - `GET` and `PUT /api/admin/tokens/{id}/backend/env` (and `/env/all` for PUT): the same two calls on `get_token(id)`, for the owner and admins. Do not add them to `staff.OWNER_ONLY`. `staff.record_route` already writes the PUT to Settings, Activity (method and path only, never values).
   - The existing `PUT /env` and `DELETE /env/<NAME>` routes stay as they are. `PUT /env/all` is a new branch; `DELETE /env/all` still deletes a key named `all`.
5. **Never log values.** No `print` or `log` of `own`, the body or the environment.
6. **The token view stays names only.** `view()` still returns `env_names`; do not add values there. Add `platform_env_names` (sorted, from `is_platform_name` over `env_names`) so the UI can label platform names without an extra call.

### Portal

1. **`portal/src/lib/env-json.ts`** (pure functions, unit tested in `env-json.test.ts`):
   - `formatEnv(own)`: `JSON.stringify` of the keys sorted A to Z, 2-space indent, trailing newline. `{}` when empty.
   - `parseEnv(text, platformNames)`: returns `{ ok: true, value }` or `{ ok: false, problems }`, with the same rules as the server (object only, string values only, name pattern `^[A-Za-z][A-Za-z0-9_]{1,63}$`, value at most 1024 characters, no platform name, not `AWS_`, `LAMBDA_`, `_` or `TZ`), and the line of a JSON syntax error where the browser gives one. Also report a key written twice in the text (scan the top-level keys with a small tokenizer, not a regex over the whole text), because `JSON.parse` keeps the last one silently.
   - `diffEnv(before, after)`: `{ added, changed, removed }` name lists.
2. **`portal/src/components/project/EnvEditor.tsx`**: one component used in both places, props `{ load: () => Promise<Split>, save: (own) => Promise<Split>, onSaved?: () => void, disabled?: boolean }`.
   - **Platform keys** (read-only): heading, one line "Set by the platform. You can't change or delete these here.", then the names as `<code>` chips. No Delete button, no value, not even dots. Hidden when there are none.
   - **Your keys**: heading, the switch **Edit as JSON** (the existing `ui/switch.tsx`), and a Save button.
     - Switch off (the form): one row per key with a name input, a plain text value input (values shown, as decided), and Delete; an **Add key** row; Save. Form edits change a local draft, nothing is sent until Save.
     - Switch on (the JSON box): a monospace `<textarea>` (spellcheck off, autocomplete off, at least 12 rows) holding `formatEnv(draft)`, a **Copy** button (`navigator.clipboard.writeText`, toast "Copied"), Save, and **Undo changes** (back to the last loaded keys). Problems from `parseEnv` show under the box as a list and Save is disabled while there are any.
     - Switching from JSON back to the form parses the box first; with problems it stays on JSON and shows them. Switching from the form to JSON formats the draft.
     - Save: `diffEnv(loaded, draft)`. If `removed` is not empty, the existing `ask()` confirm lists the names to delete. Then `save(draft)`; on success toast "Keys saved", reload from the answer, call `onSaved`. On a 400 show the server's `error` (it already names every problem, so the UI does not depend on `problems`, which `lib/api.ts` may not pass through); on 409 show "Still updating. Try again in a few seconds." Keep the draft on any error.
     - With `ready: false` show "Your backend is not ready yet. Keys can be set once it shows Ready." and no editor.
   - Never write values to `localStorage`, `sessionStorage` or the console.
3. **User side:** in `BackendCard.tsx` replace `EnvSection`'s body with `<EnvEditor>` using `GET /api/student/backend/env` and `PUT /api/student/backend/env/all` (role `student`). `onSaved` updates the token as `EnvSection` does today (the PUT answer carries `token`).
4. **Owner and admins:** in `features.tsx` `BackendFeature`, add a **Keys** button (`Act`) that opens the same `<EnvEditor>` in a `Dialog` (`components/ui/dialog.tsx`, as `BackendCard.tsx` already uses), using `/api/admin/tokens/${t.id}/backend/env` and `/env/all` (role `teacher`). Shown only when `b.state` is `ready` or `failed`.
5. **Strings** in `portal/src/lib/strings.ts`: replace the env text with the new words; remove "write-only" and "never shown again". The new portal must not use the words teacher, student or class (`tests/test_old_words.mjs`): say owner, admin, user, project, website.
6. **What's new** (`portal/whats-new.md`, December 2026): one line, for example "A website's backend keys can be viewed and edited as JSON, to copy them or paste a set from another website. The platform's own keys stay locked."
7. **Build:** `npm run build --prefix portal` so `web/app/` matches its sources (`tests/test_portal_app.mjs` and CI's `check-build` fail otherwise). The night script runs `npm ci` in `portal/` before the run; do not run `npm ci` or `npm install` yourself. If `portal/node_modules` is missing, stop with STATUS blocked.

### Tests

- **`tests/test_backend.py`**, a new block after "environment variables":
  - GET returns own keys with values and platform names without values; `cache-control: no-store`; the token view still has no values (the existing "values are never returned or stored" line stays true for `PUT /env` and the view).
  - PUT `/env/all` replaces: added, changed and removed keys land on the function; a platform key set by a connector keeps its value; `jobs` mirror gets the same environment.
  - Refusals, each with nothing written (check `lam.calls` has no new `update_function_configuration`): a platform name (an AI name with AI on, a `CLASS_AUTH_*` name, `AWS_X`, `TZ`); a number, `true`, `null`, a list, a nested object; a non-object body; a bad name (`1BAD`, `a-b`, `X`, a name with a space); a value of 1025 characters; too many keys or bytes counting platform keys.
  - With AI off, `OPENAI_API_KEY` is the user's own and can be saved and removed through `/env/all`.
  - Saving the same set twice makes no second Lambda call.
  - Admin routes: the owner and an admin (with `staff.enabled`) can GET and PUT; a user session cannot call the admin route; the PUT shows in Settings, Activity with no value in the entry.
  - The single-key routes behave as before, and DELETE of a key named `all` still works.
  - No value appears in any captured log line.
- **`portal/src/lib/env-json.test.ts`**: `formatEnv` order and indent; `parseEnv` on every refusal above, a syntax error, a duplicate key, an empty object, and a pasted set that names a platform key; `diffEnv`.
- Run `node tests/run.mjs` and `npm run test --prefix portal` (and `npm run typecheck --prefix portal`). Fix what breaks.

### Docs

- `docs/TECHNICAL_SPECIFICATION.md`: the env bullet (about line 522), the secrets row (about line 1013) and **R9** (about line 1166) now say: user key values are readable only through `GET .../backend/env` (no-store), platform key values never, the view lists names only; test `test_backend.py`.
- `docs/API_REFERENCE.md`: the four new routes beside `GET /api/student/backend` and `POST /api/admin/tokens/{id}/backend`, with the body, the answer, and the 400 `problems` shape.
- `student/BACKEND.md` (about line 71) and `docs/AWS_LEARNINGS.md` (about line 148): drop "write-only"; say values are shown in the portal and how the JSON switch works. Study-guide answers can stay; add one line to Q152 that this changed in 3.1.0.
- `CHANGELOG.md` under Unreleased: "**Backend keys as JSON (Lambda and portal; no AWS resource change; no kit change).**" with what you must do (`plan`, `apply`, `portal-publish`) and the tests.
- `FEATURES.md`: update the `F-env-json` row (state PR open, next for Ani).

## Hard constraints

- Branch from `develop`; the PR goes to `develop`; Ani merges. No plan, apply or deploy.
- No new package, platform setting or template parameter. No change to the student kit, `deploy.yml`, Studio or Chatwoot.
- A platform key's value is never returned by any route, shown, logged or saved anywhere new.
- A save that names a platform key, or has any problem, writes nothing.
- The old single-key routes keep working as before.
- `node tests/run.mjs` passes at the end.

## Checkpoints

1. **CP0, plan merged.** This file on `develop`. Nothing else.
2. **CP1, built (the night run, all of "What to build" in one go).** Server, routes, portal editor in both places, strings, What's new, the portal build, tests and docs. Done when `node tests/run.mjs` and the portal unit tests pass. The run stops here and opens the draft PR.
3. **CP2, Ani's dev check (not a night run; clear the row's Order after CP1).** Merge the PR, then on dev: `plan`, `apply`, `portal-publish`. On a `zz-` site with a ready backend and AI on:
   - As the user: the AI names show under Platform keys with no values; add two keys in the form, switch to JSON, copy it, change a value, remove a key, Save (the confirm lists the removed key), and check the site's backend sees the new values.
   - Paste a JSON with `OPENAI_API_KEY` in it: the error names it and nothing changes. Paste `{"N": 5}`: the error says it must be text.
   - As an admin, open the project's Backend feature, Keys: the same keys and values; save a change and see it in Settings, Activity.
   - Paste the copied JSON into a second `zz-` site and save.

## Out of scope

Bulk copy between sites in one action, a history or undo after save, encrypting values elsewhere, editing the preview function's keys separately (it still takes the live keys on its next publish), and keys for Studio agents.
