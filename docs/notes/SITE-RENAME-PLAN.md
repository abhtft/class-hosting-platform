# Rename a student's site (plan)

Status: plan only, nothing built (2026-12-09). Waiting for owner decisions D1 to D4 and approval.

## 1. Goal

The teacher can change a student's site name (the `slug`, the `<name>` in `<name>.example.edu`) after the student exists, without making a new student and without the student changing their token.

Today this is not possible. The name is set once at creation (`claim_slug()` in `lambda/portal.py`), and no route changes it. The only workaround is a new student with a new token (see the chat answer of 2026-12-09).

## 2. What the slug is today (read from the code)

The slug is used as a key in many places. Renaming it everywhere is the expensive option, so the plan keeps the internal slug and only changes the public name.

| Where | Key or use | Source |
|---|---|---|
| Lock record | `slug#<slug>` -> token id. The gateway resolves a host to a token through this lock | `portal.py:444`, `gateway.py:115` |
| Token record | `tok#<id>`, field `slug` | `portal.py:471` |
| Site files | `sites/<slug>/`, `archive/<slug>/`, `uploads/<slug>.zip` | `app.py:164`, `app.py:218` |
| Site address | `https://<slug>.<ROOT_DOMAIN>` or `https://<DISTRIBUTION_DOMAIN>/<slug>` | `app.py:329`, `auth.py:61` |
| Student backend | Lambda `sd-<slug>`, job Lambda `sd-<slug>_job`, log groups, `uploads/<slug>-backend.zip` | `backends.py:75`, `jobs.py:125` |
| Usage counters | `runs#`, `jobs#`, `jobsrun#`, `joblist#`, `job#`, `aiu#`, `sbytes#`, `sitems#`, `scoll#`, `sops#`, `inflight#`, `ip#` | `gateway.py`, `jobs.py`, `ai.py`, `storage.py` |
| Student data | `userdata/<slug>/`, data rows `<slug>#<collection>` | `storage.py:334`, `storage.py:399` |
| Traces | `trd#<slug>#...`, trace `app` field | `knowledge_api.py:85`, `traces.py` |
| Secrets with the slug in the text | AI key `ga_<slug>.`, knowledge key `ks_<slug>.`, storage key `cs_<slug>.` | `ai.py:257`, `knowledge.py:229`, `storage.py:154` |
| Sign-in (Google) | Cognito client `app-<slug>`, callback `<base>/api/auth/callback` on the site address | `auth.py:178-187` |
| Custom domain | CloudFront tenant `student-<slug>` with parameter `student=<slug>` | `domains.py:46-48` |
| Shown to the student | deploy result `url`, connector "Site address", portal list `url` | `app.py:177`, `connector.py:343`, `portal.py:364` |

Most of these are fine if the internal slug never changes. The one that would break is sign-in: the Cognito callback is built from the site address, so a new public name needs the old callback to keep working.

## 3. Options

| Option | What changes | Pros | Cons |
|---|---|---|---|
| **A. Public name alias (recommended)** | A second `slug#<new>` lock points to the same token. The token gets a `site_name` field for display. The internal `slug` never changes | Small: one route, one lock, a few display changes. Every key above stays valid. Custom domains and Cognito keep working | The old name is still in use (it can be kept as an alias, see D1). Sites are still stored under the old name in S3 |
| B. Full rename | Every key family above is copied or recreated; Lambdas, log groups, Cognito client and CloudFront tenant are recreated; S3 folders are moved | Clean name everywhere | Large, risky, many AWS resources (new Lambda and tenant cost money: ask first per CLAUDE.md). A mistake in the middle leaves a student half-moved |
| C. New token (today) | Nothing in code | Works now | Student gets a new token and a new repo secret; counters and data stay on the old name |

Recommendation: **A**. B can be planned later if the teachers really need the internal name to change too.

## 4. Design of option A

Data:
- `tok#<id>` gets `site_name` (public name, default = `slug`). `slug` stays the internal name.
- `slug#<site_name>` lock points to the same token id, written with `if_absent`.
- Old lock `slug#<slug>` stays while D1 says the old name keeps working.

