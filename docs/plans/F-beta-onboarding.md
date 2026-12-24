# Beta onboarding for colleagues: today's flow and the simplest path

> **Checked 25 Dec 2026 (weekly docs run):** built in #120 (Start-here panel) and #121 (phone door: connector read, save, publish to preview, undo), released in 3.0.0 and live on prod since 20 Dec. Later connector work: #127, #128 (3.1.0).

Exported from the plan doc on 17 Dec 2026 for night runs.

## Summary

You don't need to make a repo or a token for anyone. One **Accept** press in your Inbox already makes the colleague's site, applies their settings and gives them their own token on their project card.

What's missing for the beta is small:

- **A clear "you're approved, start here" message** on the colleague's project card. Today the steps sit one screen deeper, behind **Open**, and offer three paths plus the Playground.
- **The Playground switched off and hidden.** It's the one place that makes a GitHub repo, and it brings a GitHub App, an org and Actions minutes with it.
- **The preview side on the live platform** before day one, so a colleague's AI publishes to the preview address and only the colleague presses **Make live**.

Recommended path: colleague signs in with Google and asks, you press Accept, and their card asks **Phone or computer?** Phone users build by chatting in the Claude app through the class connector. Computer users use the starter kit in Claude Code or any AI editor. Neither needs GitHub. The phone door needs one more build, connector phase P2 (see the phone section).

You took all 13 picks on 16 Dec. The build starts only when you say go, in Claude Code, beginning at step 1 of the boundary document.

## At a glance

*Diagram: One Accept press is all you do (recommended beta path · 7 steps, 1 of them yours)*

Your only step is the highlighted one. The AI can publish to the preview, but only the colleague makes the site live.

## Today's flow, step by step

Read from `develop` (preview work merged) and the site template on 16 Dec. Each step says who does it and where the code is.

1. **Sign in.** Manual, colleague. They press Sign in with Google on the portal. Who gets in depends on your sign-in mode on the Google tab: token-only, invite, domain or request. Code: `lambda/identity.py`.
2. **Ask for a project.** Manual, colleague. On "Your projects" they open Request a new project: how long, a name, which features (backend, class AI, storage, knowledge, traces, own domain, Playground) and a note. Code: `web/google.js`, `lambda/access.py` (submit).
3. **Approve.** Manual, you, one press. Inbox or Google tab: Accept, Accept with changes, or Reject. Code: `web/inbox.js`, `web/google_admin.js`.
4. **Make the site.** Automatic, platform, inside that same press. It claims the name, creates the project, applies each feature, lets the account in, and switches the Playground on if `playground.autoOn` is true. If anything fails, the request goes back to waiting with the reason, and pressing again reuses the site already made. Code: `access.decide`, `create_site`, `_apply_features`.
5. **Token.** Automatic, platform, made the first time the colleague presses Show or Copy on their card. It is their own token, not yours. They can also skip copying: `npm run login -- --google` shows a code they type in the portal. Code: `access.card_credential`, kit `portal-deploy.mjs` (pairLogin).
6. **Tell the colleague.** Nothing automatic. There is no email. The project card simply appears next time they open "Your projects".
7. **Get started.** Manual, colleague. The card shows Open, Make live, the token and the Playground row. The "Start here" guide is only on the next screen, after Open: A) connect your AI editor with one command, B) download the starter kit, C) add the token to a GitHub repo, plus older downloads. Code: `web/github.js`.
8. **Code and repo.** Manual, colleague. The platform makes a repo only through the Playground. Otherwise they work in a folder on their computer, or make their own GitHub repo and add `PORTAL_TOKEN`. The template repo is private and the portal's template link is empty (`TEMPLATE_URL = ''`).
9. **First publish.** Manual, colleague or their AI: `npm run deploy`. With kit 2.23.0 it goes to `<name>.preview.<root>` and they press Make live in the portal. The live platform's kit (2.22.0) and the template (2.21.0) still publish straight to the live address.

**What still needs your hands today:** the Accept press, setting your sign-in mode once, and anything you want to change in Accept with changes. Making repos or tokens is not on your list. The Playground's repo button needs the GitHub App stored with `node admin.mjs github-setup` and the org settings in `docs/PLAYGROUND.md`. I couldn't see from here whether the App is stored on the live platform.

## Loose ends that touch onboarding

Five leftovers make the first screens look busier than the beta needs. None needs deleting.

- **Playground (repo in the class org).** Switch off and hide. Keep `playground.autoOn` false, don't store the GitHub App, and stop the request form offering the Playground box when no App is stored (today it always shows). The code stays for later.
- **Three equal paths on "Start here" (A, B, C).** Fold. Show one recommended path; put the others under "Other ways".
- **"Already have a project? Add auto-deploy"** with the older `deploy.yml` and `portal-deploy.mjs` downloads. Hide for the beta. It's for people bringing an existing app.
- **Template repo and its empty link.** Leave as is. The template is private, so colleagues outside the org can't press "Use this template". The starter kit download on the portal does the same job.
- **Token login page and token paste.** Leave. Colleagues use Google sign-in and the pairing code; the token stays as a fallback for GitHub auto-deploy.

