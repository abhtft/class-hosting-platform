# Drive media: full plan (phases, done checks, decision needed)

Status: 2026-12-06. Owner chose option A (media library), photos only. P1 to P3 are built on `feat/drive-media` (platform) and tested with fakes, including the owner's test of a photo tool. P4 (Studio screens) is built on `feat/drive-media` (Studio) and builds with `npm run build`; not merged or published. P5 (deploy, live test) waits for the owner's yes. Testing steps: `docs/notes/DRIVE-MEDIA-TESTING-GUIDE.md`. Builds on the spike in `docs/notes/DRIVE-MEDIA-SPIKE.md` (fetch, folder boundary, photos only: done on `feat/drive-media`).
Read with: `docs/notes/TOOL-INTEGRATION-LEARNING.md` section 10 (Drive folder steps) and section 11 (Google connection).

## 1. What the owner gets when all phases are done

1. In Studio, the business pastes a Drive folder link and a catalog Sheet link.
2. The business proves it owns the folder (a one-time code written in the folder description), as it does for sheets today.
3. The catalog Sheet lists photos: `file_id | title | use_when | keywords`.
4. A customer asks for a photo (for example "fee structure ka photo bhejo"). The agent finds the matching catalog row and sends that photo in the chat. A file not in the catalog, or outside the folder, is never sent.

## 2. Phases and "done" checks

### P1. Drive folder connection with ownership proof (platform only)
- `sheet_ownership` gets a `scope` argument (`"sheet"` by default, so today's behaviour and tests do not change). A folder uses its own namespace (`folderown#`, `folderpend#`) so a sheet ID and a folder ID can never collide.
- Confirm reads the folder description through the Drive API (`fields=description`, `drive.readonly` already in use).
- `tool_library`: connection type `drive_folder`; the folder link is parsed to a folder ID.
- **Done when:** tests cover: code issued; right code in the description binds; wrong code counts an attempt; 5 wrong codes burn it; another business cannot bind the same folder; an expired code is refused; a folder the service account cannot see is refused with a plain message. Mutation check: skip the binding check and the test fails.

### P2. Catalog lookup (platform only)
- The catalog is read with the existing `sheets_tool.run_lookup` (Sheets scope, no change). The catalog sheet itself must be bound as a sheet connection (existing ownership).
- A catalog row is kept only if its `file_id` has the Drive-ID shape. Rows with a bad ID are dropped and counted in the log (no values logged).
- **Done when:** tests cover: a row with a link instead of an ID is dropped; a search for "fees" returns the fees photo row only; the model never sees a `file_id` that is not in the catalog.

### P3. Sending the photo to the customer (platform only; needs decision 3.1)
- The fetch from the spike runs at send time. The bytes go to the Chatwoot conversation as an attachment, the same way the existing media library sends files (`chatwoot_api.send_media`).
- The catalog-level `use_when` tells the model when to send. Outcomes use the existing `attached | link | failed | unknown` results.
- **Done when:** tests with fake Drive and fake Chatwoot cover: attached photo; file outside the folder not sent; file not in catalog not sent; too big not sent (text answer still sent); a second send in the same conversation is not repeated (existing "already sent" rule).

### P4. Studio screens (Studio repo; built on `feat/drive-media` in its own worktree)
- Connection type `drive_folder` and tool type `drive_media` in `frontend/src/ToolsPage.tsx`. Built in the Studio worktree, not in the Studio main folder (which holds another session's uncommitted `ToolsPage.tsx` changes; not touched).
- The Studio local stand-in for the admin API (`backend/admin_client.py`) knows sheet connections only. It is for local development; the live platform is the one to test against.

### P5. Owner testing guide and deploy
- `docs/notes/DRIVE-MEDIA-TESTING-GUIDE.md` with step-by-step owner tests (see section 4).
- Deploy only on the owner's yes, through the deploy checklist (`docs/DEPLOY-LOG.md`). Merge and push only on the owner's yes.

## 3. Decision needed from the owner

**3.1 How does the photo reach the customer?**
- **Option A (recommended): through the existing media library.** The catalog rows become media items, so the agent uses the same `MEDIA:` line it already uses. One mechanism, one set of limits and the same "already sent" rule. The drawback: the catalog is read on each message that may need a photo (cost: one Sheets read, cached for 60 s).
- **Option B: a separate send tool.** The model calls a `send_drive_photo(file_id)` tool. More code paths, a second place for limits and checks. Recommended against unless the media library cannot be used.

Once you answer, I start P1 at once on `feat/drive-media`.

## 4. Testing guide outline (written in P5)

1. Create the folder, share it as Viewer with the service account, put the photos in it.
2. Create the catalog Sheet (`file_id | title | use_when | keywords`), share it with the service account, bind it.
3. Link the Drive folder in Studio, write the code in the folder description, confirm.
4. Create the tool, run the test lookup, publish live, attach to an agent.
5. Try tab: ask for a listed photo (expect a photo), an unlisted file (expect no photo), a photo outside the folder (expect no photo).
6. WhatsApp live test with the same three questions.
7. Record results in the guide. Any failure: send the log lines (step, kind, status), never file IDs.
