# F-rehearsal-critical: a number typed into website chat must not be lost

**PRs:** #205 (plan), this PR (build)

Planned on 2026-12-25 from the end-to-end rehearsal on the live platform (3.2.1). Checked against `develop` at `dd9ba76`. All decisions are taken; do not reopen them.

Criticality: **critical** (a lead is lost). Size: small, one checkpoint. No template, permission or kit change. This fix belongs in the release before the account move.

## Problem

A visitor types a name and mobile number into a site's chat. The `warm_lead` hand-over fires on the number before the model can call the save-lead tool, and the bot says a counsellor will message. Nobody watches a website chat, so the lead is lost. Studio's builder turns on both the hand-over and the tool.

## Not this plan

Four other critical faults have their own plans (platform #206): `F-save-lead-tool` (practice mode on live), `F-expiry-cleanup`, `F-client-add-lead` and `F-backend-after-publish`. Do not build them here. `F-save-lead-tool` edits `chatwoot_api.py` too: keep this change to the hand-over path and name the overlap in the PR.

## CP1: build (owner's decision, 25 Dec: "take the number, promise a call")

Applies to the **website channel only**. WhatsApp behaves as today.

- When a visitor's message holds a mobile number and the bot collects leads (it has a save-lead tool, or `warm_lead` is in `handover_on`), **the platform saves the lead itself**, before any hand-over and without waiting for the model to call a tool: site of this chat, level Hot, the message, source website chat, the chat's campaign.
- Skip the save when the same message refuses it ("number save mat karo", "don't save", and the Hindi forms), and answer without saving.
- A repeat number updates the same person, as other sources do.
- The reply says the team will **call** the visitor. On the website, no reply may promise that someone will write in this chat.
- For `warm_lead` words without a number, and for `person_asked`, `complaint` and `distress`: ask for name and mobile number and say the team will call. Keep the existing hand-over record and notice to the team.
- Sentences follow the bot's language (English, Hindi, Hinglish).
- **Tests:** number then hand-over order; refusal; repeat number; WhatsApp unchanged; bot without lead collection unchanged.

## Rules for the night

- Build on `develop`, on this feature's own branch.
- A gap in this plan: take the safest choice that can be undone and list it under "Choices made at night".
- Never run AWS commands, deploy, release or delete anything on an account. No new package.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`, update `docs/LEADS.md` and `docs/SITE_CHAT.md`. Do not change `VERSION`.
- Write "How to test" at the end of this file, with steps for the dev platform.

## Owner steps (not for the night)

Merge this and the critical plans of platform #206, release, and use that release for the account move. Merge the other rehearsal PRs after the move. Before the move, extend client projects close to expiry and decide about the files already deleted (the private report names them).

## How to test

Built on the night of 25 December 2026: CP1, the whole plan. Automated: `python tests/test_website_lead.py`, or everything with `node tests/run.mjs`.

On the dev platform, after `git pull`, `plan` (expect code changes only) and `apply`:

1. Take a test site with **Studio chat** and the **Lead card** on, and a bot that lists it under "Show on websites", with a live Save lead tool and the `warm_lead` hand-over both on.
2. In the site's chat write `my name is Test Ravi, 98xxxxxxxx` with a number of your own. The reply says the team will **call**. The Leads tab has one **Hot** lead for that site: name, number, the message, source website chat, the page.
3. Send the same number again with other words. Still one lead, with the new message.
4. Open a new tab (a new chat) and write a different number with `save mat karo`. No lead. Try `सेव मत करो` and `don't save my number` too.
5. Write `demo chahiye`, then `can I talk to a person`. Both ask for name and mobile number and promise a call, in the bot's language. Nothing says that someone will write in the chat.
6. Switch the Save lead tool off (keep the hand-over) and repeat step 2; then the other way round. Both keep the lead.
7. Switch the Lead card off and send a number. The reply says it could not be saved (unless the bot's Save lead tool names another site that collects leads: the lead is then there). Switch it on again.
8. On WhatsApp, send a number to the same bot. The bot's own hand-over sentence comes, as before.
9. If you use Chatwoot's web widget: a number gives the lead, the private note and the conversation in the team's list.

## Choices made at night

1. **"Website channel" is both** the chat bubble on a client's site and Chatwoot's own web widget (`web_widget`).
2. **The site's lead card is off:** the site of the bot's Save lead tool is tried next. If nothing can keep the number, the visitor is told so and asked to contact the business directly.
3. **The agent's own hand-over sentence is not used on the website** for a bot that collects leads, for every reason including "stuck" and a failed answer.
4. **"Delete my number 98..."** is not a new lead: the visitor is asked to contact the business directly.
5. **The daily limit of 3 per person does not apply** to a number typed into a website chat, or a repeat would not update the lead. The chat's own limits stay (20 messages an hour a visitor, 300 a day a site).
6. **It works at the business's monthly limit**, because it costs no model call.
7. **The model was told "the team replies in this same chat"** for the website. It is now told the opposite, on both answer routes, for every website bot.
8. **A distress message** gets a sentence of care that points to someone they trust or the local emergency number. Please read the wording in `lambda/website_lead.py`.
9. **Names are guessed by simple rules.** When unclear, the name stays empty and the message is on the lead.
10. **A front desk before a department is chosen** (found in the dev check on 26 December): "demo chahiye" got the list of departments. It now asks for the name and number when a department hands over `warm_lead`; no department's team is assigned. WhatsApp keeps the list.

**Still open, not built:** in Chatwoot's web widget a hand-over sets the conversation to `open`, and the bot no longer reads it. When a visitor writes "demo chahiye" first and the number only after that, the number is in the Chatwoot conversation, which the team was told about, but not in the Leads tab. The bubble on client sites does not have this gap. Closing it means reading messages of conversations a person has taken over, which this plan does not cover.

**Overlap:** `F-save-lead-tool` also edits `respond` in `lambda/chatwoot_runtime.py` (the `_dry` line) and `lambda/chatwoot_api.py`. This change does not touch `_dry` or the time budget; whichever merges second may have a small conflict there.
