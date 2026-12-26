# Claude connector

A student adds the portal to Claude as a custom connector and signs in with their class token. Then, from any Claude chat (the phone
app too), Claude can build a site of plain pages (and a Python 3.12 backend when **Backend** is switched on for the project): read the
saved files, save changes, publish, undo the last publish, and inspect masked backend logs (`backend_logs`). When preview sites are switched
on (`docs/PREVIEW.md`), chat `publish` writes only to the **preview** address and **Make live** stays in the portal; when preview sites are
switched off, chat `publish` and `undo` update the live site directly after explicit confirmation (`student_said_yes: true`). Plan: `docs/notes/CLAUDE-CONNECTOR-PLAN.md`
(P1 sign-in and status, P2 site tools, P3 Python backend and `backend_logs`).

It is **off by default**.

## Switch it on

```
node setup.mjs plan --enable connector
node setup.mjs apply <plan id>
```

No new AWS function or table is created. The portal function gets three routes, and the portal's CloudFront distribution sends
`/mcp`, `/oauth/*` and `/.well-known/oauth-*` to it.

Switch it off again with `node setup.mjs plan --disable connector`, then `apply`. Every connector address then answers "Not found".

## What the student does

1. In Claude: Customize > Connectors > Add custom connector. Address: `https://<your portal address>/mcp`.
2. Press **Connect**. The portal's page opens. Type the class token there (never in a chat).
3. In a chat, switch the connector on and say what to build: "Make me a one-page site about my art class."
4. Claude saves the pages, shows what it made and asks before publishing. The student says yes; the preview address opens with a
   small Preview label.
5. Happy with it: open the portal and press **Make live**. Not happy: "change the heading" in any later chat, or "undo the last publish".

Claude's Free plan allows one custom connector. On a Team plan only an owner can add it.

## How it works

| Step | Address | Note |
|---|---|---|
| Discovery | `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | The first call to `/mcp` answers 401 and names the first one |
| Registration | `POST /oauth/register` | Only Claude's return addresses. Nothing is stored |
| Sign-in | `/oauth/authorize` | The page that takes the token. PKCE (S256) is required |
| Tokens | `POST /oauth/token` | Access token (60 minutes) and a one-use refresh token (30 days) |
| Tools | `POST /mcp` | MCP over Streamable HTTP, stateless, JSON replies |

The lengths and the file limits are settings (`docs/SETTINGS.md`, group "Claude connector").

## The tools

| Tool | What it does |
|---|---|
| `site_status` | Live and preview addresses, token state and expiry, last publish, the saved draft, the limits, and Python backend state |
| `list_files`, `read_file` | The saved draft: the student's personal project in project sync (`docs/PROJECT_SYNC.md`) |
| `save_files` | Adds, replaces or deletes text files in the draft (including `backend/app.py` and `backend/schemas/*.json` when Backend is switched on). Commit by `connector`, labelled "Saved from Claude". Nothing is published |
| `publish` | Zips the frontend draft and publishes to preview (when previews are on, leaving a Make live candidate) or directly live (when previews are off). If `backend/app.py` is present and Backend is on, bundles platform helpers (`class_*.py`) and deploys the Python backend too, then waits up to 8 seconds for it and says whether it is ready. Needs `student_said_yes: true` |
| `undo` | Puts back what the previous chat publish showed, on the preview/live site and in the draft. One step. Needs `student_said_yes: true` |
| `backend_logs` | Reads recent masked CloudWatch log lines or errors from the student's Python backend function (`backends.logs`) |

Limits of a chat-built site: plain pages (HTML, CSS, JavaScript and other text files), `index.html` at the top, optional `backend/app.py`
and `backend/schemas/*.json` when Backend is enabled, 50 files of 200 KB each (settings `connector.maxFiles`, `connector.maxFileKB`). Platform
`class_*.py` helpers (`class_app.py`, `class_ai.py`, `class_storage.py`, `class_log.py`, etc.) are bundled automatically when publishing from
`portal/starter-kit.zip`. A personal project that holds computer-kit files (`package.json`, Node backends, or pictures) is read-only from chat.

What each chat publish showed is one small item, `conn#<slug>` (the current and the previous file list, by SHA-256). No file is copied.
Compacting the project keeps those files; deleting the project removes the item.

## Safety

- The sign-in decides the site. No tool takes a site name.
- The live token record is checked on every call. Revoking or expiring a token ends the connection at once.
- The connector's access token cannot open the student page, and a student page session cannot use the connector.
- A network that types many wrong tokens is paused for a while.
- The connector works only through the portal's CloudFront address.
- Tokens, codes and typed values are never logged, and neither is file text.
- A chat publishes to the preview when previews are switched on (Make live stays in the portal), or directly to live only when previews are switched off.
- Claude is told to publish and undo only after the student says yes in the chat; both tools refuse without `student_said_yes`.
- If the preview was last published from somewhere else (a computer or the portal), `publish` refuses until the student agrees to replace
  it (`replace_other`), and `undo` never goes back over it.
- Refusals are tool answers Claude reads and passes on ("only text files", "a file can be up to 200 KB", "frozen by your teacher").

## Debugging

Look at the portal function's log for lines starting `{"portal": "connector_`.

| Line | Meaning |
|---|---|
| `connector_register_refused` | Claude asked for a return address the platform does not allow. The line shows it |
| `connector_authorize_refused` | The sign-in link was wrong (`reason`) |
| `connector_sign_in_failed` | A wrong token was typed |
| `connector_access_refused` | An access token was expired, revoked or not a connector token |
| `connector_oauth_error` | The token step failed (`error`) |
| `connector_tool` | A tool call: `tool` and `slug` |
| `connector_saved`, `connector_published`, `connector_undone` | A save (`files`, `rev`), a preview publish or an undo |
| `connector_crash` | A bug: `type` and `at` say where |

If Claude cannot add the connector at all, open `https://<portal>/.well-known/oauth-authorization-server` in a browser. It must show JSON.
"Not found" means the switch is off.

## Tests

`tests/test_connector.py` (sign-in and MCP) and `tests/test_connector_site.py` (the P2 tools through `app.handler`), both part of
`node tests/run.mjs`.
