# Testing: the teacher can show a project's master token again

How to check the feature from [../../archive/plans/MASTER_TOKEN_PLAN.md](../../archive/plans/MASTER_TOKEN_PLAN.md), in three layers: the automated tests, a local run with no AWS, and a check on your live platform after you release it. Each step says what you should see.

## 1. Automated tests (no AWS)

```bash
node tests/run.mjs                         # the whole suite; the step "master token: …" covers this feature
python tests/test_master_token.py          # the server only
node tests/test_master_token_page.mjs      # the teacher page only (static checks)
```

What `tests/test_master_token.py` proves:

| Check | Expected |
|---|---|
| A new project's token | starts with `mds_`, 26 characters, its SHA-256 is the project id, the token text is nowhere in the stored item |
| The project item | has `token_nonce` (32 hex) and `token_v: 1` |
| Student login with the token | works exactly as before |
| `GET /api/admin/tokens` (the list) | never contains a token; each project has `token_stored`, `token_viewable`, `token_shown_at` |
| `POST /api/admin/tokens/{id}/token` | the same token, `cache-control: no-store`, `token_shown_at` set, one `master_token_shown` log line with teacher, slug and request id, never the token or the nonce |
| No session, or a student session | `401` |
| `GET` on the same path, an unknown id | `404` |
| A project made before tokens were kept | `404` "not stored"; the view says `token_stored: false` |
| A Google-made project | `404` |
| A revoked project | `409`; the view says `token_viewable: false` |
| Extend | the shown token does not change |
| The signing secret changed | `409` "can no longer be shown", a `master_token_unshowable` line; the token still signs in |
| More than `tokens.revealsPerHour` (100) shows in one hour | `429`, a `master_token_capped` line; the next hour works again |

`tests/test_master_token_page.mjs` checks that every card and the drawer use the token row, the token is fetched per project with `POST`, it masks itself after 30 seconds, it is never kept in browser storage or written to the console, each "no token" case has its reason, and the teacher MCP has no reveal tool.

## 2. Local run (no AWS)

```bash
python tests/dev_server.py 8777
```

Open `http://127.0.0.1:8777/teacher.html` and sign in as `teacher` / `teacher-pass-123`. The terminal prints each demo student's token.

| # | Do | Expect |
|---|---|---|
| 1 | Look at the Projects tab | Alice, Bob, Carol and Dave show `mds_••••…` with their last 4 characters and **Show** / **Copy**. Erin (revoked) says "revoked, not shown". Frank (made "before tokens were kept") says "not stored". |
| 2 | Alice → **Show** | The full token appears, equal to the one the terminal printed for Alice; the button reads **Hide**. |
| 3 | Wait 30 seconds | It is masked again by itself. |
| 4 | Bob → **Copy** | "Token copied"; paste somewhere: it is Bob's token; the card stayed masked. |
| 5 | Open Alice's card (drawer) | "Project token" shows the same row plus **Copy message for the student**. |
| 6 | **Copy message for the student**, paste | Token, the student sign-in address, the site address, the end date. |
| 7 | Press **Refresh**, open Alice again | "Last shown" with the time of step 2. |
| 8 | Open Frank | "Not stored: this project was made before tokens were kept. If it is lost, revoke the project and make a new one." No buttons. |
| 9 | **New project** → create one | The box says "You can show this token again later from the project's card". The new card has Show and Copy, and Show gives the same token. |
| 10 | Revoke the new project, look at its card | "revoked, not shown". |
| 11 | Open `student.html`, sign in with a shown token | Works as before. |
| 12 | Browser developer tools → Network, press **Refresh** | The `tokens` list response has no `mds_` text except in the `/token` responses you asked for. |

Checked by Claude on 2026-12-09 with Playwright against this server: steps 1 to 6 and 8, and step 3 with a 31-second wait. No page errors.

## 3. On your live platform (after you approve the release)

Nothing new is created in AWS. Release as usual: `plan`, read it, `apply` (HANDOFF rule: only with your approval).

| # | Do | Expect |
|---|---|---|
| 1 | Open the teacher page | Every existing project says "not stored" (they were made before this release). Nothing else changed. |
| 2 | Make a test project (7 days) | Show and Copy work on its card; Show gives the token from the creation box. |
| 3 | Sign in on the student page with it, deploy the sample site | Works as before. |
| 4 | CloudWatch Logs, the portal function's log group, filter `master_token_shown` | One line per Show or Copy, with your username and the slug, no token. |
| 5 | Revoke and erase the test project | Its card is gone; no token remains anywhere. |

## 4. What this does not change

- Students: login, the kit, `npm run login` and deploys are the same; no kit version change.
- Google-made projects: unchanged; each person still has their own token on their project card.
- Existing projects: their token is still only a hash and cannot be shown.
- Rotation: still "revoke and make a new project".