Already tidy and not touched: a deploy no longer changes the kit (kit versions work, 13 Dec), and kit updates arrive as one pull request in a colleague's own repo, if they have one.

## Three ways to run the beta

All three start the same way: Google sign-in, a request, your Accept press. They differ in where the colleague's code lives.

1. **One press plus a start-here panel (recommended).** You press Accept. The colleague's card shows "You're approved" and three steps: download the starter kit, open it in Claude Code or any AI editor, pair with `npm run login -- --google`. They build on their own computer; `npm run deploy` goes to the preview; they press Make live. Your work: one press. Build needed: one small portal change. GitHub: optional, their own account.
2. **Playground (one press makes a repo).** Same, plus the colleague presses Make my playground and gets a private repo in your class org, opened in Claude Code on the web, Codespaces or github.dev. Your work: one press after a one-time GitHub App and org setup. Costs: Actions minutes from your org. Claude Code on the web needs a paid Claude plan. This is the extra layer you felt made things complex.
3. **Manual checklist, no code change.** You press Accept, then send each colleague a fixed message (WhatsApp or email) with the same three steps. Your work: one press plus one message. Build needed: none. Risk: the portal still shows the busier screens, so some will ask which path to take.

Option 1 gives what you described: they ask, you approve, and the portal itself tells them how to start. Option 3 is the fallback if the small change isn't merged in time, and it can run alongside option 1.

## Phone-only colleagues and no GitHub

Short answer: no path I recommend needs GitHub. Only the starter-kit path needs a computer. For phone users you already chose the answer on 8 Dec: the Claude connector, where a student needs only Claude and their portal token. Only its first step is built.

### What each path needs

- **Starter kit (option 1):** a computer with Node 22. GitHub optional.
- **Playground (option 2):** a GitHub account (free to make) and a paid Claude plan for Claude Code on the web. Coding on a phone screen there is hard.
- **Portal upload:** takes a .zip picked from the phone's files. Making a working .zip on a phone is the hard part, and I haven't tested it.
- **Claude connector:** the Claude app and their token. Nothing else.

### Where the connector stands

- **Built (phase P1, proven 9 Dec):** add it in Claude, sign in with the token, ask for the site's status. Off by default on the platform.
- **Not built (phase P2):** read, save, publish and undo the site's files from a chat. This is what lets a phone user build.
- **First-version limits from its plan:** plain HTML, CSS and JavaScript (no React, no build step), 50 files of 200 KB each, photos through the portal upload or a link.
- **Claude plans:** Free allows one custom connector; on a Team plan only an owner adds it. Claude's help pages say connectors run from Anthropic's cloud for every Claude app, mobile included. Not checked: whether the phone app itself has the Add button, or only claude.ai in the phone's browser.

### Recommended: two doors on one panel

The approved card asks one thing: **Phone or computer?**

- **Phone (Claude app):** add the connector address in Claude once, press Connect and paste the token copied from this card, then say in a chat what to build. Claude publishes to the preview; they press Make live on the card.
- **Computer:** the three starter-kit steps above.

Build needed: connector phase P2 with Publish going to the preview, so your rule that only a person makes a site live still holds. P2 is the bigger piece; the panel is small. If P2 isn't merged by day one, start with computer users and add phone users once P2 passes its phone test (D10 B).

### Playground as an extra (decided 17 Dec)

The connector is the phone door for everyone. The Playground is an extra for colleagues who already pay for Claude and want the full kit (React, backend) and GitHub history.

- **Why it needs a paid plan:** its Claude button opens Claude Code on the web (the Code tab in the Claude app), which Claude’s docs list for Pro, Max, Ultra and Team plans, not Free.
- **Their steps on a phone:** make a free GitHub account if needed, Connect GitHub on the card, press Make my playground, accept the org invite, connect GitHub in Claude, pick the repo in the Code tab, ask Claude to build, then merge Claude’s branch into main in GitHub to publish.
- **Your one-time setup:** store the GitHub App (`node admin.mjs github-setup`), install the Claude GitHub App on the class org for all repositories, keep `playground.autoOn` false so it’s only on when you switch it on per project.
- **Not tested yet:** it gets its own dev run before any colleague uses it (boundary step below).

## The recommended path in detail

### What the colleague sees