Route (new): `PUT /api/admin/tokens/{id}/name` with body `{ "name": "<new>" }`, teacher session required.
1. Validate with the same rules as create: `SLUG_RE`, `RESERVED`, `legacy_names()`. Same error codes (`400` invalid or reserved, `409` taken).
2. Refuse if the token is revoked (`409`). Refuse if the name is already the site name (`200`, no change).
3. Write the new lock first (`if_absent`). Then update `tok#<id>.site_name`. If step 3 fails, delete the new lock (same rollback as `portal.py:479`).
4. Log `site_renamed` with token id, old name and new name. Never the token.

Public surfaces: show `site_name` in the portal list (`portal.py:364`), the connector's "Site address" (`connector.py:343`), and the deploy result `url` (`app.py:177`). Do not change the internal slug used in keys.

Sign-in: keep the Cognito callback on the internal host (no change to `auth.py`), so sign-in still works as long as the old name keeps routing (D1 = keep).

Concurrency: two renames at once. The `if_absent` lock makes the second one fail with `409`.

Cache: the gateway caches `slug -> token` for `gateway.cacheSeconds`. After a rename the new name is not cached yet; the old name may still be cached for that long. Acceptable; say so in the docs.

## 5. Phases (each with a done criterion)

- **Phase 0. Decisions.** Owner answers D1 to D4. Done when all four are answered.
- **Phase 1. Check the unknowns.** Confirm path-mode routing (`/<name>/` to `sites/<slug>/`) in the CloudFront setup, the Cognito callback behaviour for an alias host, and that a custom domain is unaffected. Done when the answers are written into this file. No code.
- **Phase 2. Data and route.** `site_name` field, lock, `PUT .../name`, rollback, log line. Done when unit tests pass: free name renames; taken name gives `409`; reserved gives `400`; revoked gives `409`; the old name still routes (if D1 = keep); two renames to the same name: one wins; rollback on a failed token update leaves no extra lock.
- **Phase 3. Public surfaces.** Portal list, connector address, deploy result show `site_name`. Done when tests show the new address and the old one is not shown as the site address.
- **Phase 4. Teacher page.** One "Rename" field on the student row, with a confirm step that says the address changes. Done when a rename works in the teacher page on a local dev host.
- **Phase 5. Docs.** `API_REFERENCE.md` (new route), `TECHNICAL_SPECIFICATION.md` (slug section, lines around 403 and 1203), `TEACHER_SETUP.md`, `RUNBOOK.md`, `DECISIONS.md`, `CHANGELOG.md` (Unreleased). Done when a new person can rename a site from the docs alone.
- **Final. Live test.** Sign-in, deploy and the new address on `test_claude` (the real-AWS test bed). Sign-in is touched, so this test runs right after Phase 3, not only at the end. Deploy to the live platform only after the owner says yes.

## 6. Decisions for the owner

| Id | Question | Recommendation |
|---|---|---|
| D1 | After a rename, does the old name keep working? | **Keep it** (alias). Old links and the Google sign-in callback keep working. Freeing it breaks sign-in until the callback is also changed |
| D2 | Who may rename? | Teacher only. The student cannot |
| D3 | Can a site that is offline (archived) be renamed? | Yes, the name changes, the site stays offline |
| D4 | Is option A enough for now, or does the internal name need to change too? | A now. B only if a real need appears |

## 7. Risks

- Sign-in: if the old name is freed, Google sign-in on the old callback fails. Covered by D1.
- A student may have shared the old address. D1 keeps it working.
- The gateway cache may serve the old name for a while after a rename.
- Path-mode installs (no `ROOT_DOMAIN`) may need extra CloudFront checks. Phase 1 covers it.
- The Claude connector and the student kit show the address from the token. Phase 3 must cover both, or the student sees the old name.

## 8. Not in this plan

- Renaming the internal slug, Lambda names, S3 folders, counters or secrets (option B).
- Renaming a Chatwoot business (`cw:` owners) or a personal Google site (`kind: personal`). Check separately in Phase 1.

## 9. Process

- No AWS resource is created or changed by option A. No Checkov exception is expected, but run Checkov if the template changes.
- This is a platform change, so it ships as a release (CHANGELOG, tag only with the owner's yes).
