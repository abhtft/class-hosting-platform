# F-portal-polish: portal clean-up before 3.1.0

> **Checked 25 Dec 2026 (weekly docs run):** built in #179, released in 3.1.0, applied on dev. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: built (24 Dec 2026), in one pull request. Nothing here is left for a night run.

## Request

Balance and finish what the portal already has instead of adding big new things: the screens, small security points and things that should be easier to see. Every project card should show whether it is a test, a template or a client, and projects without a token to show need a way to get one.

## What is in it

| # | Change | Where |
|---|---|---|
| 1 | User view opens the project that was clicked, not the one opened before | `lib/user-view.ts`, `StudentApp.tsx` |
| 2 | Typed notes and notices stay while the page reloads; closing with unsaved text asks | `LeadDrawer.tsx`, `leads/dialogs.tsx` |
| 3 | A business never gets the platform team's lead tags; the note label says both sides see notes | `lead_clients.py`, `strings.ts` |
| 4 | Switching a feature off asks first and says what stops | `details/parts.tsx` |
| 5 | The enquiry card never takes the keyboard from someone typing (from #178) | `lead_widget.js` |
| 6 to 11 | Clearer lists, order, units and empty states; the project's name beside its short name; Activity in words; project details in tabs | portal pages |
| 12 | Backend errors of the last day on a project's Overview (owner), and Home numbers that open their list | `details/errors.tsx`, `backend/logs` route |
| 13 | Opening a project's backend keys is in Activity | `staff.record_read` |
| 14 | "teacher" and "class" are gone from messages people see | Lambda messages |
| 15 | The leads export holds every lead, in pages | `leads.export_csv` |
| 17 | Alarms for the enquiry form, site chat, platform AI proxy and workflow engine | `template.yaml` |
| 19 | The platform's own logs are kept 90 days | `platform_logs.py` |
| 21 | A report-only content security policy for the portal | `template.yaml` |
| 22 | Portal test tools updated (Vite in Studio is a pull request in Studio's repo) | `portal/package.json` |
| Tag | Test, Template or Client on every card and in the table, with a filter (from #177, with Show on store) | `store_list.py`, projects pages |
| Token | New token | `master_token.py`, `details/sections.tsx` |

## Decisions

- Notes on a lead stay visible to the business; only the label was wrong.
- The Studio chat switch on a project stays: a client can use it.
- A new token ends every sign-in made with the old one at once. The project's id does not change.
- The security policy only reports. Switching it to blocking is a later step, after a quiet period.

## Not in it

Numbers 16, 18 and 20 of the plan, and the fix for how the nightly clean-up archives an expired site, which waits for the owner's answer.

## Check on dev

CP1: after `plan`, `apply` and `portal-publish`: open two user views one after the other; press New token on a test project and sign in with the old and the new one; switch a feature off and cancel; filter Projects by tag; export leads; open Settings, Activity; and run a drill of one new alarm if wanted.
