# Plan: one student page for both sign-ins

Written 2026-12-04 on branch `feat/card-token`. **Status: proposed, waiting for the owner's approval. No code changed.**

This widens phase 2 of [SIMPLE-PEOPLE-TOKEN-PLAN.md](../archive/notes/SIMPLE-PEOPLE-TOKEN-PLAN.md) (web). That plan said **Open** shows the upload page with a **My projects** button. The owner now wants the project cards on top and the full token-style page under them. Where the two differ, this note wins once approved.

## 1. Goal

A student sees the same project page after either sign-in. Google sign-in adds only what a person with an account needs: a row of project cards, their own token, and requests.

## 2. What each sign-in shows today (read from the code)

| Item | Token sign-in (`web/student.js`) | Google sign-in (`web/google.js`) |
|---|---|---|
| Site address with **Copy link** | Yes | Only an "open the project" link |
| Status, expiry bar, last upload, notices | Yes | Status pill only |
| Request regeneration | Yes | No |
| Upload and publish | Yes | No |
| How to prepare your upload | Yes | No |
| Custom domain | Yes | No |
| Backend, variables, class AI, storage, logs | Yes | No |
| Start here (AI editor, starter kit, GitHub) | Yes | No |
| The student's own token | The one they pasted | No |
| Project cards, request a new project | No | Yes |
| Request history, class projects | No | Yes |
| Pair a computer, Your computers, Link a token | No | Yes |

Cause: `google.js` draws its own page and never uses the token page's rendering.

## 3. No new backend work for parity

`POST /api/student/google/sites/{id}/open` (phase 1, commit `4870d09`) returns a normal student session and the same token view as a token login. Every card on the token page works with that session. The phase 1 note says it has not been deployed, so the live platform needs an update (with approval) before this page can work there.

## 4. Proposed layout

```
Header:   brand | account name and e-mail                        Sign out
Cards:    [project A, selected] [project B] [waiting request] [+ Request a new project]
          ---------------- the selected project ----------------
Summary:  address, Copy link | status, expiry bar, last upload | notices, Request regeneration
          Your token: ••••••••  Show  Copy  New token          (Google sign-in only)
Tabs:     [Publish] [Connect] [Backend] [Domain]
Bottom:   Earlier requests (closed) | Shared team files (only if the teacher lists any)
```

| Tab | Holds (existing cards, same behaviour) |
|---|---|
| Publish | Upload, How to prepare your upload |
| Connect | Start here: progress list, paths A, B, C |
| Backend | Backend upload and state, variables, class AI, storage, logs |
| Domain | Custom domain |

- Token sign-in: the same summary and tabs, without the card row, the token row and the bottom sections.
- A feature the teacher has not switched on stays in its tab as one short line, not a large card with a dead input.
- A tab shows a dot when something there needs attention (backend failed, allowance used up, DNS record waiting).

### 4.1 Card contents

Name, status pill, "expires in N days", "last upload" or "nothing yet", and "N people" when shared. The selected card has an accent border. A card is a button (keyboard reachable, `aria-pressed`).

### 4.2 States

| Case | What the student sees |
|---|---|
| Not admitted yet | Waiting cards and the request form; no project page |
| Member, no project | "Nothing is shared with <address> yet. Ask your teacher to add it." and the request card |
| One or more projects | The last opened one (else the most recently worked on) is selected |
| Expired or offline project | Page opens; upload disabled; Request regeneration offered |
| Revoked project | Card says Revoked; only the summary; `open` is not called (the platform refuses it) |
| Removed from the open project | Page closes, cards reload, one message |
| Google session ended | Back to the sign-in screen with the reason |

### 4.3 Removed from the page

**Pair a computer**, **Your computers**, **Link a token you already have** (already decided, D5 of the earlier plan). The routes stay until the earlier plan's phase 4, so paired computers keep working until their 30 days end.

### 4.4 Words that depend on the sign-in

| Place | Token sign-in | Google sign-in |
|---|---|---|
| Start here, GitHub secret | paste the token you signed in with | copy your token from above |
| Start here, setup command | asks for your token | the same, with a **Copy** button for the token beside it |
| Sign-in box | accepts `mds_` or `mdp_` | not applicable |

## 5. Technical points that must be handled

| Risk | Handling |
|---|---|
| `student.js`, `backend.js` and `github.js` keep module state for one project | Mount and unmount one project page; reset all state and timers on a switch |
| A slow reply for project A arrives after switching to B | Each mount has a number; a reply for an older mount is dropped |
| Switching during an upload | Ask first; the upload is not cut silently |
| **New token** ends the open session (it names the old token) | Call `open` again right after `token/new` |
| A 401 on a project call currently shows the token sign-in | In Google mode: try `open` once; if refused, reload the cards; if the Google session is gone, sign in again |
| The saved GitHub repository address is one value for the whole browser | Save it per project |
| A shown token stays on screen | Hidden by default; hidden again on a switch or tab change; never stored by the page |
| Kit secret checks and MCP output masking know only `mds_` (`starter/template/tools/check.mjs`, `addons.mjs`, `starter/mcp/server.mjs`) | Cover `mdp_` too (phase D). This matters once people copy card tokens |

## 6. Phases

| Phase | Work | Done when |
|---|---|---|
| A | Move the project page into `web/workspace.js`, used by the token sign-in. No visible change | Existing page tests pass; token page behaves as before on `tests/dev_server.py` |
| B | Google home: cards on top, the shared page below, token row, request form in a dialog, history at the bottom, pairing parts removed | Tests cover card selection, the states of 4.2, stale replies and new token; screenshots shown to the owner |
| C | Summary plus tabs, short lines for features that are off, both sign-ins; phone width | Screenshots at desktop and phone width approved |
| D | Kit: `mdp_` in secret checks, masking and login texts (new kit version). Teacher **People**: warning when Google sign-in is off, **Copy invite message** | Kit and teacher page tests pass |
| E | Update the platform (needs the owner's yes; Checkov first) and test live on `test_claude`. This is sign-in, so it runs right after C | Add by e-mail, sign in, open, upload, switch projects, copy token and `npm run login`, new token, remove the person |

`docs/ARCHITECTURE.md`, `DECISIONS.md`, `RUNBOOK.md` and `PROJECT_HOME.md` are updated after each phase. Nothing is committed, released or deployed without an instruction.

## 7. Not included

New student screens for knowledge or traces (the platform has the routes, the page has no card for them today), teacher revealing a member's token, invitation e-mails, removal of the pairing routes (earlier plan, phase 4).

## 8. Open decisions

| # | Question | Recommendation |
|---|---|---|
| U1 | Tabs under the summary, or one long page like today's token page? | Tabs |
| U2 | Show a single card row for token sign-in too? | No: a token is one project, the summary already says it |
| U3 | Open a project automatically, or only after a click? | Automatically (last opened) |
| U4 | Remove the pairing parts from the page now? | Yes |
