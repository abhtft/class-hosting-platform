# Plan: student "My settings" view and limit requests

> **Archived 2026-12-13.** Built in 2.15.0. What is true today: [STATUS.md](../../STATUS.md). Kept as the record of what was decided and why; git keeps the history.

Written 2026-12-04. **Status: approved 2026-12-04 and built locally (phases 1 to 3, tests and docs done). Not committed and not deployed: the deploy and the live test wait for the owner's yes.** Owner's answers: section 4 items 1 and 4 changed to "teacher-set values only" and "no request caps"; the rest as recommended.

## 1. Goal

A student can see every setting the teacher has made for their project, in a read-only table, and can ask the teacher to change or upgrade any limit with a **Request change** button. The student never changes a value directly. The teacher approves or declines in the portal, as they already do for regeneration requests.

Two parts on the student page:

- A small card or icon, **My settings** (with a view icon), that opens the table.
- A table, one row per setting, with a **Request change** button on each row.

## 2. What exists today (checked in the repo)

| Piece | Where | Notes |
|---|---|---|
| Teacher sets per-student values | `web/teacher.js` "Edit limits…" buttons for jobs (~line 809), knowledge (~882), storage (~956), jobs (~1029), AI cap, backend runs | Each one posts to `POST /api/admin/tokens/{id}/...` (see `docs/API_REFERENCE.md` section 1). |
| Per-student values returned to the student | `lambda/portal.py` `view(item, now, site_url)` (line ~342) | Returns `backend`, `ai`, `storage`, `knowledge`, `traces`, `custom_domain`, `expires_at`, `offline_at`, `regen`. The student already receives these numbers. |
| Limits shown on the student page today | `web/student.js` (tiles such as "of N" for storage, knowledge, project size) | Partial. No single list of all teacher-set values, and no row-by-row view. |
| The only student request for a token student | `POST /api/student/regen-request` (`docs/API_REFERENCE.md` section 2) | Pending state lives on the token item (`regen`). The teacher sees it in `GET /api/admin/requests`. Approve and Deny already exist. **This is the pattern to copy.** |
| Limit ranges | `config/settings.json` via `lambda/platform_settings.py`; `docs/SETTINGS.md` | Each setting has a range. A request is checked against the same range. |
| Teacher-side bounds | `knowledge.limits.bounds` in `lambda/knowledge.py` `view` | Already sent to the teacher page; can be reused for the student page. |

## 3. Design

### 3.1 What the table shows

One row per setting the teacher can set for this student. Grouped like the teacher page:

| Group | Rows (teacher-set values) |
|---|---|
| Access | Expires on, offline after expiry (grace days), custom domain on or off |
| Backend | Backend on or off, runs allowance (count and period), background jobs on or off, jobs per day, jobs at once, job minutes |
| Class AI | On or off, spending cap (USD) and period, model |
| Storage | On or off, database MB, file MB, operations allowance and period |
| Class knowledge | On or off, shelves, books, passages, space MB, largest book MB, searches allowance and period, reading allowance (tokens) |
| Traces | Retention days, traces per day (as set by the teacher) |

Each row has: **Setting** (plain name), **Your value**, **Most you can ask for** (the range maximum from the registry, shown only where a teacher-side upper bound exists), **Request change** button.

Features that are off show "Off" and a button **Ask to switch on**.

Not shown: platform-wide values that the teacher does not set (file counts inside a project, gateway limits, the 302-setting registry). Those stay in the registry page for operators.

**Never shown:** keys, secrets, file names, stored content, other students. This matches the privacy rule in `docs/TECHNICAL_SPECIFICATION.md` (storage row).

### 3.2 Server: one place builds the rows

New module `lambda/student_limits.py`:

- `rows(item, now)` returns a list of `{key, group, label, value, unit, maximum, requestable, period?}`. It reads the same item fields that `backend_view`, `ai_view`, `storage_view`, `knowledge_view`, `traces_view` already read. It does not duplicate the logic.
- `view(item, now)` is added to `portal.view` as a new block `settings`. Existing blocks stay unchanged, so the teacher page and the current student page do not change.
- A test checks that no row contains a key, a secret, a file name or a content value.

### 3.3 Server: requests (no value changes without the teacher)

Route: `POST /api/student/limit-requests`

Body: `{ "setting": "storage.data_mb", "value": 20, "note": "..." }` (note optional, 300 characters max).

Rules:

