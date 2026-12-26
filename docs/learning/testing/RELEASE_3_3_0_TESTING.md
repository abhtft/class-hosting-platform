# Testing 3.3.0: the eight night pull requests of 25 December

> **Zone: Learning.** Dev results are from 2026-12-26. The live part is for the owner, after 3.3.0 is applied to the live stack and before the account move.

`<root>` is your platform's domain. On live the portal is `deploy.<root>` and the client app is `clients.<root>`; on dev put `dev.` before `<root>`.

## What is in it, and what dev showed

All eight were merged together on one test branch, applied to the dev stack and tested there.

| Feature | PR | Dev result | Not tried on dev |
|---|---|---|---|
| `F-client-add-lead` | #208 | A policy simulation allows the new lead writes and still refuses other keys | Add lead in the client app by the tester (the owner tested it) |
| `F-save-lead-tool` | #209 | Automated tests only | A live bot with a Save lead tool and Traces on |
| `F-expiry-cleanup` | #210 | Pass: an expired `zz-` site was archived with all files, a second run changed nothing, Extend brought it back | |
| `F-lead-small-fixes` | #211 | Pass: `lead.js` has `max-age=300`; Coverage left out a number that is not the site's | |
| `F-rehearsal-critical` | #212 | Pass: one hot lead, a repeat updates it, "save mat karo" keeps nothing, "demo chahiye" asks for the number, also on a front desk before a department is chosen and at phone size | WhatsApp, Chatwoot's web widget, the lead card switched off |
| `F-backend-after-publish` | #213 | Pass: a backend whose record said `creating` answered | The wording of a chat publish or undo, a first Make live |
| `F-setup-safety` | #214 | `--help` only prints help; the stack is named first | A misspelt flag and a missing `--stack` (automated tests cover both) |
| `F-rehearsal-fixes` | #215 | Pass: P1, P4, P5, P8, and a site in the Sites table opens its Features tab | P2, P3, P6, P7, P9, P10, P12 to P17, P19 |

## Choices to know

- **A bot with a live tool** answers a plain greeting from its books too, so "Hi" can end in its fallback text (#215, P3). Accepted by the owner on 2026-12-26.
- **On a website** a bot that collects leads does not use its own hand-over sentence: it asks for a number and promises a call. The wording, with the one for a distress message, is in `lambda/website_lead.py` (#212).
- **The clean-up moves `index.html` first**, the opposite of its plan, so that a run that stops halfway cannot lose files (#210).

## Known gaps, not in this release

- In Chatwoot's own web widget, a number typed after a hand-over is in the conversation but not in the Leads tab. The bubble on client sites does not have this gap.
- The site chat stops waiting after 29 seconds, while a live answer with a tool may take up to 45. A very slow answer can show an error although the lead was saved.
- The daily clean-up cannot archive an expired project's Playground repository on GitHub. No files are lost.
- `plan --disable <feature>` stops with `Unknown feature "true"`. It changes nothing.
- #216 (moving a class together with its domain) is not in 3.3.0 and has not been tried on AWS. Decide on it before the account move.

## Live checks after the apply

Use `zz-` sites and made-up numbers. Write `OK` or `FAIL` in the last column.

| # | Do | You should see | Result |
|---|---|---|---|
| 1 | Open the portal and hard refresh (Ctrl+Shift+R) | Version 3.3.0, and your projects as before | |
| 2 | Open two or three client sites and one site's `/api/health` | They open and answer as before | |
| 3 | Client app: **Add lead** with a new number, then the same number again | One lead, no "Failed to fetch" | |
| 4 | Website chat of a site with a bot: a name and a number | The reply promises a call; one Hot lead in Leads | |
| 5 | The same chat in a new tab: another number with `save mat karo` | No new lead | |
| 6 | The same chat in a new tab: `demo chahiye` | It asks for name and number | |
| 7 | WhatsApp, a bot with a live Save lead tool and Traces on: agree to be contacted, give a name and an interest | The lead has the name and the interest, not only the number | |
| 8 | Publish a small backend change from a chat, then open the site's `/api` at once | The backend answers, never `no_backend` | |
| 9 | Studio: switch a test bot off, wait, open its site; switch it on again | No bubble while it is off; the project's Studio chat card says why | |
| 10 | Leads: **Export CSV** in the portal and in the client app, open both in Excel | The same columns, India time, readable Hindi | |
| 11 | Say "Hi" to a bot that has a live tool | An answer you accept (see "Choices to know") | |
| 12 | The next morning: projects that expired | Offline, and Extend brings each one back with its files | |

If something fails, write the row number and what you saw. To go back, apply `v3.2.1` with `plan` and `apply`; data is not rolled back.