1. Your portal link, then Sign in with Google.
2. "Your projects" > Request a new project. They fill in the name, how long and the features, and add a note. The card says "waiting for your teacher".
3. After your Accept, the card shows their address and a new panel: **You're approved. Start building.**
   - Step 1: Download the starter kit (one button).
   - Step 2: Open the folder in Claude Code, Antigravity, Cursor or VS Code and tell the AI what to build. The kit's `AGENTS.md` and `PROMPTS.md` guide it.
   - Step 3: Run `npm run login -- --google`, type the code shown into the portal, then `npm run deploy` (or say "publish my site").
   - Then: open the preview address, check it, press **Make live** on this card.
4. The panel shows until their first publish, then folds to one line. "Other ways" holds the editor command and GitHub auto-deploy.

### What you do

- Once: set Google sign-in to the mode you pick in D1, and keep the Playground off.
- Per colleague: open the Inbox, check the request, press Accept (or Accept with changes for your beta settings, D6).
- Nothing else: no repo, no token, no confirmation message. You can still send a personal note.

### How errors show

- **Approval fails** (a feature setting refused, a name clash): the request goes back to waiting in your Inbox with the reason. Press again; the site already made is reused, never doubled. The colleague sees "Your teacher is still setting this up".
- **Publish fails:** the terminal or their AI shows the reason; `npm run check` says what to fix. The portal's Backend card has the logs.
- **Project expires:** publishes stop. You extend it in the project's drawer.
- **Token lost or leaked:** the colleague presses New token on their card; the old one stops at once.

### How to pause or remove someone

- **Pause:** project drawer > take the site offline. The site goes down and publishes stop. Bring online restores it.
- **Remove one person from a project:** drawer > People > Remove. Their tokens and paired computers stop working; others on the project keep theirs.
- **End a project:** drawer > Revoke.
- **Block an account:** Google tab > the person's row > Turn off. They can't sign in or ask again.

## Questions and decisions

### Intent questions (only what the code can't answer)

1. **Scope:** how many colleagues in the first week? My guess: under 10, so a press per person is fine and no bulk tools are needed.
2. **Depth:** do they need a backend and class AI from day one, or a website first? This sets your Accept settings (D6).
3. **Constraints:** how many colleagues are phone-only? If most are, the phone door is the main one and P2 has to be ready before day one.
4. **Edge cases:** will anyone share one project with another colleague? The People section already handles it; just say if you expect it.
5. **Intent:** is a plain HTML site (no React, no backend at first) fine for phone users in the beta? That is the connector's first-version limit.
6. **Non-goals (proposed):** no email on approval, no class-wide default settings, no public template, no Playground for the beta.

### Decisions with options

- **D1 Who can sign in.** A) Request mode: any Google account may ask, you approve or reject. B) Invite mode: you list each email first. C) Tokens only, no Google.
- **D2 Where the code lives.** A) Their own computer, GitHub optional in their own account. B) Playground repo in your class org. C) You make a repo from the template for each person.
- **D3 Start guide.** A) One recommended path, others under "Other ways". B) Keep today's three equal paths. C) Editor command first.
- **D4 The approved message.** A) A start-here panel on the approved card, in the portal. B) No code: you send a fixed message. C) Both.
- **D5 Preview on the live platform.** A) Switch it on and release kit 2.23.0 before day one. B) Start without it; their AI publishes live. C) Run the whole beta on the dev stack.
- **D6 Settings at approval.** A) Accept as asked. B) A beta preset you apply with Accept with changes (you pick the days and the AI cap). C) Build class-wide defaults first.
- **D7 Playground.** A) Off and hidden; code stays. B) Leave as is. C) Remove the code.
- **D8 Older GitHub downloads on Start here.** A) Fold under "Other ways". B) Remove. C) Leave.
- **D9 Rollout.** A) Dev test with a zz- project, then you on the live platform, then 1 to 2 colleagues, then the rest. B) Everyone on day one. C) Dev stack only for the first week.

* **D10 Phone-only colleagues.** A) Build connector phase P2 before day one, publishing to the preview. B) Day one for computer users; phone users join when P2 passes its phone test. C) Playground with a free GitHub account and a paid Claude plan.
* **D11 GitHub.** A) Not needed in any path; optional for anyone who wants history. B) Ask everyone to make a free account. C) Playground repos for everyone.
* **D12 The approved panel.** A) Ask "Phone or computer?" and show two doors. B) Phone door only, Claude app for everyone. C) Computer only.
* **D13 Connector sign-in.** A) Paste the token copied from the card (works today). B) Google sign-in on the connector page (new build). C) Both.

### Spec table

