# Drive photos for the agent: owner testing guide

Status: 2026-12-06. Branch `feat/drive-media`. **Not deployed.** Studio screens are not built yet (phase P4 is blocked, see `docs/notes/DRIVE-MEDIA-PLAN.md`), so the steps below use the admin API. Each step says what to expect. When Studio has the screens, the same steps are done there.

Nothing here sends a file to a customer until the platform is deployed and the agent is live. Test on your test business first.

## What the agent does

1. A customer asks for something ("fee structure ka photo bhejo").
2. The agent finds the matching row in your **catalog Sheet** and writes its reply.
3. If the row's photo is in your **Drive folder**, the platform fetches it and sends it as a separate chat message after the text.
4. A photo that is not in the catalog, is outside the folder, is not a photo, or is larger than 10 MB is never sent. The text answer still goes out.

The photo is not read by the AI model. Only its title and "use when" text are shown to the model.

## Before you start

- A Google account that owns the folder and the catalog Sheet.
- The service account address. Studio shows it on the connection screen; in the API it is the `share_with` field of the connection answer.
- The platform deployed with `drive_media` support (after your yes on the deploy).

### 1. The Drive folder (the photos)

1. In Drive, create a folder, for example `Studio_Photos`. Use a normal folder, not a Google "Project".
2. Share it with the service account address as **Viewer**. Never Editor.
3. Put the photos in the folder (JPEG or PNG; under 10 MB each). Subfolders work.
4. Copy the folder ID: the part after `/folders/` in the folder link.

### 2. The catalog Sheet (the list of photos)

1. Create a Google Sheet. Tab name `Media`. Row 1 must be exactly:
   `file_id | title | use_when | keywords`
2. One row per photo:
   - `file_id`: the Drive file ID (the part between `/d/` and `/view` in the file link). **Not the link.** The ID does not change when the file is renamed.
   - `title`: short name, shown to the model.
   - `use_when`: when to send it, for example "Customer asks about fees or fee structure."
   - `keywords`: optional, comma separated.
3. Share the Sheet with the service account address as **Viewer**.
4. Link the Sheet as a sheet connection, with the usual ownership code (write it in cell A1 of a tab named `Studio check`, then confirm). This is the same as the schedule and fee sheets.

### 3. Prove you own the folder

Call the admin API for the folder connection (see section 4 for how to create it):

- `POST /admin/connections/<folder-connection-id>/folder-code`: the answer has a `code` and `where` ("the description of the folder").
- Edit the folder in Drive, set its **description** to the code (other words in the description are fine, the code must be one word of it).
- `POST /admin/connections/<folder-connection-id>/folder-confirm`: expect `status: "bound"`.

Wrong code: `code_mismatch`, and the owner may try again (5 wrong tries use the code up; ask for a new one). A folder the service account cannot see: `folder_unreadable` with a plain message (check the share in step 1).

### 4. Create the connections and the tool

1. Folder connection: `POST /admin/connections` with `{"title": "Photos", "type": "drive_folder", "folder": "<folder link>"}`. Expect `status: "pending"` until step 3 is done.
2. Catalog connection (if not already bound): the usual sheet connection, `type: "google_sheet"`, with its code.
3. Tool: `POST /admin/tools` with:
   ```json
   {"id": "photo_list", "title": "Photos", "type": "drive_media", "connection": "<folder-connection-id>",
    "when_to_use": "Use when the customer asks to see a photo of a fee, a place or an offer.",
    "settings": {"range": "Media!A1:D50", "catalog": "<catalog-connection-id>"},
    "limits": {"max_rows": 10}}
   ```
   `max_rows` is 1 to 20: the most photos offered to the agent per message.
   A wrong type is refused: a sheet tool cannot point to a folder, and a photo tool needs a folder connection and a sheet catalog.
4. Test the tool, then publish it live the same way as the other library tools: `POST /admin/tools/photo_list/test`, then `POST /admin/tools/photo_list/live` with `{"revision": 1}`.
5. Attach `photo_list` to the agent (`tool_refs`).

## Test cases

Run each one in the agent's test chat (Try), then once on WhatsApp. For Try, the answer shows the media the reply would send (its `id` and `name`). The photo itself is only attached on a live channel.

| # | Setup | Customer asks | Expect |
|---|---|---|---|
| 1 | Row in catalog, file in folder | the fee structure photo | Text answer, then the photo as a chat message |
| 2 | File in folder, **no row** in catalog | the same photo by another name | Text only. No photo |
| 3 | Row in catalog, file **removed from the folder** (or never shared) | the photo | Text only. Logs: `drive_photo_refused kind=not_found` |
| 4 | Row in catalog, file is a **video** | the video | Text only. Logs: `kind=not_media` |
| 5 | Row in catalog with a **link** in `file_id` | any | Row ignored. Logs: `drive_catalog ... dropped=1` |
| 6 | Catalog Sheet **unshared** from the service account | any | Text only. No error to the customer. Logs: `drive_catalog ... handover=sheet_not_shared` |
| 7 | Photo **over 10 MB** | the photo | Text only. Logs: `kind=too_big` |
| 8 | Ask the same photo twice in one chat | again | No second copy: the agent points to the photo already sent in this chat |

For each case also check: the customer always gets the text answer; no file ID or folder ID appears in the logs (search the logs for the ID; expect nothing).

## Where to look

- Logs (worker): lines starting `drive_catalog` (counts), `drive_media` (steps and refusal kinds), `drive_photo_refused` (why a photo was not sent), `sheet_actions` (folder code and confirm).
- Test chat: the media list of the answer.

## Known limits (v1)

- Photos only (JPEG, PNG, WebP, GIF). Videos are refused until a timing test is done.
- 10 MB per photo (`drive.maxMediaMB`).
- The photo is a second chat message after the text, not one message with the text.
- Orchestrator agents (with departments) do not offer Drive photos yet.
- The catalog is read at most every 60 seconds and counts against the daily read cap (300 reads per business per day).
- Photo downloads have no daily cap yet (follow-up).
- If a photo is refused or cannot be fetched, the customer does not get it and is not told why. The owner sees it in the logs.

## When something goes wrong

Send the owner-safe part of the log line (the kind, step and status), never a file ID, folder ID or link. Check the connection status in the admin API first: `status: "bound"` for both the folder and the catalog.
