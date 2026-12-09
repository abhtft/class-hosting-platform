# Plan: show the universal token of every project (teacher portal)

Status: BUILT LOCALLY (phases 1-3). Not committed, not deployed. Deploy and the live test on test_claude need the owner's yes.
Date: 2026-12-09

## Decisions (owner, 2026-12-09)

- D1: Secrets Manager only, one secret holding a JSON map (`TokenVault`). Built.
- D2: old projects use **Attach saved token** (no token changes for students). Built. No reissue.
- D3: the security trade-off is accepted; mitigations are in DECISIONS.md. Reveal is Show-click only, 30 seconds, logged. No extra confirm dialog.

## What was built

- `lambda/token_vault.py` (vault read/write, lock, MemoryVault for tests).
- `lambda/portal.py`: create stores the copy; `GET /api/admin/tokens/{id}/token`; `POST /api/admin/tokens/{id}/token/attach`; list shows `has_copy`.
- `template.yaml`: `TokenVault` secret (Retain), `TOKEN_VAULT_SECRET` and Get/Put on that secret for the app function only.
- `.checkov.yaml`: CKV_AWS_149 skipped with reason. Checkov: 35 passed, 0 failed.
- `web/teacher.js`: token section at the top of the project drawer; attach dialog.
- Tests: `tests/test_portal.py` (new cases); the other 24 portal-using test files get an in-memory vault. Full suite: see the final report.
- Docs: DECISIONS, RUNBOOK, ARCHITECTURE, CHANGELOG (Unreleased).

## Still to do (needs yes)

- Deploy (`node setup.mjs upgrade` or the release flow) and the live check on test_claude: create a project, Show, sign in with the shown token; open an old project and Attach.
- Commit on `main` after the yes.

## Note on the earlier wording

"Token shown only once" is now replaced for universal tokens only. Personal tokens are unchanged.

## What the code does today (checked)

- The teacher is the admin. The project list (`GET /api/admin/tokens`) returns every project, so the teacher can already see every card.
- The full token is created in `lambda/portal.py` `create_token()` (`mds_` + 16 random bytes). The database stores only `tok#<sha256>`, and `hint` = last 4 characters.
- `web/teacher.js` `showCreated()` shows the full token once, right after creation. After that, the drawer shows only `…abcd` (`drawerContent`, "Project token").
- So the teacher can **not** see an old token again. This is by design (the code says "shown only once"). Reviving it means changing that rule.

## Phases and "done" criteria

**Phase 1 — store a recoverable copy (backend).**
- On create, also store the token encrypted (`token_enc`). The key comes from Secrets Manager or KMS (decision D1).
- New admin endpoints: `GET /api/admin/tokens/{id}/token` (reveal, teacher only, logged without the value) and `POST /api/admin/tokens/{id}/token/attach` (teacher pastes a token he saved; the server checks `sha256(token) == id`, then stores the encrypted copy).
- Done when: unit tests in `tests/test_portal.py` pass for create, reveal, attach (right and wrong token), and personal-kind projects have no token; no token appears in any log line.

**Phase 2 — UI.**
- Top of the project drawer: a token row, masked `mds_••••abcd`, with **Show** (auto-hides after 30 s) and **Copy**. Projects with no stored copy show **Attach saved token** or **Reissue**.
- Creation: the new card appears on the board at once (it already does), and its drawer opens with the token at the top.
- Done when: `tests/test_web.mjs` passes and the drawer is checked in the browser on the local dev server.

**Phase 3 — docs and release.**
- Update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (why the "shown once" rule changed and the trade-off), `docs/RUNBOOK.md`, and `CHANGELOG.md`.
- Done when: docs match the code and the change is committed on `main` (after your yes).

**Live test (once, after Phase 3; auth-related, so test right away on test_claude):**
- Create a project, reveal its token, sign in with the revealed token, then check that old projects show "Attach saved token".

## Decisions needed from you

- **D1 — where the key lives.** Secrets Manager (about $0.40 a month) or a KMS key (about $1 a month). Both cost money, so I will not create anything until you say yes.
- **D2 — old projects (created before this change).** Their full token is gone. Options:
  - (a) **Attach**: if you saved the token somewhere, paste it and nothing changes for the student. Recommended.
  - (b) **Reissue**: a new token. The student must sign in again with it. Only with the student's knowledge.
- **D3 — security trade-off.** A recoverable token means a database leak exposes the working tokens. The mitigation is encryption, reveal only on click, and a log entry for each reveal. This reverses a rule written in the code, so it needs your yes.

## Out of scope

- Personal tokens (`mdp_`, Google sign-in): nothing to reveal, each person has their own.
- Student side: no change.
