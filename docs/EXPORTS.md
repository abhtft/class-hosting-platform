# Teacher exports

The **Exports** tab (and two buttons in the Leads tab) gives the teacher spreadsheet files of the portal's essential data. Plan and later phases: [future/EXPORTS_PLAN.md](future/EXPORTS_PLAN.md).

## What you can download (phase X1)

| File | What it answers | Personal data |
|---|---|---|
| **Sites status** (`sites-status-<date>.csv`) | Which projects are deployed and working, which are not, and why | Student first name only |
| **Leads, short** (`leads-short-<date>.csv`) | Nine columns for calling people back: date, site, name, phone, e-mail, interest, status, marketing OK, source. Follows the site, status and search chosen in the Leads tab | Names, phones, e-mails |
| **Leads per site** (`leads-sites-<date>.csv`) | One row per site: total, last 7 and 30 days, count by status, marketing OK share, top source, last lead | None |

The full 16-column leads file stays under **Leads → Export CSV**.

Files are CSV: they open in Excel and Google Sheets (a byte-order mark makes Excel read Hindi names and rupee signs correctly). They are made in your browser from pages the server sends; nothing is stored in S3.

## What "working" means (sites status)

| Status | When |
|---|---|
| **Working** | The token is active, the site was published, `sites/<name>/index.html` is stored, and its address answers `200` with a web page |
| **Working, attention** | It works, but: expires in 7 days or less, is in its grace days after expiry, answers slower than 3 seconds, its live custom domain fails, a custom domain is not live yet, or its backend is in error. The reason column says which |
| **Not working** | Published and not offline, but `index.html` is missing, the address returns another code (for example `404`), it times out after 5 seconds, or it cannot be reached |
| **Not published** | No deploy yet |
| **Offline (expected)** | Revoked, taken offline, or past its grace days |

Each project is checked cheapest first: the record, then the bucket (`HeadObject`), then one live request. Only the address the platform made for the project is requested, plus its custom domain when that is **live**; a redirect to another host is not followed. Twenty projects are checked per call (ten at a time), so a class of 200 takes about ten calls. **Without the live check** reads only the records and marks nothing Working or Not working.

The file also has: token status, created, expires, days left, last deploy, HTTP code, response time, checked at, backend state, features switched on, renewal request pending, and team size. It never has a token, token hint, master-token field, nonce, environment value or key.

## Safety

- Teacher session only (a student or the student view gets `401`/`403`).
- Every cell that starts with `=`, `+`, `-` or `@` gets a leading quote so a spreadsheet never runs it (a plain `+91…` phone number is left alone).
- Each page is logged as `{"portal": "export", name, rows, total, offset, done, filters}` with no personal data; the last page also writes a history line (newest 100 kept, expires after a year) that the tab shows as "Last downloaded".
- At most `exports.perHour` (30) exports an hour; the later pages of one file do not count again.
- Answers are `no-store`.
- Limits (page size, file size, projects per live call, exports an hour) are in the settings registry, group "Teacher exports".

## API

See [API_REFERENCE.md](API_REFERENCE.md). Code: `lambda/exports.py`, `web/exports.js`. Tests: `tests/test_exports.py`, `tests/test_exports_page.mjs`.

## Not yet

Usage, feedback, requests and people files, the Excel workbook, the nightly check with "failing since", the dots on project cards, and the Meta audience file are phases X2 and X3 of the plan.

**No new AWS resource or permission is needed**: the portal function already reads `sites/*`, reads the tokens table and the leads table.
