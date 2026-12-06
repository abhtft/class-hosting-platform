# Drive media spike: fetch photos and videos from a shared folder

Status: spike on branch `feat/drive-media` (2026-12-06). Not merged, not deployed. Owner approval needed for merge, push and deploy.
Read with: `docs/notes/TOOL-INTEGRATION-LEARNING.md` (section 10: Drive folder steps), `docs/notes/DATA-SOURCE-PLAN.md`.

## Goal

The agent can send a photo or video that lives in a Google Drive folder the business shared with the platform's service account. Customer files are not copied into the platform's storage. The bytes pass through the platform only while one request is handled.

Two guards decide what can be sent:
1. **Catalog allowlist.** The file ID must be listed in the business's catalog Sheet (`file_id | title | use_when | keywords`). A file not in the catalog is never sent.
2. **Folder boundary.** The file must be inside the configured folder. The client's file ID is never trusted on its own: the parents are walked up on the server.

## In this spike (phase S1)

- `lambda/google_sheets_auth.py`: a scope parameter (`access_token(scope)`) with one cache entry per scope. `sheets_access_token()` keeps its behaviour (same scope, same cache rules, same log line shape).
- `lambda/drive_media.py`: `fetch_media(file_id, folder_id, catalog_ids)` returns `(bytes, mime_type)` or raises `MediaRefused(kind, message)`.
- `config/settings.json`: `drive.maxMediaMB` (default 10 MB). Read through `platform_settings`, never a number in the Lambda file.
- Tests with a fake transport: `tests/test_drive_media.py`, added to `tests/run.mjs`.

## Not in this spike (follow-ups, each needs its own yes)

- The connection type `drive_folder` and the ownership proof in the folder description.
- The tool type that lets the agent call the fetch (catalog read through `sheets_tool`, `when_to_use`, routing).
- Studio screens. Daily cap, cache, handover wiring for media.
- Any deploy or live test on AWS.

## Checks, in order (each refusal stops the chain; nothing is downloaded before the last check)

| # | Check | Refusal kind | Google call |
|---|---|---|---|
| 1 | File ID has a Drive-ID shape (letters, digits, `-`, `_`, 10 to 100 chars) | `bad_id` | none |
| 2 | File ID is in the catalog allowlist | `not_in_catalog` | none |
| 3 | Metadata of the file (`mimeType`, `size`, `parents`); 401, 403 or 404 is `not_found` | `not_found` | 1 |
| 4 | Boundary: walk the parents (breadth first, at most `MAX_PARENT_DEPTH` levels) until the folder ID is found. A parent the service account cannot see (such as the owner's My Drive root) ends that branch | `outside_folder` | up to depth |
| 5 | Type is `image/*` or `video/*` (Google-native `application/vnd.google-apps.*` refused by this rule) | `not_media` | none |
| 6 | Size is known and at most `drive.maxMediaMB` | `too_big` or `unknown_size` | none |
| 7 | Download (`alt=media`), then the size of the bytes is checked again | `too_big` | 1 |

Customers see one plain message per kind; the kind goes to the log. A refused file never reveals whether it exists outside the folder: check 4 and a missing file both give a refusal with no details.

## Scope

`drive.readonly` is needed for the download. `drive.metadata.readonly` is not enough (it cannot read bytes). The catalog Sheet keeps the Sheets scope (`spreadsheets.readonly`), so nothing about Sheets changes.

## Logging

Log step names, Google status codes, timings, refusal kinds and the business ID. Never log file IDs, file names, folder IDs, parents, tokens or bytes (the learning note's rule). `google_sheets_auth` already logs only step, status and timing.

## Limits

| Limit | Where | Default | Why |
|---|---|---|---|
| `drive.maxMediaMB` | `config/settings.json` | 10 MB | A photo fits; a long video often does not. Owner decision below. |
| `MAX_PARENT_DEPTH` | code, listed as kept in code | 10 | Folder nesting bound: stops a loop or a very deep tree. |
| Request budget | `google_sheets_auth.TIMEOUT_S` (4 s) | 4 s | A 10 MB download may not finish in 4 s on a slow link. Measure in the live test. |

## Open questions for the owner (not decided in this spike)

1. **Videos vs the 4-second budget.** Either raise the size and the budget for media, or send videos as a link. Recommendation: photos only in v1; videos after a live timing test.
2. **Vision and the model provider.** If the agent sends an image to a vision model, the file also goes to the model provider. This is the trade-off already noted to the owner.
3. **Daily cap and cache** for media reads: needed before the tool is live. Same rule as Sheets (durable cap in the table).

## Done criteria for this spike

- `python tests/test_drive_media.py` passes, and `python tests/test_google_sheets_auth.py` passes unchanged in its expectations.
- Each refusal kind has a test where the file would otherwise be sent (outside folder, not in catalog, Google-native type, too big, unknown size, bad ID, not found).
- Mutation checks: removing the boundary check, the catalog check, or the type check each makes a test fail.
- `node tests/run.mjs` passes on the branch.
- Docs: `docs/DECISIONS.md` entry, `CHANGELOG.md` Unreleased entry, `docs/ARCHITECTURE.md` line.
