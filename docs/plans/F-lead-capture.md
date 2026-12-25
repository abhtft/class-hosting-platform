# F-lead-capture: every enquiry reaches the Leads tab

Status: **CP1 to CP3 built in the night of 24 to 25 December 2026, waiting for the owner's review and test. P4 is not in this build.** How it works now: [../LEADS.md](../LEADS.md).
Testing guide for the owner: [../learning/testing/LEAD_CAPTURE_TESTING.md](../learning/testing/LEAD_CAPTURE_TESTING.md).
Builds on [../LEADS.md](../LEADS.md). No client names, domains or numbers in this file: the repo is public.

## 1. Goal

A person who shows interest on any client or internal site, old or new, by any route (form, call, WhatsApp, chat, ad, e-mail), is either a **lead** (we know who) or a counted **tap** (we know someone tried). When a route is not connected, the portal says so.

## 2. Why call and WhatsApp are not recorded today

Three separate causes. Each one alone is enough to lose the lead.

1. **The lead card is off on the site.** It is off by default per project. The platform adds the script itself, so an old site needs no rebuild: only the switch.
2. **The card does not watch call and WhatsApp links.** `lambda/lead_widget.js` reacts to its own button, `data-class-enquire` and `form[data-lead]`. A `tel:` or `wa.me` link leaves the page and nothing is sent. This is so on every site, new ones too.
3. **The other end is not connected.** The bot keeps WhatsApp people as leads only when it, or one of its departments, has a live **Save lead** tool (`lead_site` in `lambda/chatwoot_api.py`). A normal phone call never touches the platform.

**The limit no code can pass:** a browser never tells a website the visitor's phone number. A tap alone can only be counted. The number comes from the visitor typing it, from the WhatsApp message arriving, or from the phone company.

## 3. Scenarios

| # | How the person comes | Today | After this plan |
|---|---|---|---|
| 1 | Lead card or Enquire button | Lead, if the card is on | Lead; card on for every client and internal site (P0) |
| 2 | Taps **WhatsApp** and sends a message | Lost, unless the bot has Save lead | Lead with name and number (P0), with site and page (P3) |
| 3 | Taps **WhatsApp**, sends nothing | Lost | Tap counted, then asked for a number (P1) |
| 4 | Taps **Call**, or dials the number | Lost, unless typed in with **Add a lead** | Tap counted and asked (P1); real caller number (P4) |
| 5 | Taps **E-mail** | Lost | Tap counted and asked (P1) |
| 6 | The site's own form or application | Kept in that site only | Also a lead (P2) |
| 7 | The kit's Contact form (`class_forms`) | Kept at the site's `/owner` page only | Also a lead (P2) |
| 8 | A site hosted elsewhere | Lost | Same card and tap count (P2) |
| 9 | Site chat bubble | Lead only with Save lead and the person's consent | Unchanged, checked in P0 |
| 10 | Facebook or Instagram lead ad | Built, off (`LeadsMetaEnabled`) | Switched on when ads run (P0, optional) |
| 11 | Messenger, Instagram messages | Lead, if the inbox has a bot with Save lead | Same, checked in P0 |
| 12 | A WhatsApp number that is only on a phone | Lost | Connected, keeping the phone app (P3) |
| 13 | Walk-in, or a colleague's own phone | **Add a lead** in the client app | Same; a daily habit for the team |
| 14 | Leads from before this plan | In old site storage or on the phone | Imported where a record exists (P2); calls cannot be recovered |

## 4. Phases

### P0. Switch on what is already built (no code)

- Lead card **on** for each client and internal site, with its business name and interests. On a signed-in app (classes, tests) set it to open from the button only, so it never interrupts a student.
- In Studio: one **Save lead** tool per business, attached to its answering bots, tested, made live. The site it names must have its card on.
- The team types each call in with **Add a lead**.
- **Done when:** a test enquiry on each site, and one WhatsApp message per connected number, show in the Leads tab.

### P1. Call, WhatsApp and e-mail taps (platform code, no new AWS resource)

- `lead.js` notices taps on `tel:`, `wa.me`, `api.whatsapp.com`, `whatsapp:` and `mailto:` links and sends `POST /v1/tap` with the site, kind, page, campaign and random visitor id. It **never delays or blocks** the call or chat.
- When the visitor comes back to the page, the card opens once: "Could not reach us? Leave your number and we will call you." The lead joins its tap by visitor id.
- Taps show as **numbers beside leads**, never as leads: per site, kind, page and campaign. Kept 30 days, with their own rate limit.
- Only the business's own numbers count. A "made by" credit in a footer is not the client's enquiry.
- **Coverage** in the portal: per site, card on or off, contact links found, Save lead connected, last lead. A client or internal site with contact links and no capture gets a warning.
- Tagging a project client or internal offers to switch the card on (L2).
- **Done when:** on one old and one new `zz-` site, on a phone, each tap is counted, the call or chat opens as fast as before, and the follow-up card makes a lead.

### P2. Own forms and sites hosted elsewhere

- `POST /v1/leads` on the storage API with the app's own key (the pattern of `forget-leads`), and a kit helper `class_leads.save(...)`. `class_forms` contact entries use it by themselves.
- Add one call to each older site that has its own form. The form and its storage stay as they are; a failed lead never fails the form.
- One import per such site for old entries, keeping dates, merging the same person, sending no alerts. Dry run first.
- **Outside sites:** a site record with no hosting and a list of allowed addresses; one script line is pasted into that site.
- The site's own privacy text must name this use before an import or a new feed.
- **Done when:** one application on a `zz-` copy makes one lead, twice makes no second one, and an outside page can send a test lead.

### P3. WhatsApp with its source

