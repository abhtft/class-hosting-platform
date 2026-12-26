# F-help-button: one help button for chat, enquiry, WhatsApp, call and feedback

Status: **planned on 2026-12-25 for the night of 29 December 2026, not built.** Checked again on 26 December against `develop` at `e0732a7` (3.4.0-dev). All decisions are taken (Ani, 25 Dec); do not reopen them.
Size: one night, three checkpoints. No kit change, no new AWS resource, permission or template parameter.

## Goal

A client's site shows one floating button instead of several. It opens a small card with only what is switched on for that site, and the site gets no fewer enquiries than before.

```
 today, on a phone                 with the help button on

                                   +------------------------+
                                   | How can we help?     x |
                                   | Chat with us           |
                                   | Send an enquiry        |
                                   | WhatsApp               |
                                   | Call                   |
                                   | Give feedback          |
                                   +------------------------+
 (Chat with us)      (Enquire)                      ( Help )
```

## What floats today

| Thing | Where | Drawn by | Reaches a site |
|---|---|---|---|
| Enquire button and card | bottom right (setting `button`: right, left, off; `lift`) | `lambda/lead_widget.js` | script line added by the platform |
| Chat bubble and panel | bottom left, fixed | `sitechat/chat_widget.js` | script line added by the platform |
| Install app bar | bottom right | the kit's `install.js` | the site's own build |
| New version bar | bottom left | the kit's `app-update.js` | the site's own build |
| Feedback | in the header, not floating (kit 2.21 and later) | the kit's `SiteFeedback.tsx` | the site's own build |

Both scripts read their settings when a page opens, so **a site with the lead card or Studio chat on needs no publish or rebuild**: browsers keep the scripts and the settings for 5 minutes.

## Decisions

| # | Question | Taken | By |
|---|---|---|---|
| H1 | Which sites get it? | **Every project tagged Internal, by itself.** Client, Template and Test projects keep today's buttons until Ani has checked the first round | Ani |
| H2 | WhatsApp and Call in the card? | **Yes**, each only when a number is given for the project | Ani |
| H3 | One project different from its tag? | Each project has a choice: **By tag** (the start), **On** or **Off**. On puts it on a Client or Test project; Off takes it off an Internal one | Pick |
| H4 | Where and what word? | Bottom right, or the project's `button` side. "Help" shows for 6 seconds on each visit, then a symbol | Pick |
| H5 | Order in the card | Chat, enquiry, WhatsApp, call, feedback last | Pick |
| H6 | Only one option on | The button carries that option's name and opens it directly. Feedback does not count, so enquiry plus feedback opens the enquiry in one tap, as today | Pick |
| H7 | What may open by itself? | Only the enquiry card, with today's timing and the ask after a call | Pick |
| H8 | Install and update bars | Not in the card. They keep their own bar and rules | Pick |
| H9 | Feedback on older sites | The row shows only where the kit's Feedback button is on the page. An older site keeps its own feedback and gets the row after its kit update | Pick |

Ani left the picks to Claude's suggestion (25 Dec).

**What this means on the day:** the build only makes a pull request. Internal sites change when Ani applies it to that stack, all of them at once, within about 10 minutes and without a publish.

## Rules for the night

- **Only Internal projects change by themselves** (H1). For every other project, unless it is set to On, both settings answers and both widgets behave exactly as today.
- Build CP1, CP2, CP3 in order, one commit or more each, tests with each. If the night ends early, the next run starts at the first unbuilt checkpoint.
- A gap in this plan: take the safest choice that can be undone and list it under "Choices made at night".
- No new package. The portal build needs `portal/node_modules`. If it is missing, write the portal sources and tests, leave `web/app/` alone and name the missing build in the questions.
- Never run AWS commands, deploy, tag a project or change a real project's setting. Those steps are Ani's.

## CP1: who gets it, and the settings

**Files:** new `lambda/help_button.py`; `lambda/portal.py`, `lambda/leads.py`, `sitechat/site_chat.py`.