| Decision | Proposed | Your answer | Status |
| --- | --- | --- | --- |
| D1 Sign-in | A Request mode | A | Decided |
| D2 Code lives | A Own computer | A | Decided |
| D3 Start guide | A One path | A | Decided |
| D4 Approved message | A Portal panel | A | Decided |
| D5 Preview live | A On before day one | A | Decided |
| D6 Settings | B Beta preset | B | Decided |
| D7 Playground | A Off and hidden | Changed 17 Dec: optional extra (D14) | Decided |
| D8 Old downloads | A Fold | A | Decided |
| D9 Rollout | A Staged | A | Decided |
| D10 Phone users | A Connector P2, else B | A, else B | Decided |
| D11 GitHub | A Not needed | A | Decided |
| D12 Panel | A Two doors | A | Decided |
| D13 Connector sign-in | A Token from card | A | Decided |
| D14 Phone: connector or Playground | Connector for all, Playground extra | Connector, Playground extra | Decided |

Why these picks: D1 A matches "they request, I approve", and strangers who ask just get Reject. D2 A needs no GitHub App, no org seats and no Actions minutes. D5 A keeps your rule that only a person makes a site live, never the AI. D6 B because class-wide defaults aren't built, and a fixed preset keeps every colleague the same.

D10 A because you already chose "Claude and a token, no GitHub, no laptop" on 8 Dec; B keeps day one safe if P2 isn't ready. D13 A because the sign-in page already works and Google sign-in there would be a second build.

## Boundary document

Written for the proposed picks. If you change a row, the steps change with it.

### Hard constraints

- Only a person presses Make live. Tokens and AI tools publish to the preview only, once preview first is on.
- No repos made for anyone, except a Playground you switch on for a colleague who asks, after the Playground dev test passes.
- First PR: portal pages only (`web/`), tests and the `FEATURES.md` row. Second PR: connector phase P2, reusing the existing project storage and publish code, with Publish going to the preview only. No new tables.
- The kit and the template repo don't change in this work.
- No email sending.
- Dev test projects use `zz-` names only. The platform doesn't enforce this, so you set the name in Accept with changes.
- The dev test uses the starter kit downloaded from the dev portal. The template's `platform.json` points at the live portal.
- No real colleague data on the dev stack.
- One pull request to `develop`, label `F-beta-onboarding`. You merge.

### Steps

0. You answer the spec table. **CP0.**
1. Build (Claude Code, one PR): the start-here panel on the approved card in `web/google.js`, shown until the first publish; the Playground box hidden from the request form when no GitHub App is stored; "Start here" in `web/github.js` showing one path with the rest under "Other ways"; tests in `tests/test_google_pages.mjs`. To check while building: that the card data already carries the first-publish time and whether the App is stored. **CP1:** you review and merge.
2. Build (Claude Code, second PR): connector phase P2 from `docs/notes/CLAUDE-CONNECTOR-PLAN.md`: read, save, publish to the preview, undo. **CP1b:** you review and merge.
3. You apply dev with `PreviewEnabled=true` (already waiting from the preview work).
4. Switch the connector on for dev: `node setup.mjs plan --stack student-hosting-dev --enable connector`, then apply.
5. Dev test run, below. **CP2:** every line passes.
6. Playground dev test with a zz-pg1 project: store the GitHub App on dev, switch the Playground on for zz-pg1, Make my playground from a phone, build in the Claude app’s Code tab, merge to main, check it reaches the preview, press Make live. **CP2b:** it works end to end, or we note what broke.
7. You release 2.23.0 with `tools/promote.mjs`. On the live platform: reissue the certificate to cover `*.preview.<root>`, add the DNS record, set `PreviewEnabled=true`, plan and apply. Steps are in `docs/PREVIEW.md`.
8. On the live platform, switch the connector on: `node setup.mjs plan --enable connector`, then apply.
9. On the live platform, set Google sign-in to request mode. With a second Google account of yours, ask for a project, accept it, follow the panel to a preview, press Make live, then revoke it. **CP3.**
10. Send the portal link to one or two colleagues. After their first Make live, send it to the rest. **CP4.**

### Dev test run with a zz- project

1. Dev portal, Google tab: request mode on.
2. Sign in with a second Google account; request a project named `zz-beta1` with backend and class AI.
3. Teacher Inbox: Accept with changes; confirm the name `zz-beta1` and 7 days.
4. As the colleague: the card shows "You're approved" with three steps.
5. Download the starter kit from the dev portal, open it in Claude Code, run `npm run login -- --google` and type the code in the portal.
6. Ask the AI for a one-page site, then `npm run deploy`. Expect the preview address under `.preview.dev.` and "The live site has NOT changed".
7. Press Make live; the live address updates. Press Undo; it goes back.
8. Take the site offline: a publish is refused. Bring it online.
9. On a phone: add the dev connector address in Claude, press Connect, paste the zz-beta1 token, and ask for a one-page site. Expect it in the preview, not live.
10. In a second chat, ask for a change; Claude reads the saved files first. Press Make live on the card, then Undo.
11. Turn off the test account on the Google tab: sign-in is refused. Turn it on again.
12. Revoke `zz-beta1`.

Not checked from here: whether Google sign-in is already configured on the dev and live stacks, and whether the GitHub App is stored on either.
