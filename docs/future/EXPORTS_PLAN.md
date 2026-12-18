# Teacher portal exports: plan

**Status:** Building · X1 built (live in 2.20.0, guide [../EXPORTS.md](../EXPORTS.md)); X2 and X3 open. *(Checked 2026-12-18; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> Phase X1 built (2026-12-12, owner said "execute plan", recommended defaults used); X2 and X3 not built. Guide: [../EXPORTS.md](../EXPORTS.md). Asked by the owner on 2026-12-12: "export in a tabular way the essential data to explore, for example an Excel sheet of which sites are deployed and working and which are not, a short lead export, and a few others."

## 0. One-screen summary

**What exists today.** Two downloads, both teacher-only:
1. **Leads → Export CSV** (`GET /api/admin/leads/export`, `lambda/leads.py` `export_csv`, button in `web/leads_admin.js`). 16 columns, follows the tab's filters, guards against spreadsheet formulas, logs `leads_export` with the row count. It is the long form: there is no short form and no per-site summary.
2. **Traces → Download an archive** (`GET /api/admin/traces/export`, paged, JSON lines gzipped in the browser). For debugging answers, not for a spreadsheet.

Nothing exports **site status**, students, usage, feedback or requests. The portal never checks whether a site **actually answers**: it knows the token state (`active`, `expired`, `offline`, `revoked`), `last_deploy_at` and the backend state, and `setup.mjs verify` checks sites from the teacher's laptop, but no screen says "working / not working". There is no portal audit log; exports are only logged as CloudWatch lines.

**What I suggest.** One new **Exports** tab that lists every export with a one-line description and a **Download** button, plus the existing buttons in their own tabs. Files are **CSV** (opens in Excel and Google Sheets, UTF-8 with a BOM so Hindi and ₹ show right); a single **Excel workbook** with every sheet comes in phase 2. Rows are built by the server, the file is made in the browser, nothing is stored in S3.

| # | Export | Rows | Personal data | Phase |
|---|---|---|---|---|
| E1 | **Sites status** (deployed, working, why not) | one per project | student name only | X1 |
| E2 | **Leads, short** (9 columns) | one per lead | contacts (as today) | X1 |
| E3 | **Leads per site** (counts, no contacts) | one per site | none | X1 |
| E4 | **Usage and cost** | one per project | none | X2 |
| E5 | **Feedback and site reports** | one per message | what people typed | X2 |
| E6 | **Requests** (renewals, AWS extras) | one per request | none | X2 |
| E7 | **People** (who is on each project) | one per person | e-mails only if ticked | X2 |
| E8 | **Everything** as one `.xlsx` workbook | sheets E1 to E7 | as each sheet | X2 |

**"Working" means:** the token is active, the site was published, its `index.html` is in the bucket, and a live request to its address returns `200` with HTML within 5 seconds (and the custom domain and backend, when the project has them, are healthy too). Details in section 2.

**AWS:** phase X1 needs **no new AWS resource or permission** (the portal function already reads `sites/*`). X2's nightly check may add one permission to the sweeper.

**Your decisions** (section 8), with my recommended answer: D1 one Exports tab (yes), D2 CSV first then workbook (yes), D3 live check on demand plus nightly (on demand in X1), D4 short leads = 9 columns (as listed), D5 member e-mails off by default (yes), D6 Meta audience file later (X3), D7 alert e-mail when a site starts failing (X2).

---

## 1. Where the buttons go

- A new **Exports** tab after **Usage**: a list of cards (name, what is in it, columns, "has personal data" badge, last exported by date and row count), each with **Download CSV**. Optional filters per card (date range, one project).
- Buttons stay where people look for them too: **Projects** gets **Export status** next to the search box; **Leads** keeps **Export CSV** and gets a small menu: *Full*, *Short*, *Per site*.
- The teacher's **Student view** (preview session) and student sessions cannot reach any export (teacher session only, `403` otherwise).

## 2. E1 Sites status: what "working" means and how it is checked

### Status values (one column, plain words, then the reason)

| Status | When | Example reason |
|---|---|---|
| **Working** | all checks below pass | – |
| **Working, attention** | passes, but expires in 7 days or less, slow (over 3 s), backend in error, or custom domain not live | "Expires in 4 days" |
| **Not working** | published, active, but the live check fails | "Site returns 404", "No index.html", "Timed out" |
| **Not published** | active, never deployed | "No deploy yet" |
| **Offline (expected)** | past its grace days, taken offline, or revoked. An expired token still in its grace days is **Working, attention** ("site goes offline on ..."), because the site is still served | "Taken offline on 2026-12-01" |

### Checks, cheapest first (stop at the first that fails)

1. **Record** (free, from the token list): status, `last_deploy_at`, backend `state` and `error`, domain `state`.
2. **Bucket**: `HeadObject sites/<slug>/index.html` (permission already there).
3. **Live**: `GET https://<slug>.<domain>/` from the portal function: no redirects to other hosts, 5 s timeout, read at most 64 KB, expect `200` and `text/html`. Record the code and the time in ms.
4. **Custom domain** (only when its state is `live`): same request to that host.
5. **Backend** (only when on and `ready`): `GET <site>/api/` counts as healthy unless it returns `5xx` or times out. Students' backends have no fixed health route, so a `404` is fine.

Only addresses the platform made, or a custom domain the platform shows as live, are requested, so the check cannot be pointed at other hosts.

### When it runs

- **X1, on demand:** the export (and a **Check now** button on the Projects tab) asks the server to check 20 projects per call; the browser loops, like the traces archive, so a call never comes near the 29 s function limit. 200 projects take about 10 calls. Results go into the file and onto each card as a small dot.
- **X2, nightly:** the daily sweeper checks every active site and stores `health: {status, reason, code, ms, checked_at, failing_since}` on the token item, so the export is instant and shows "failing since". Optional e-mail when a site that worked yesterday fails today.

### Columns

`project, student_name, kind, site_url, custom_domain, domain_state, token_status, created, expires, days_left, last_deploy, published (yes/no), status, reason, http_code, response_ms, checked_at, backend (off/ready/error), backend_deployed, features_on (ai storage knowledge leads playground sign-in), renewal_request (none/pending), team_size`

Never in it: tokens, token hints, master-token fields, signing nonces, env variable values, AI keys.

## 3. E2 and E3 Leads

- **E2 short** (for calling people back): `date, site, name, phone, email, interest, status, marketing_ok, source` where *source* is `utm_source`, else the referrer's host, else "direct". Same filters as the tab. Reuses `teacher_list` and `_cell`; only the column list changes.
- **E3 per site** (for the teacher's overview, no contacts): `site, student_name, lead_card_on, total, last_7_days, last_30_days, new, contacted, qualified, won, lost, spam, marketing_ok_share, top_source, last_lead`.
- The **full** CSV stays as it is.
- Later (X3): a **Meta audience** preset (e-mail and phone in Meta's upload format, **only** people who ticked marketing) and a Google Sheets push, as in the lead analytics plan phase L3.

## 4. E4 to E8 (phase X2)

- **E4 Usage and cost**: per project, this month: backend runs used / allowance, AI spent / cap, storage MB and operations, books and passages, traces level, AWS extras cost and cap. Same numbers as the Usage tab (`web/usage.js`), so no new reads.
- **E5 Feedback and site reports**: `date, from (student/teacher/visitor), project, type, area, summary, status, has_screenshot`. Screenshot links are left out (they expire in 15 minutes anyway). Reports add `reason`.
- **E6 Requests**: `date, project, kind (renewal/extra), what, state, decided_at, decided_how`.
- **E7 People**: `project, student_name, members, invited, linked_google`, and member e-mails **only** when the teacher ticks "include e-mail addresses".
- **E8 Workbook**: one `.xlsx` with a sheet per export, frozen header row, column widths, dates as real dates. Built in the browser with the existing `web/zip.js`, so no new library.

## 5. Privacy and safety

- **Teacher only.** Every export route checks the teacher session; preview and student sessions get `403`.
- **No secrets, ever.** A test feeds every export a project full of secrets and fails if any output contains `mds_`, `mdg_`, a 64-hex hash, a nonce, an env value, or an AI key.
- **Minors.** Student names are already visible to the teacher; e-mails of members (E7) are opt-in; lead contacts appear only in E2 and the full leads CSV, with the existing "keep it safe" toast. File names never hold a student's name (`sites-status-2026-12-12.csv`).
- **Formula guard** on every cell (`_cell` in `leads.py`, moved to a shared helper).
- **Nothing kept.** Files are made in the browser; no copy in S3, no link that lives on.
- **Audit line.** Every export writes `{"portal": "export", "name": "sites_status", "rows": 42, "filters": {...}}` (no personal data), and the newest 100 exports are kept as `exp#<ts>` items in the tokens table so the Exports tab can show "last exported". No new table.
- **Rate limit:** 30 exports an hour per teacher.

## 6. Size limits

- A function answer is at most 6 MB. Each call returns at most `exports.maxRowsPerPage` rows (default 2,000) or 4 MB, with a cursor; the browser joins the pages.
- Whole file at most `exports.maxRows` (default 20,000 rows); above that the teacher narrows the date range.
- Live check: `exports.checkBatch` 20 projects per call, 5 s each, 10 at a time.
- All four numbers go in `config/settings.json` (the settings registry), not in code.

## 7. Phases, tests, done when

| Phase | Build | AWS change |
|---|---|---|
| **X1** | Exports tab; E1 with record, bucket and live checks on demand; **Check now**; E2 and E3; shared CSV helper (BOM, formula guard, paging); audit line and `exp#` history; rate limit | none |
| **X2** | Nightly check in the sweeper with `failing_since` and optional alert e-mail; E4 to E7; E8 workbook | maybe `s3:GetObject` on `sites/*` for the sweeper |
| **X3** | Meta audience preset; Google Sheets push; weekly e-mail with the sites status file | depends on the Sheets plan |

**Tests (no AWS needed, in `node tests/run.mjs`):** columns are stable per export; the secret scan above; formula guard; BOM; paging and the row cap; status classification table (every row of section 2 with a fake bucket and a fake fetch: 200, 404, timeout, slow, redirect to another host); teacher-only (student and preview sessions get 403); rate limit; E2 matches the full CSV on shared columns.

**Done when:** on a real class, E1 says *Working* for a live site, *Not working* after its `index.html` is deleted, *Not published* for a new token and *Offline (expected)* for a revoked one; each file opens in Excel and Google Sheets with no garbled characters; the audit line appears; no export contains a token.

## 8. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| D1 | One **Exports** tab, plus buttons in Projects and Leads? | **Yes, both** |
| D2 | CSV first, the Excel workbook in X2? | **Yes** (CSV opens in Excel already) |
| D3 | Live "working" check: on demand only, or also nightly? | **On demand in X1, nightly in X2** |
| D4 | Short leads columns as in section 3? | **Yes** |
| D5 | Member e-mails in the People export: off unless ticked? | **Yes, off by default** |
| D6 | Meta audience file (marketing-ticked people only)? | **Later, X3** |
| D7 | E-mail the teacher when a working site starts failing? | **Yes, in X2, once per site per day** |
