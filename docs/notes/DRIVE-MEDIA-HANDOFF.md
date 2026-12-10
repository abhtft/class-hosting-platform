# Handoff: Drive photos for the agent (closed 2026-12-06)

Read this first. Everything else is linked from here.

## What it does
- A business links a Google Drive folder (proved with a one-time code in the folder's description) and a catalog sheet (`file_id | title | use_when | keywords`).
- Photos in the folder that are listed in the catalog become items in the agent's media library, next to the uploaded files. The model picks them with the existing `MEDIA:` line; the platform fetches and attaches the file when the reply is sent.
- Not sent: a file not listed, outside the folder, not a photo (videos refused), over 10 MB, or unreadable. The customer still gets the text answer.

## Where it is
- Platform `main`: merge `109813e`, deployed to stack `student-hosting` (plan `7f5f49d7cc8407fc`, `UPDATE_COMPLETE`), logged in `docs/DEPLOY-LOG.md` (`e0bcd48`). `main` is pushed to origin.
- Code: `lambda/drive_media.py`, `lambda/drive_catalog.py`, `lambda/sheet_ownership.py` (folder kind), `lambda/sheet_actions.py`, `lambda/chatwoot_admin.py` (folder and test routes), `lambda/chatwoot_api.py` (send path), `config/settings.json` (`drive.maxMediaMB`).
- Tests: `tests/test_drive_media.py`, `tests/test_drive_catalog.py` (in `node tests/run.mjs`, 72 steps, all pass).
- Studio: branch `feat/drive-media` in `D:\Github_Codes\worktrees\drive-media\studio`, last commit `ef90013`. **Not merged** into Studio `main`, **not published**.

## Open items (in order)
1. **Studio merge and publish.** Studio main folder `D:\Github_Codes\Test\studio` is on `feat/lead-analytics` with another session's uncommitted changes (including `frontend/src/ToolsPage.tsx`). Do not switch, stash or reset it. When that session commits and returns to `main`, merge `feat/drive-media` with `--no-ff`, build (`npm run build`), publish Studio. Needs the owner's yes.
2. **Live photo test** in `docs/notes/DRIVE-MEDIA-TESTING-GUIDE.md` (folder, catalog, Check photos, make live, attach, Try, WhatsApp). Not run yet.
3. **Live suite `q41`** ("not refundable") failed in the post-deploy run (`40 of 45`). It was flaky before. Cause not checked. `office-hours` (must) has failed since the tool-first deploy.
4. **Push** of any later commits to origin needs the owner's yes.

## Known limits (v1)
- Photos only, 10 MB, sent as a second message after the text.
- Orchestrator agents (with departments) do not get Drive photos.
- Catalog range is typed in Studio (no tab picker). Row 1 must hold the column names.
- Photo downloads have no daily cap yet.
- The sheet read is cached about 60 seconds and counts against the daily read cap.
- Studio's local dev stub (`backend/admin_client.py`) does not know folder connections.

## Design decisions (why)
- Option A: catalog photos go through the media library, not a separate tool, so the model uses the same `MEDIA:` path for internal and external files.
- Drive is a media source, not a function the model calls. A sheet lookup IS a tool call.
- The platform checks every photo at send time and never sends a file it cannot verify.

## Related docs
- Testing (owner): `docs/notes/DRIVE-MEDIA-TESTING-GUIDE.md`
- Standard for linking tools and media: `docs/notes/TOOL-LINKING-STANDARD.md`
- Plan and phases: `docs/notes/DRIVE-MEDIA-PLAN.md`; spike: `docs/notes/DRIVE-MEDIA-SPIKE.md`
- Decision entry: `docs/DECISIONS.md` (2026-12-06)
- Board row and deploy rules: `D:\Github_Codes\worktrees\BOARD.md`, `docs/RUNBOOK.md`
