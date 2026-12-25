# F-rehearsal-fixes: the other platform faults from the rehearsal

**PRs:** #205 (plan), (build)

Planned on 2026-12-25 from the end-to-end rehearsal on the live platform (3.2.1). Checked against `develop` at `dd9ba76`. All decisions are taken; do not reopen them.

Size: one night, three checkpoints. **Build all three in the same run.** Merged after the account move, not before.

Tags: **Critical** loses a lead or a file, or breaks a site. **High** someone is told something wrong or cannot rely on the feature. **Medium** works with a workaround. **Low** wording or looks. The critical faults have their own plans (`F-rehearsal-critical`, and the four of platform #206); do not touch them here.

## CP1: what customers are told (High)

| ID | Tag | Fault | Done when |
|---|---|---|---|
| P1 | High | When the bot is switched off ("Agent is on" off), website chat answers "Sorry, something went wrong" | The bubble does not appear, or says the chat is not available (the existing `off` line) and offers the enquiry form. The portal's site page says the chat cannot answer and why |
| P2 | High | The internal sentence "The books do not say." reaches customers inside a longer reply | A reply that holds that sentence anywhere is treated as not sure: the customer gets the bot's own fallback text. Test with the sentence alone, at the start, at the end and in other letter case |
| P3 | High | With a live tool attached, the bot may answer without searching its books and invent courses or prices | A final answer given without a book search and without a tool result is not sent as is: search the books, give the model the passages for one more turn, and fall back if they do not answer. At most one extra model call |
| P4 | High | A repeat enquiry replaces the earlier message | Every message stays in the lead's history with date and source; the list shows the newest. The client app and portal show the history. Old leads stay readable |
| P5 | High | Coverage does not warn about a site whose call, WhatsApp or e-mail links were never counted and whose lead card is off | Such a site shows as "not counted yet" with the warning, not as covered |

## CP2: leads for the client and owner (Medium)

| ID | Tag | Fault | Done when |
|---|---|---|---|
| P6 | Medium | CSV lacks the customer's message, campaign and level; times are UTC; Hindi is garbled in Excel | Both exports (portal and client app) have the same columns including level, message and campaign; times in India time and labelled; UTF-8 with BOM |
| P7 | Medium | A lead from the form inside website chat shows `studio-chat` as campaign | The page's real campaign is kept; chat is shown as the channel |
| P8 | Medium | An open lead keeps the old status after saving (portal and client app) | The open panel shows the saved values at once |
| P9 | Medium | Coverage counts e-mail links on a site that has none (template text in the built files) | Only real links are counted. Test with a built kit page |
| P10 | Medium | Staff removed from a business keeps seeing old leads until a reload | At the first refused request the client app clears the screen and says access ended |

## CP3: small fixes (Low)

| ID | Tag | Fix |
|---|---|---|
| P11 | Low | Leads page: choosing one site must not show 0 for the others |
| P12 | Low | Leads page hint "Open a site to change its lead card": the click opens that project's Features, where the setting is |
| P13 | Low | Leads list refreshes by itself or has a Refresh button |
| P14 | Low | Project page says feedback is in "Inbox"; use the name of the place where it really is |
| P15 | Low | Card heading stays old for a moment after saving |
| P16 | Low | Unstyled form boxes in the dark theme |
| P17 | Low | Kit Contact page without a contact e-mail shows a developer note to visitors; show a plain visitor sentence. Kit source only: no kit release, no version bump |
| P18 | Low | Client app refusal names the Google account that was used |
| P19 | Low | Client app shows the number of visits on a lead, as the portal does |

## Rules for the night

- Build CP1, CP2, CP3 in order, tests with each. If the night ends early, the next run starts at the first unbuilt checkpoint.
- A gap in this plan: take the safest choice that can be undone and list it under "Choices made at night".
- The critical plans and `F-lead-small-fixes` may not be merged yet. They touch website chat, `chatwoot_api.py`, lead writing and `lead_taps.py`. Branch from `develop`, keep edits in shared files small, and name the overlapping files in the PR. `F-lead-small-fixes` owns counting by the site's own numbers; P5 and P9 here are other cases.
- No new package, no new AWS resource, permission or template parameter. If one seems needed, leave that item out and say so.
- The portal build needs `portal/node_modules`. If it is missing, write the portal sources and tests, leave `web/app/` alone and name the missing build in the questions.
- Never run AWS commands or deploy.
- Add the CHANGELOG entry and write "How to test" at the end of this file.

## Left for later (not this night)

Tell the client about a new lead; set up a client in one place; a place for a client's first request; one change needing four places; a second browser tab asking to sign in again (sign-in code, needs its own look).

## How to test

(the night writes this)