- `setting` must be in the **requestable** list (the keys in section 3.1 with `requestable: true`). Anything else is `400`.
- `value` must be inside the setting's registry range and inside the teacher-side bound. Otherwise `400`.
- One pending request per setting per token. A second one for the same setting is `409`.
- No caps on how many requests a student may send (owner's decision). One waiting request per setting: a second one for the same setting is refused, so requests do not stack. Answered requests and the waiting ones are kept for `identity.requestTtlDays`.
- Revoked token: `409`. Expired or offline token: allowed (the student may need more time or space).
- Stored on the token item as `limit_requests` (a short list, newest first, capped at 20 entries). Each entry: id, setting, requested value, current value when asked, note, created_at, state (`pending`, `approved`, `declined`), decided_at.

Teacher side:

- `GET /api/admin/requests` returns both kinds, each with `kind: "regen"` or `kind: "limit"`. The current response shape stays for regen items.
- `POST /api/admin/tokens/{id}/limit-requests/{req_id}/approve`, body `{ "value": optional }`. The teacher may change the value before approving (defaults to the requested one). Approval calls **the same validation and save code** as the existing feature routes (`storage`, `backend`, `ai`, `knowledge`), so nothing is duplicated and the range checks are the same.
- `POST /api/admin/tokens/{id}/limit-requests/{req_id}/deny`, body `{ "reason": optional }`.
- Approving a **cost** setting (AI cap, storage, runs, jobs) shows the cost hint from the registry in the teacher's confirm box. Nothing is approved automatically.

Logs (CLAUDE.md rule): `limit_request_created`, `limit_request_decided` with request_id, token id, setting key, state, teacher username. Never the note text and never a secret.

### 3.4 Web: student page

- `web/limits.js` (new module): renders the card, the table, and the request dialog. Used by the current student page and by the new layout if `STUDENT-HOME-UI-PLAN.md` lands first (it fits into the Summary row or a **Limits** tab).
- Request dialog: the current value, a number input limited to the row's range, a note field, and a clear message after sending: "Sent to your teacher. Your limit stays the same until they approve it."
- The table is read-only. A pending request shows as a badge on its row ("Asked: 20 MB, waiting").

### 3.5 Web: teacher page

- `web/teacher.js` requests list shows limit requests next to regeneration requests, with the setting name, current value, asked value, note, and buttons Approve (with an editable value) and Decline.
- Badge count in the header includes both kinds.

## 4. Decisions for the owner (please answer before phase 1)

1. **Table scope:** teacher-set values only (recommended), or also platform-wide maximums as a read-only column?
2. **What can be requested:** numeric limits and "switch on" requests (recommended). Switching a feature off is not a request; the teacher does it.
3. **Teacher can edit the value at approval** (recommended), or only approve or decline the exact request?
4. **Caps on requests:** 3 pending and 5 per day per student (proposed defaults, in the registry so they can change).
5. **Notification:** only the portal inbox, as with regeneration (recommended). No e-mail.
6. **Google sign-in:** the table shows for the selected project card (recommended), since each project has its own token.
7. **Preview from the teacher's view** (`docs/archive/notes/TEACHER-STUDENT-VIEW-PLAN.md`): the Request button is hidden in the teacher preview, as that plan already says for regeneration.

## 5. Phases

Each phase has a "done" check. Smoke checks per phase, full live test once at the end (CLAUDE.md).

**Phase 1: server view (`lambda/student_limits.py`, `lambda/portal.py`)**
- Add `student_limits.rows` and `view`; add `settings` block to `portal.view`.
- Done when: a unit test shows (a) each row's value equals the teacher-set field, (b) no secret, file name or content is present, (c) a token with a feature off shows "Off", (d) existing `view` keys are unchanged.

**Phase 2: server requests (`lambda/portal.py`, `lambda/student_limits.py`, `config/settings.json`)**
- Student route, teacher list, approve and deny, caps, logs.
- Add the two new registry settings and regenerate `docs/SETTINGS.md`.
- Done when: tests show (a) out-of-range or unknown setting is refused, (b) duplicate pending is refused, (c) the cap is enforced, (d) a student session cannot approve (401), (e) approve changes only that one field and uses the existing validation, (f) deny changes nothing, (g) a revoked token is refused, (h) `tests/test_settings.py` passes.

**Phase 3: web (`web/limits.js`, `web/student.js`, `web/teacher.js`, `web/shared.css`)**
- Card, table, request dialog; teacher list and buttons.
- Done when: the table matches the server rows for each state (on, off, expired, offline, revoked); a second request for the same setting shows the badge; the teacher can approve with an edited value; phone width is readable (table turns into cards under about 600 px).

**Phase 4: check and test**
- Run the existing `tests/` suite.
- Smoke test on the dev server (`tests/dev_server.py`), then on `test_claude` (memory: test changes that may differ on real AWS there first).
- Live test on the owner's platform only after the owner approves the deploy.
- Done when: a student asks for more storage, the teacher approves with a changed value, the student's table and the storage tile both show the new value, and nothing changed before approval.

**Phase 5: documentation (handoff)**
- `docs/API_REFERENCE.md` (new routes), `docs/DECISIONS.md` (decisions in section 4), `docs/ARCHITECTURE.md` (where the table is built), `docs/RUNBOOK.md` (how to debug a request that did not show), `docs/SETTINGS.md` regenerated, `CHANGELOG.md` entry.

## 6. Risks and how the plan handles them

- **Students flood the teacher with requests.** Caps in 3.3 (pending and daily), both in the registry.
- **A request asks for a huge value or a cost jump.** Range checks on the server, teacher sees the cost hint, nothing is automatic.
- **Teacher changes a value after a request was made.** The request keeps the "current value when asked" for context; approve sets the value the teacher confirms.
- **The table shows a value the server did not apply.** The table reads the same item the feature routes write, so they cannot disagree. Test (a) in phase 1 checks it.
- **Secrets or content leak into the table.** `student_limits.rows` has an allow list of fields, not a copy of the whole item. Test (b) in phase 1.
- **Clash with the student page redesign.** `web/limits.js` is a separate module, so either layout can host it.
- **Cost:** no AWS resource is added. Two registry numbers and one token item field. A deploy is still needed, so it waits for the owner's approval.

## 7. Not included

Students changing values directly (never), teacher seeing a student's content (unchanged privacy rule), e-mail notifications, editing the platform-wide registry from the student side, and new AWS resources.
