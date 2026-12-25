# F-rehearsal-critical: a number typed into website chat must not be lost

**PRs:** #205 (plan), (build)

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

(the night writes this)