1. **The rule**, in one function: `on(item)` is the project's own choice when it is On or Off, else true when `store_list.settings(item)["tag"]` is in `AUTO_TAGS = ("internal",)`. A project with no tag counts as Test. Retagging changes it within 5 minutes. **The next round is one word:** add `"client"` to `AUTO_TAGS`.
2. **Record** on the project: `help_button: {mode, whatsapp, call, on_at}`, `mode` being `auto` (also when missing), `on` or `off`. The two numbers are checked like the lead card's `numbers`; empty means no row.
3. **Routes** for the owner and admins, like the Feedback switch: `POST /api/admin/tokens/{id}/help-button` with `{mode, whatsapp, call}`, and `GET` for the settings and the count in step 6. `portal.view()` gains `help_button` with `mode`, `on` and why (`tag` or `project`). The tag stays the owner's to change. The "All features" switch leaves this alone.
4. **Both settings answers** (`leads.public_config` and `site_chat.public_config`) gain `help: {side, lift, whatsapp, call}`, only while `on(item)`. `side` is left when the lead card's `button` is left, else right; `lift` is the lead card's. `sitechat/` imports nothing from `lambda/`, so the rule and these few lines are written twice, and a test runs both over the same projects.
5. **How a form was opened:** a lead from the card may carry a new field, `opened`: `auto`, `return`, `page`, `button` or `help`. Any other value is dropped. Do not use `via` for this: the chat's own form already sends `via: "chat"`, which files the lead under website chat, and that stays as it is.
6. **The count:** `on_at` is the day it came on. A change of mode or tag sets or clears it; for projects that were Internal already, the daily `portal.sweep` sets it on its first run after the apply. `GET` answers how many form leads (channel `form`, spam left out) the site got in the 14 days before `on_at` and in the up to 14 days since, with `opened` for the second. Website chat leads (`web_chat`) are answered as a separate number, because the card may move people from the form to the chat. Read only when asked.

**Tests:** new `tests/test_help_button.py`, `test_leads.py`, `test_site_chat.py`, `test_staff.py`.

## CP2: the button

**Files:** `lambda/lead_widget.js`, `sitechat/chat_widget.js`.

1. **One block of code, in both scripts, word for word** (a test compares them). Whichever script runs first makes `window.classHelp`; the other finds it and adds its option. So either script works alone, and neither needs the other.
2. **When it draws:** once every lead and chat script on the page has reported "here" or "not here", or after 2.5 seconds. A late one joins the card. So a tap never opens the wrong thing because one script was slow.
3. **With `help` in its settings,** the lead script does not draw its Enquire button and the chat script does not draw its bubble. Each hands over a function that opens its card or panel, on the help button's side. The enquiry form, its notice, its checks and the chat are unchanged, and both forms keep sending the page and campaign they send today.
4. **An old copy in a visitor's browser** draws its own button as today. For a few minutes a visitor may see two buttons; nothing breaks.
5. **Existing switches and tags:**

   | Today | With the help button on |
   |---|---|
   | `button` right or left, `lift` | side and height of the help button |
   | `button: off`, or `lead-widget` = `button-off` on a page | no enquiry row; the other rows stay |
   | The page has its own Enquire button (`data-class-enquire`, `<InquiryCta>`) | it opens the card as today. The help button stays if it has another option besides enquiry and feedback, and then lists enquiry too; else it steps aside, as Enquire does |
   | `lead-widget` = `off`, `studio-chat` = `off` | that script is not on the page, so its row is missing |
   | The agent is switched off in Studio (`bot_off`), or chat is not enabled for the site | no chat row; the other rows stay |
   | Feedback switched off, or no Feedback button on the page | no feedback row |

6. **WhatsApp and Call are real links** (`https://wa.me/...`, `tel:...`). The card sits in a shadow root, where the page's click listener sees only the host, so the tap counter must use `event.composedPath()`. Both numbers always count as the site's own. The Ref code and the ask on return then work from the card too. On a site with chat only, the links work and nothing is counted.
7. **Feedback** presses the site's own header button (`button.shell-fb-trigger`), so there is one form.
8. **One floating thing at a time:**
   - Kit sites with `window.classAttention`: the button asks as `lead`, priority 20, and 50 while the visitor has the card, the form or the chat open. So the update bar goes first, and the floating install bar waits as long as the button is there, as it does behind Enquire today. A site that wants to offer the install puts `<InstallOffer>` in a page.
   - Older sites: the button sits above both bars and above the site's own bottom menu (`bottomBar`), measured at both edges of the button, because the word makes it wide.
   - The enquiry card waits while the help card or the chat is open. Today it can open over someone typing in the chat, because `document.activeElement` is then the chat's host and not its text box.
   - Opening and closing the help card is not "seen": the enquiry card may still open by itself.
9. **Keyboard and screen reader:** a real button named "Help" with `aria-haspopup="dialog"` and `aria-expanded`. Focus goes to the first row; rows are buttons and links in reading order; Escape, the close button or a tap outside closes the card and gives focus back to the button, also after the form or chat it opened. No focus trap, because the page behind stays usable.
10. **Phone:** rows at least 48 px high, card at most 320 px wide and never wider than the screen less 32 px, clear of the phone's bottom edge (`env(safe-area-inset-bottom)`). No motion for people who asked for less. Colours from the site's theme, else grey, never blue.
11. **Hindi** when `<html lang>` starts with `hi`: मदद, हम कैसे मदद करें?, चैट करें, पूछताछ भेजें, WhatsApp, कॉल करें, सुझाव दें, बंद करें. The enquiry form and the chat panel keep today's words.

