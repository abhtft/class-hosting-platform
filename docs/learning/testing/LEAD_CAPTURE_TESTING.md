# Lead capture: the owner's test

About 45 minutes, on a phone and a laptop. Plan: [F-lead-capture.md](../../plans/F-lead-capture.md).

**The rule for success:** every action below shows in the Leads tab as the expected result, within 1 minute. Write what you did **before** you look at the Leads tab.

## Before you start

- **Site A (old style):** a `zz-` project with the plain test page. Make it with your own numbers: `node tests/fixtures/lead-capture-site/make.mjs --phone <yours> --made-by <another> --email <yours> --out <a new folder>`, zip the contents of `site` and of `backend`, and publish both. Backend and class storage must be on (row 8 needs them).
- **Site B (new):** a `zz-` project made with the current kit.
- On both: tag **internal**, lead card **on**, your own number as the site's number.
- Use a private window for each new visitor. Use names like `Test 01`, `Test 02`, and phone numbers you own.
- The normal limits (5 forms an hour from one connection, 3 a day from one phone number) would stop this test half-way. **On dev only**, raise `leads.perIpPerHour` and `leads.perContactPerDay` to 50 first ([SETTINGS.md](../../SETTINGS.md)) and put them back after. On live, "Too many forms" is the limit working, not a bug.

## Part 1: on the dev platform, after the night build is applied

Do each row on site A, then on site B.

| # | Do this | Expected in Leads | A | B |
|---|---|---|---|---|
| 1 | Press **Enquire**, send the form | 1 new lead, channel form | | |
| 2 | Tap **Call**, cancel, come back | Call taps +1, no lead; the card "Could not reach us?" opens | | |
| 3 | Fill in that card | 1 lead that says the person tapped Call | | |
| 4 | New private window: tap **WhatsApp**, send nothing, come back, close the card | WhatsApp taps +1, no lead | | |
| 5 | Same window: tap WhatsApp again, come back | Taps +1; the card does **not** open again | | |
| 6 | Tap **E-mail** | E-mail taps +1 | | |
| 7 | Tap the "made by" number in the footer (site A) | Nothing changes | | |
| 8 | Send the site's own form (A) or the Contact form (B) | 1 lead, channel site form | | |
| 9 | Send row 8 again with the same number | Still 1 lead, visits 2 | | |
| 10 | Open the site with `?utm_source=test&utm_campaign=lead1`, send Enquire | The lead shows source `test / lead1` | | |
| 11 | Switch the card **off**, reload, tap Call | Nothing counted; Coverage warns about this site | | |
| 12 | Aeroplane mode on, tap Call | The dialler still opens | | |
| 13 | Client app: **Add a lead** for a real call | 1 lead, channel added by hand | | |

## Part 2: WhatsApp, on a real connected number

Needs a **Save lead** tool, live on the bot, naming a site whose lead card is on.

| # | Do this | Expected in Leads | Result |
|---|---|---|---|
| 14 | From a phone that never wrote before, send "Hi" | 1 lead, WhatsApp, Neutral | |
| 15 | Ask a price | Same lead, now Interested | |
| 16 | Write "call me" | Same lead, Hot, Needs reply | |
| 17 | From a second phone, tap WhatsApp on the site and send the ready message | 1 lead with the site's page | |
| 18 | Same, but delete the `(Ref ...)` part first | 1 lead, without the page | |

Rows 14 to 16 use features that are already released. Rows 17 and 18 need this build on the platform that number is connected to.

## Score

| | Did | Recorded correctly |
|---|---|---|
| Leads (rows 1, 3, 8, 10, 13, 14, 17, 18) | | |
| Taps (rows 2, 4, 5, 6) | | |
| Correctly not counted (rows 5, 7, 9, 11) | | |

**Go to the main site only when** every row passes on both sites. One missed lead means stop and fix. Note the row, the time and the phone.

## On the main site

1. Switch the card on for **one** real site. Repeat rows 1, 2, 4 and 14.
2. For 3 days, compare each evening: calls and chats on the phone against taps and leads in the portal.
3. Then the other client and internal sites, one at a time.

Clean up: delete the `Test ..` leads, or use **Delete a person**.
