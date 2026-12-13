# Plan: add a person by e-mail, they copy a token from the card

> **Archived 2026-12-13.** Built and deployed (4 Dec 2026). What is true today: [PROJECT_HOME.md](../../PROJECT_HOME.md), [STUDENT_IDENTITY.md](../../STUDENT_IDENTITY.md). Kept as the record of what was decided and why; git keeps the history.

Approved by the owner on 2026-12-03 with the recommendations of section 7, against version 2.14.0.

**Status:** phases 1 (backend) and 2 (web) built, committed and deployed to the owner's live platform on 2026-12-04; the local suite passes, and live the new routes refuse a caller with no session. Phase 3 (live test) and phase 4 (remove pairing; the kit also has to recognise `mdp_` in its secret check and output masking) are open.

## 1. The wanted flow

1. The teacher opens a project card, **People**, and adds an e-mail address.
2. That person signs in with Google using that address.
3. The project's card appears on their home, with their own token.
4. They copy the token and use it (`npm run login`, a CI secret), or press **Open** to upload in the browser.

Nothing else is needed: no pairing code, no list of computers, no linking of old tokens.

## 2. What happens today (read from the code)

| Step | Today |
|---|---|
| Teacher adds an address | Works. The text under **People** says each person "gets their own token for this project" |
| Teacher has Google sign-in off | Addresses are accepted with no warning, but those people cannot sign in |
| Person signs in | Sees the card with the status and "open the project". **No token. No upload.** (`web/google.js`) |
| Person wants to upload | Must have a kit project on a computer, run `npm run login -- --google`, copy an 8-character code to the web page, choose the site, go back to the terminal. There is no browser upload for a Google sign-in |
| Same page also shows | Request a new project, class projects (green/red), Pair a computer, Your computers, Link a token you already have |

## 3. Why it was built this way, and the verdict

Reasons for pairing:

- The platform stores only the SHA-256 of a token, so it cannot show one again.
- The token is made on the computer and never passes through a clipboard, a chat or an AI editor.
- Each computer can be signed out alone, and its token ends after 30 days.

Verdict: **the owner's objection is justified.**

- These protections cost the person several concepts and a terminal, for a class platform where a teacher can already remove a person in one click.
- A person without a terminal cannot upload at all after signing in with Google. That is a gap, not only complexity.
- The owner had already decided on 2026-11-18 that each member sees and copies their own token (the "Reveal" step of the project-home plan). Invitations were built; Reveal was not (`docs/FUTURE.md` section 14, P3). Pairing was left as the only way.

What is lost by copying a token: whoever gets the copied text can act as that person on that project until they press **New token** or the teacher removes them. The token stays hidden until **Show** or **Copy**, belongs to one person and one project, and stops with the project.

## 4. Design

### 4.1 The card token

- One token per person per project, prefix `mdp_` (the existing personal kind).
- **Derived, not stored:** `HMAC(platform signing secret, site id | account id | nonce)`. The table keeps only the hash (for login) and the nonce, in the existing `cred#` item with `kind: "card"`. The same token can be shown at any time.
- Made on the first **Show**, **Copy** or **Open**.
- **New token** deletes the old item and makes another nonce; the old token stops at once.
- No lifetime of its own: it works while the person is on the project and the project is not revoked. The project's expiry rules apply as for every token.
- If the signing secret ever changes, the derived value no longer matches the stored hash; the card then asks for **New token**. Setting the teacher password again keeps the secret (`admin.mjs teacher-setup`).

This replaces the KMS-encrypted storage in the 2026-11-18 plan: no new AWS resource, no new IAM permission, no monthly cost. A copy of the table alone reveals no token. Someone who holds the signing secret could derive tokens, but that secret can already sign any session.

All existing checks stay: remove a person, turn an account off, or turn Google sign-in off, and the token and its open sessions stop on the next request.

### 4.2 New routes (Google session, members only)

| Route | Does |
|---|---|
| `POST /api/student/google/sites/{id}/token` | Returns the caller's token for that project |
| `POST /api/student/google/sites/{id}/token/new` | Replaces it |
| `POST /api/student/google/sites/{id}/open` | Returns a student session for that project, so the existing upload page works without pasting anything |

A project the caller is not on answers 404. Each call is logged (request, account id, site, action), never the token.

### 4.3 Student page

- One card per project: name, status, expiry, address, **Open**, token row (**Show**, **Copy**, **New token**), and one line: "On your computer: run `npm run login` in the project folder and paste it."
- **Open** shows the existing upload page with a **My projects** button to return.
- No project yet: "Nothing is shared with <address> yet. Ask your teacher to add it."
- **Request a new project** moves to the bottom, closed. Team file projects appear only if the teacher lists any, titled "Shared team files".
- Removed: **Pair a computer**, **Your computers**, **Link a token you already have**.

### 4.4 Teacher page

- **People:** if Google sign-in is off, say so with a button to the Google settings. Add **Copy invite message** (portal address and which e-mail to use); the platform sends no e-mail.
- **Token** section: call it the project token and say that people added below have their own. A project made from a request has no project token, so show that instead of `…pair`.

## 5. Phases

| Phase | Work | Done when |
|---|---|---|
| 1 | Backend: card token, new token, open; logs; tests (`lambda/access.py`, `lambda/portal.py`, `tests/test_people.py`) | Tests show: same token twice; login works; remove, new token, account off and sign-in off each stop it at once; a non-member gets 404; old `mds_` tokens unchanged |
| 2 | Web: student cards, open and return, teacher People changes (`web/google.js`, `web/student.js`, `web/student.html`, `web/people.js`, `web/teacher.js`) | Page tests pass; screenshots shown to the owner |
| 3 | Live test on `test_claude`, right after phase 2 because this is sign-in. Needs approval to update the platform. The owner does the Google sign-in | Add address, sign in, copy, `npm run login`, deploy, Open and upload, remove |
| 4 | Remove pairing: routes, page parts, `npm run login -- --google`, settings `identity.pairMinutes`, `devicesPerSite`, `personalTokenDays`; kit login texts say `mds_` or `mdp_` (new kit version); docs | Suite green; STUDENT_IDENTITY, PROJECT_HOME, API_REFERENCE, SETTINGS, ARCHITECTURE, DECISIONS, RUNBOOK, CHANGELOG updated |

Computers paired before phase 4 keep working until their 30 days end. Nothing is committed or released without an instruction.

## 6. Not included

The teacher revealing a member's token (was part of the 2026-11-18 decision; removing and adding the person covers it), revealing old `mds_` project tokens (only their hash exists, and the hash is the project's key in the table), sending invitation e-mails.

## 7. Decisions for the owner

| # | Question | Recommendation |
|---|---|---|
| D1 | How long does a card token live? | As long as the person is on the project |
| D2 | Derived token or KMS-encrypted storage? | Derived |
| D3 | Must the teacher see members' tokens? | Not now |
| D4 | Keep **Request a new project**? | Yes, closed at the bottom |
| D5 | Delete pairing, or only hide it? | Delete (phase 4) |
