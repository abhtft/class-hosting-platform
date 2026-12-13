# The teacher can see every project's master token (plan)

> **Archived 2026-12-13.** Built: M1 to M3 live since 2.20.0. What is true today: [TECHNICAL_SPECIFICATION.md](../../TECHNICAL_SPECIFICATION.md) (tokens), [STATUS.md](../../STATUS.md). Kept as the record of what was decided and why; git keeps the history.

> **Status: M1 to M3 built (not released, not tried on real AWS).** Written 2026-12-09. D1 decided by the owner (derive the token, option A); D2 to D7 took the recommended answers at the owner's request. How to check it: [../../learning/testing/MASTER_TOKEN_TESTING.md](../../learning/testing/MASTER_TOKEN_TESTING.md). As built: the card shows `Show`/`Copy` without the student message (that is in the drawer), a card of an old project says "Token …abcd · not stored", and the cap counts per teacher per clock hour. No live AWS change is part of writing this plan. When built, the behaviour moves to `TECHNICAL_SPECIFICATION.md`, `API_REFERENCE.md` and `DECISIONS.md`, and this file becomes a design note.

## 1. The goal

The teacher is the super admin of the platform. Today the teacher sees a project's **master token** (the `mds_…` deploy token made by **New project**) exactly once, at creation, and after that only its last four characters (`…abcd`). If the teacher loses it, the only way back is to revoke the project and make a new one.

From the release that ships this plan onwards, **every newly made project keeps its master token recoverable**, and the teacher can see and copy it from that project's card and drawer at any time. **Existing projects are not changed**: their token was never kept, cannot be rebuilt, and their card says so plainly.

## 2. How it works today (what the code does)

| Piece | Where | What it does |
|---|---|---|
| Creation | `lambda/portal.py` `create_token()` | `token = "mds_" + secrets.token_urlsafe(16)`; stores only `token_hash(token)` (SHA-256) and `hint` (last 4 chars). The only place a master token is made. |
| Identity | `tok#<sha256>` item in `TokensTable` | The **site id is the SHA-256 of the token**. It is the DynamoDB key, the id in every `/api/admin/tokens/{id}/…` route, and the subject of every student session. |
| Login | `student_login()` | Hashes what the student pasted and looks up `tok#<hash>`. |
| Teacher UI | `web/teacher.js` `showCreated()`, `projectCard()`, drawer "Project token" section | Shows the token once ("Copy it now. For security it is shown only once."), then `…hint (yours to hand out)`. |
| Google-made sites | `lambda/access.py` `create_site()` | A random secret nobody ever sees; each member has their own `mdp_` card token. `kind: "personal"`. |
| Precedent | `lambda/access.py` `derive_card_token()` / `card_secret()` | A member's card token is **derived** from the platform's signing secret and a stored nonce (`HMAC(secret, site, account, nonce)`); only its hash and the nonce are stored, so the card can show it again. Accepted in `DECISIONS.md` (2026-12-03). |
| Signing secret | SSM parameter `TEACHER_PARAM` (`secret` field) | Made once by `node admin.mjs teacher-setup`; re-running keeps it. Signs every session. |

Two facts shape the plan:

1. **The token cannot be rotated without changing the site's id**, because the id is its hash. So "rotate" today means "revoke and make a new project". This plan does not change that (section 6).
2. **There is already an accepted pattern for showable tokens** (the card token). Reusing it keeps one way of doing this in the codebase.

## 3. Where and how the token is kept

### Recommended (option A): derive it, like the card token

At creation the platform picks a random 16-byte `token_nonce`, and the token becomes

```
token = "mds_" + b64url( HMAC-SHA256( K_master, token_nonce )[:16] )
K_master = HMAC-SHA256( signing secret, "master-token" )      # its own key, separate from every session key
```

The item stores `token_nonce` and `token_v: 1` next to the hash, exactly as today otherwise. The token text is never written anywhere. To show it, the server recomputes it and **checks that its SHA-256 equals the item's id** before returning it; if not (the signing secret changed), it answers 409 "This token can no longer be shown", like `card_secret()`.

- The token looks and works exactly like today's (`mds_` + 22 characters). Login, the kit, `npm run login` and the student page need no change, so **no kit version bump**.
- A DynamoDB backup, export or leaked table alone gives nothing: the nonce is useless without the signing secret.
- **No new AWS resource and no new IAM permission.** The function already reads the signing secret.
- Cost of the choice: whoever holds the signing secret can derive every master token. That person can already sign a teacher session and call the reveal route, so the secret's blast radius grows on paper but not in practice. Same trade-off as the card token, already accepted.