**Tests:** `test_lead_widget.mjs` and `test_chat_widget.mjs` with it off (all of today's checks pass unchanged) and on; new `tests/test_help_button.mjs` with both scripts in one page, in both load orders: each alone, one switched off, one blocked, one old copy, one option only, own button in the page, a counted tap, focus and Escape, Hindi, with and without the attention manager.

## CP3: the portal and the docs

**Files:** `portal/src/pages/teacher/projects/details/features.tsx`, `portal/src/lib/strings.ts`, `portal/whats-new.md`, then the build in `web/app/`.

1. A **Help button** feature under Studio chat: **By tag / On / Off** with what By tag means now ("On, because this project is Internal"), the WhatsApp and call numbers, and the count: "Form enquiries: 12 in the 14 days before, 11 in the 14 days since", and the website chat leads beside it.
2. While neither the lead card nor Studio chat is on, it says that the button needs one of them, because their script draws it.
3. While it is on: "Keep an Enquire button in the page itself", with the `data-class-enquire` example to copy.
4. Docs: `docs/LEADS.md`, `docs/SITE_CHAT.md`, `docs/SITE_FEEDBACK.md`, `docs/API_REFERENCE.md`, `docs/DECISIONS.md`, `CHANGELOG.md`, the `FEATURES.md` row, and "How to test" below completed.

**Tests:** `App.test.tsx`, `npm test --prefix portal`, `node tests/run.mjs`.

## Keeping enquiries from falling

Enquire moves one tap further away, so a fall is the main risk.

- **Before the apply on live:** each Internal site that depends on enquiries has a clear Enquire button in its page. One without it can be set to Off right after the apply.
- **Unchanged:** the card that opens by itself, the ask after a call, and one tap when enquiry is the only option.
- **Measure:** 14 days before against 14 days after, for each Internal site. If there were at least 10 form enquiries before and they fall by more than a fifth, look at the website chat leads and at `opened`: if chat did not make up for the fall, set that site to Off. With fewer than 10, wait a month before judging.

## Going back

- **One site:** set it to Off. Today's buttons return within 5 minutes, with no publish.
- **Everywhere:** revert the pull request, `plan`, `apply`. The saved settings are then ignored.

## Depends on

- **`F-lead-capture` (#194) and `F-floating-buttons` (#199)** changed the same two scripts. Both are merged and live, so nothing has to wait for them.
- **The night rules (#222)** are merged: a night builds the whole plan, on top of the features built before it that night. If one of those changed the same files, build on its version and keep what it added.
- **`F-design-previews` (#193)** will change the same portal files and `web/app/` when it is built. Whichever merges second rebuilds the portal.
- No other open pull request touches the files above, apart from `FEATURES.md` and `CHANGELOG.md`.

## Hard limits

- Nothing changes on a site that is neither Internal nor set to On.
- The enquiry form's notice, age tick, limits and address stay as they are. No new data about a visitor is kept, apart from `opened` on a lead.
- No change to the kit, `template.yaml`, IAM or `VERSION`. No client name, number or domain in the repo.

## How to test

Outline; the night run completes it. Closing the pull request drops the whole feature.

**First, on dev:** `plan`, `apply`, `portal-publish`. Use a `zz-` project with the lead card on, and Studio chat too if a dev bot lists the site. Open its **live** address in a new private window: the lead card and chat do not run on a preview.

1. **Tagged Test:** Enquire and the chat bubble look and work as before.
2. **Tag it Internal**, wait 5 minutes: one Help button. The card lists only what is on. Client and Template keep today's buttons.
3. **Each row:** chat answers; an enquiry reaches the Leads tab; WhatsApp and Call open the right number and count as taps; feedback opens the site's own form.
4. **One option:** switch chat off and clear both numbers. The button says Enquire and opens the form directly.
5. **Phone:** nothing covers the site's bottom menu, the install bar or the new version bar.
6. **Keyboard:** Tab to Help, Enter, Escape. Focus comes back to the button.
7. **Hindi:** the same on a page with `lang="hi"`.
8. **Older site:** the same on a `zz-` site made with an older kit, without publishing it again.
9. **One project apart:** Off on the Internal project brings the two buttons back within 5 minutes; On gives a Test project the one button.

**Then on live**, after a release: open each Internal site on a phone, check the rows and send one enquiry.

## Left out

A feedback form of its own for older sites, install inside the card, opening hours, a different word per site, counting how often the card is opened, Hindi for the enquiry form and chat, and carrying the switch in Copy to dev.
