# F-lead-small-fixes: fresh lead scripts and honest link counts
**PRs:** #206 (plan), #211 (build)

Criticality: **low**. Size: small, two checkpoints. No template or kit change.

## Problems

1. **Old scripts for up to an hour.** `lead.js` (`lambda/leads_api.py`, line 72) and `chat.js` (`sitechat/site_chat_api.py`, line 142) are sent with `max-age=3600`. After a release, returning visitors keep the old buttons and their taps can be missed.
2. **Coverage counts links whose taps are ignored.** The card ignores a tap on a number that is not in the site's own numbers (`isOurs` in `lambda/lead_widget.js`), but Coverage counts every link in the published files (`lead_taps.count_links`), such as a "made by" number in the footer.

## Decisions

1. **Five minutes** (`max-age=300`) for both scripts. The card's settings already use the same time, so a visit costs at most one more small request in five minutes.
2. **Count the way the card does.** When the site has its own numbers, a Call or WhatsApp link with a readable number outside that list is not counted. Compare the last 10 digits, as the card does.
3. **When in doubt, count it.** A link whose number is built by a script cannot be read, so it still counts. A site without own numbers is counted as today. E-mail links are not changed.
4. **A change of the own numbers counts again at once**, as the switch does today.

## CP1: cache time

- Change both headers. Update `tests/test_site_chat_api.py`, line 61, and add the same check for `lead.js` in `tests/test_leads.py`.
- Update the sentence about "an hour" in `docs/LEADS.md` and `docs/SITE_CHAT.md` if it is there. Leave old CHANGELOG entries.

## CP2: link counts

- `count_links(files, numbers=())` in `lambda/lead_taps.py`. Read the digits after `tel:`, `wa.me/` and `phone=` in both WhatsApp forms, with `+`, spaces, dashes and `%20` allowed.
- Pass the project's numbers from both callers in `lambda/app.py`: `publish` (line 271) and `contact_links` (line 376).
- `leads.set_settings`: count again when `numbers` changed, not only when the switch did. A failure keeps the last count.
- Tests in `tests/test_lead_taps.py`: own number, foreign number, both, `+91` and `0` forms, a number built by a script, no own numbers, a count after the numbers change, and a count that fails.

## Done when

The tests and the full suite pass, and the Coverage part of `docs/LEADS.md` says what is counted.

## How to test (morning, dev)

1. Dev `plan` and `apply`. Expect code changes only.
2. Open a test site with the card on. In the browser's Network tab, `lead.js` has `max-age=300`.
3. On a `zz-` site with one own number and one "made by" number, set the own number on the card. Coverage shows one call link, not two.
4. Empty the own numbers. Coverage shows two again.

## Rules for the night

- Build on `develop`, on this feature's own branch. Commit after each checkpoint.
- No AWS change, deploy, deletion, secret or payment. Dev `plan` and `apply` are the owner's steps in the morning.
- If something here turns out to be wrong, take the safest choice that can be undone and list it under "How to test". Do not widen the scope.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`. Do not change `VERSION`.
- Line numbers are from `develop` at `dd9ba76` (3.3.0-dev). Search for the name if they have moved.