### Alternative (option B): encrypt it with a KMS key

A new symmetric KMS key `MasterTokenKey`. At creation, `kms:Encrypt` the token with encryption context `{"site": <id>}` and store the ciphertext (~200 bytes) on the item; the reveal route calls `kms:Decrypt` with the same context.

- Pros: an independent key with its own policy; **every reveal is a CloudTrail event** for free; key rotation is managed by AWS; a teacher-secret leak alone does not expose tokens at rest.
- Cons: about **$1 a month** for the key plus a fraction of a cent per thousand reveals; a new IAM permission on the portal function, which **breaks the rule written in `template.yaml` that no function role has any `kms:` permission** (only the kit-signing key exists, used from the teacher's machine); one more thing to set up and explain; an AWS call on every reveal.

**Why A is recommended:** this is a small class platform on a free-plan account, the card token already set the pattern, the stolen-secret case is already "game over" for both options (a forged teacher session reveals tokens either way), and A keeps the zero-new-resources, no-`kms:` rule. Choose B if CloudTrail-grade audit or a separate key is worth $1 a month to you.

### Not recommended

- **Plaintext on the item.** Any table read, backup or debug print would leak every token.
- **Secrets Manager, one secret per project.** $0.40 per project per month and a lot of moving parts for 22 characters.

## 4. What the teacher sees

| Place | New behaviour |
|---|---|
| **Project card** (`projectCard`) | A token row: `mds_••••••••••••abcd` with **Show** and **Copy**. Show reveals it for 30 seconds, then it masks itself again. Copy works without revealing. |
| **Drawer, "Project token"** | The same row, plus "Copy message for the student" (address, token, expiry) that today exists only at creation. |
| **New project dialog** (`showCreated`) | Same as today, but the warning becomes "You can show this token again from the project's card." |
| **Old project** (made before this release) | `…abcd` and a muted note: "Not stored: this project was made before tokens were kept. If it is lost, revoke the project and make a new one." No Show or Copy button. |
| **Google-made project** (`kind: personal`) | Unchanged: "none: each person has their own". There is no master token anyone has seen. (Showing members' card tokens to the teacher is a separate question, D6.) |
| **Revoked project** | No Show button: a revoked token cannot sign in, and keeping it hidden avoids handing out something that looks valid. |

Masked by default matters because the teacher page is often on a projector or a shared screen in class.

The **list** route (`GET /api/admin/tokens`) never carries a token. The view only gains `token_viewable: true|false`. The token comes from a separate, per-project call, so loading the page or a stray screenshot of the network tab never contains every token at once.

## 5. Server changes

New small module `lambda/master_token.py` (keeps `portal.py` edits to a few lines, see section 8):

- `new_token()` returns `(token, nonce)`; `create_token()` calls it instead of `secrets.token_urlsafe` and stores `token_nonce`, `token_v: 1`.
- `reveal(item, teacher, now)` recomputes, checks the hash, records `token_shown_at` and `token_shown_count` on the item, writes the log line, returns the token. Old item (no nonce) → 404 "This token was not stored." Revoked → 409. Hash mismatch → 409.
- New route: `POST /api/admin/tokens/{id}/token` (teacher session only). POST, not GET, so it is never cached or prefetched; the reply has `cache-control: no-store`.
- `view()` adds `token_viewable` and `token_shown_at`.

**Audit.** Every reveal writes one structured line, `{"portal": "master_token_shown", "teacher": <username>, "slug": …, "request_id": …}` (never the token), the same style as `student_preview_opened`. The drawer shows "Last shown 9 Dec, 18:40". When phase R3 of the admin approval plan adds its audit list, reveals become entries in it (section 8). With option B, CloudTrail adds a second, AWS-side record.

**Limits.** A soft cap of 100 reveals per hour per teacher session (a setting in `config/settings.json`), so a stolen session cannot quietly bulk-copy every token by script; the page itself never comes close.

**Teacher MCP.** No reveal tool in `teacher-mcp`. Tokens would end up in an AI conversation's transcript; the teacher copies them from the page instead.

## 6. Creation, rotation, revocation

- **Creation:** as section 5. One code path (`create_token`), so nothing else changes.
- **Revocation:** unchanged (`revoked: true`). The nonce stays on the item, but reveal refuses a revoked project. Erasing a project removes the item and with it the nonce.
- **Expiry, extend, approve, offline, online:** unchanged; the token does not change, so the shown token stays correct.
- **Rotation ("New token" for a master token):** **not in this plan.** Because the site id is the token's hash, rotating means moving the site to a new id (the item, the slug lock, student sessions, and every feature record keyed by that id) or adding an alias record that login follows. That is a project of its own (D4). Until then, a leaked master token is handled as today: revoke and make a new project.
- **Signing secret changes** (only if the SSM parameter is emptied and `teacher-setup` is run again): every master token **still works**, but cannot be shown; the card says "This token can no longer be shown." (Option B is immune to this.)

## 7. Security trade-offs, stated plainly

| Kept as a hash only (today) | Recoverable (this plan) |
|---|---|
| A full read of the table, a backup or the signing secret never gives a working master token. | The signing secret (A) or the KMS key (B) together with the table gives every new token. |
| A stolen teacher session can revoke, extend or open the student view, but **cannot** read tokens. | A stolen teacher session can also **read and copy** every new token (up to the hourly cap), so the student can be impersonated outside the session's 8 hours. |
| Losing a token means revoke and remake. | The teacher can always hand the token out again. |

Ways the plan keeps the new risk small: masked by default, per-project reveal only (never in the list), POST with `no-store`, an audit line per reveal, an hourly cap, nothing in the teacher MCP, revoked tokens never shown. A further step, if you want it later: **ask for the teacher password again before the first reveal in a session** (D5).

## 8. Overlap with the admin approval work (PRs #9 to #11, R3 next)

| File | This plan | Admin approval | How to avoid a clash |
|---|---|---|---|
| `lambda/portal.py` | `create_token()` (2 lines), `view()` (2 fields), one route line | Routes for requests and grants; R3 revoke and audit | Logic lives in the new `lambda/master_token.py`; `portal.py` gets only hook lines in functions R3 does not touch. |
| `web/teacher.js` | `projectCard()`, drawer "Project token" section, `showCreated()` | Requests tab and drawer **grants** section | UI in a new `web/master_token.js` (like `web/resource_requests.js`); `teacher.js` gets one call per place. |
| Audit | A log line per reveal now | R3 adds "an audit list of every decision" | Use the same audit record shape; when R3 lands, reveals are written to it too. Whichever ships second adapts. |
| `template.yaml` | Nothing with option A; a KMS key and one permission with option B | R2/R3 add provisioner resources | Only option B touches it, in a separate resource block. |
| Kit (`starter/`, `VERSION`) | Nothing | Bumped to 2.18.0 | No kit bump needed for this plan. |

## 9. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| **D1** | How is the token kept? A: derived from the signing secret (free, no new AWS) or B: KMS-encrypted (~$1/month, CloudTrail audit) | **Decided 2026-12-09: A** |
| **D2** | On the card: masked with Show/Copy, or always visible? | **Masked with Show/Copy** (projector-safe) |
| **D3** | Audit: a log line and "last shown" on the project now, joining R3's audit list later? | **Yes** |
| **D4** | Rotation of master tokens: leave as "revoke and remake" for now? | **Yes, rotation is a later project** |
| **D5** | Ask for the teacher password again before revealing? | **No for now**; add later if the portal is ever shared |
| **D6** | For Google-made projects, should the teacher also see each member's card token? | **No** (each person's token is theirs; the teacher can use Student view instead) |
| **D7** | Show the token on revoked projects? | **No** |

## 10. Phases

| Phase | What | Done when |
|---|---|---|
| **M1 server** | `lambda/master_token.py`, `create_token()` hook, reveal route, `view()` fields, log line, hourly cap setting, tests (`tests/test_master_token.py`): a derived token's hash is the id; login works with it; old item → 404; revoked → 409; changed secret → 409; list never contains a token | Unit tests green |
| **M2 web** | `web/master_token.js`, card row, drawer row with "Copy message for the student", new-project wording, old-project note, 30 s re-mask | Checked in a browser against a local stack |
| **M3 docs and release** | `DECISIONS.md`, `API_REFERENCE.md`, `TECHNICAL_SPECIFICATION.md`, `SECURITY.md`, `TEACHER_SETUP.md`, `CHANGELOG.md` | Platform deploy planned and applied **only with the owner's approval** (HANDOFF rule) |

Size: about a day of work for M1 and M2 together with option A; add half a day for option B (key, policy, permission, template tests).