- `lead.js` adds a short code to the prefilled message, for example `(Ref K7P2)`. When the message arrives, the lead gets the site, page and campaign of the tap. The visitor may delete it; then it is a lead without a source.
- For a number that lives in the WhatsApp Business phone app, use Meta's coexistence: the phone app keeps working and messages also reach the platform. Meta requires a Solution Partner or Tech Provider, app version 2.24.17 or later, and can share up to 6 months of one-to-one chats if the business agrees. Broadcast lists, disappearing and view-once messages stop working. Confirm the route before promising it to a client.
- **Done when:** a message from a test site shows as one lead with its page.

### P4. Real caller numbers (costs money, only if L4 is yes)

- A virtual number from a phone provider forwards to the business's phone and calls our webhook with the caller's number. Each answered or missed call becomes a lead, with missed calls first in the follow-up list.
- Start with **one** business for a month. Needs a price check and a signed or secret webhook address.
- **Done when:** an answered and a missed test call each make one lead, and a repeat call joins it.

Tests run per phase as smoke checks; one live run on real phones at the end (Android and iPhone, installed app too). Anything that imports or changes real people's data is tested straight away.

## 5. Decisions

The owner said to build it all and left the choices to the recommendations (2026-12-24). L4 costs money and needs a provider, so it stays open.

| # | Question | Taken |
|---|---|---|
| L1 | After a tap: only count, ask on return, or ask before the call opens? | **Ask on return.** Asking before loses callers |
| L2 | Card on by default for projects tagged client or internal? | **Yes**, shown at the time of tagging; test projects stay off |
| L3 | One Leads site for a front desk with several departments, or one per department? | **One per department** where it has its own site, else the main site |
| L4 | Paid virtual number for calls? | **Open, not built:** later, one business first, after P1 shows how many people tap Call |
| L5 | Import old applications as leads? | **Yes**, last 180 days, once the privacy text covers it. Tonight builds the tool only; it runs on real data after a separate yes |

## 6. Order and risk

P0 now. P1 next: it covers most losses on every site at once. Then P2, P3, P4. Live applies wait until the AWS account move is finished.

- **Too many cards:** at most one follow-up card per visitor per week, shared with the normal card.
- **Fake taps:** counts only, rate limited, so they cannot create leads.
- **Privacy:** taps hold no name or number. The notice names the business that will contact the person.
- **The site's security policy:** the switch already adds the lead address to it; outside sites must allow it by hand.

## 7. Build checkpoints

One branch, `claude/F-lead-capture`, one local commit or more per checkpoint, tests with each.

### CP1: taps, the follow-up card, coverage (P1)

- `lambda/lead_widget.js`: one capture-phase click listener on the document finds the nearest link of the five kinds, also links the page adds later. It never calls `preventDefault` and never waits. It sends with `navigator.sendBeacon`, else `fetch` with `keepalive`.
- `POST /v1/tap` in `lambda/leads_api.py`, rules in `leads.py`: site live, origin allowed, kind known, own rate limit per connection and per site and day. Unknown or refused taps answer like accepted ones. A tap stores no name, number, IP address or link text.
- The site's **own numbers**: a per-project list in the lead settings. Empty means every number counts. A link to another number is not counted.
- The card opens on return (`visibilitychange` or `pageshow`) once, within 30 minutes of a tap, unless a form was sent in the last 90 days or the follow-up card showed in the last 7 days. It says "Could not reach us?". A new setting switches the follow-up card off per project; the taps are still counted. On a project whose card is set to open from the button only, it is off unless switched on.
- A form carries the visitor id already: the lead gets `tapped: [kinds]`.
- Portal: taps per kind beside the lead numbers (owner, user and client screens), and **Coverage** on the Leads screen: card on or off, contact links found in the published files, taps and leads in the last 30 days. Contact links are counted at publish and when the switch changes, in HTML and the built scripts, as a number per kind.
- Tagging a project client or internal offers the switch. Nothing is switched on without a click.

### CP2: own forms, the import, outside sites (P2)

- `POST /v1/leads` on the storage API with the app's own key. The site comes from the key, never from the body. The storage function does not write leads: it invokes the leads function, as the chat worker does, and `keep_lead` applies the same limits. New channel `site_form`.
- Kit helper `class_leads` for Python and Node, offline in `npm run dev`. `class_forms` contact entries call it; a failure is logged and never fails the form.
- Import: `node admin.mjs leads-import` reads a JSON or CSV file, **dry run by default**, prints counts only, keeps dates, skips entries older than the retention time, merges the same person, sends no alert, sync or next step.
- Outside sites: `origins` in the lead settings, at most 5 exact `https` addresses, set by the owner only, and the script line to copy.

### CP3: WhatsApp with its source (the code part of P3)

- On a WhatsApp tap, `lead.js` adds `(Ref XXXXXX)` to the prefilled text and sends the same code with the tap. Codes live 7 days and are used once. If anything fails, the link opens unchanged.
- `leads_chat.py` reads the code from the first message, copies the site's page and campaign to the lead and forgets the code. The bot must not see it: it is taken out of the text before the answer is made.
- A code of another business is ignored.

### Not in this build

P4, Meta's coexistence setup, switching anything on in a live project, and running the import on real data.

### Also needed

`docs/LEADS.md`, `docs/API_REFERENCE.md`, `docs/SETTINGS.md` (new limits in the registry), `docs/DECISIONS.md`, `CHANGELOG.md`, the `FEATURES.md` row, English and Hindi texts, and `tests/fixtures/lead-capture-site/`: a plain old-style page with call, WhatsApp and e-mail links, a "made by" number in the footer and its own small form, for the owner's test.
