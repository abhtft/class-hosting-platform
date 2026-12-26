# Lead analytics: a lead card on student sites and one Leads tab (unreleased)

An add-on, **off by default twice over**: the platform part is installed only with `--enable leads`, and then the card appears only on the sites of projects you switch it on for. Design and the choices behind it: [future/LEAD_ANALYTICS_PLAN.md](future/LEAD_ANALYTICS_PLAN.md) (this is phase L1). Not yet tried on real AWS.

## What it does

- **On the student's site:** a small round **Enquire** button in the corner (a chat symbol; the word shows on hover, on keyboard focus and for a few seconds on a visitor’s first view), and a card (never full-screen) that opens by itself at most once a week per visitor: half-way down the page or after a wait (default 20 s), after a wait only, when the mouse leaves the page (desktop), or never (button only). A card that opens by itself does not take the keyboard, and it waits while the visitor is typing in one of the page’s own fields. It asks for a name, a phone number or e-mail, an optional "interested in" choice and a short message, and shows the notice and the age line (below). Any form the student marks with `data-lead` opens the same card, filled in from the form, so the visitor still sees the notice. In an app built on the kit's shell (kit 2.22.0 and later) the card waits its turn with the app's other floating things, the Enquire button is hidden where the app places its own `<InquiryCta>` button (which opens the card), and the card takes the app's colours, or grey where the app has none.
- **For you:** a **Leads** tab with every site's leads in one list, newest first: per-site numbers (total, new, this week, won), where leads came from (`utm_source` / `utm_campaign`, a Meta or Google click, the referring site), search, status (`new`, `contacted`, `qualified`, `won`, `lost`, `spam`), tags and notes, call / e-mail / WhatsApp links, **Export CSV** (the same columns as the client app's, times in India time), delete one lead, and **Delete a person…** (every lead of one phone or e-mail on every site, for a "please delete my details" request).
- **For the student:** a **Leads from your site** card on their page: totals, the last 14 days, sources, and the list with **masked** contacts (`Ri*** · +9198xxxxxx10`) unless you choose **Show students full contacts** for that project.

## Turning it on

1. Update the platform with the feature: `node setup.mjs plan --enable leads --profile <p> > plan.txt`, read it, `node setup.mjs apply <plan id> --profile <p>`. It adds the leads table, a small public API (`LeadsApiUrl` output) with its function, and two environment variables and one table permission on the portal function. Nothing else changes.
2. Teacher page, **Leads** tab, **Edit the notice…**: your institute's name (it then appears on every card as one of those who may contact the visitor), an optional https link to your privacy page, and whether to offer the separate, unticked "Also send me news and offers from <institute>" box.
3. Open a project, **Features**, switch **Lead card** on. The platform adds one script line to the site's live pages at once (the toast says how many pages changed) and to every later publish. **Edit card…** sets the business name, heading, the line under it, the "interested in" choices, when it opens and the wait. Switching off removes the line from the live pages at once.

A page keeps the card off with `<meta name="lead-widget" content="off">` in its `<head>`.

## Placing the Enquire button

The floating **Enquire** button sits in a bottom corner, and some sites have their own bars or buttons there. The card, its checks and where it is sent (`POST /v1/lead`) are the same however it opens; only the way in changes:

- **Any button or link on the page:** give it the attribute `data-class-enquire`, for example `<a href="contact.html" data-class-enquire="Spiti trip">Enquire</a>`. A tap opens the card. The value fills **Interested in** when it is one of the choices, and the message otherwise. It also works for buttons a page's own script adds later. While the card is off for the project, nothing listens, so a link still goes where its `href` says.
- **The floating button steps aside** on any page that has such an element, and on a page with `<meta name="lead-widget" content="button-off">`.
- **A site's own bottom menu:** the floating button looks for something fixed or sticky at the bottom edge (at most a quarter of the screen) and starts 8 px above it, so it needs no setting there. The open card may cover the menu. The site chat bubble does the same ([SITE_CHAT.md](SITE_CHAT.md)).
- **The teacher's settings** (`button` and `lift` in **Edit card…**, or the API): the floating button at the bottom **right** (default) or **left**, or **off** (only the page's own buttons open the card), and raised by 0 to 200 pixels (`leads.buttonLiftPx`) to clear a sticky bar. The card opens on the same side and at the same height.
- **From code:** `window.classLead.open({ interest })` opens it too (the kit's `<InquiryCta>` uses this).

The Claude connector's instructions tell the AI to use `data-class-enquire` for a site's own enquiry buttons.

## Taps on Call, WhatsApp and e-mail

While the card is on, the script also notices taps on contact links (`tel:`, `wa.me`, `api.whatsapp.com`, `whatsapp:`, `mailto:`), on new and old sites alike. It never stops or delays the link.

- **A tap is a number, not a lead.** A browser never tells a website the visitor's phone number. The Leads screen shows taps of the last 30 days beside the leads, by kind, page and campaign; the user and the client see their own sites' numbers.
- **Ask once on return.** When the visitor comes back within 30 minutes, the card opens once: "Could not reach us? Leave your number and we will call you." (in Hindi on a page with `lang="hi"`). At most once a week per visitor, never for someone who sent the form in the last 90 days, and not on a card that opens from the button only, unless **Edit card…** says so. The lead then says what the person tapped.
- **The site's own numbers** (**Edit card…**, at most 5): with a list, a tap on any other number is not counted, such as the "made by" number in a footer. Empty: every number counts.
- **Not noticed:** a button whose script opens WhatsApp or the dialler itself (`window.open`), a number typed by hand, and a page that keeps the card off with `lead-widget`. A share link without a number (`wa.me/?text=`) is not a contact.

Kept: counts per day, page and campaign (`leads.tapKeepDays`), and what a random visitor id tapped, so a later form can say so. No name, number or address. Limits: `leads.tapsPerIpPerHour`, `leads.tapsPerSiteDay`.

## Coverage: is every enquiry captured?

The Leads screen lists each site that collects leads, has contact links, or is tagged **client** or **internal**: card on or off, contact links in its published files, whether a bot's Save lead tool has been heard, taps, leads and the last lead. It warns: "2 sites have contact links that nobody captures." Links are counted when a site is published, when the card is switched and when the site's own numbers change, so a site published before this version shows no number until then. When the site's own numbers are given on the card, a **Call** or **WhatsApp** link to another number (a "made by" number in a footer) is not counted, because the card ignores its taps; a link whose number cannot be read in the published files (a script builds it) is counted. Tagging a project client or internal offers to switch its card on; nothing is switched on without a click.

## A site's own forms

An entry of a site's own form can become a lead too, with the channel **site form**.

- **Kit sites:** the Contact form (`class_forms`, form name `contact`) does it by itself when the entry has a phone number or an e-mail address. Any other form calls the helper after it kept the entry: `class_leads.save(name=, phone=, email=, interest=, message=, page=)` (Node `await classLeads.save({ ... })`). It never fails the form. An app that says people under 18 use it (`class_account.configure(under_18=True)`) sends nothing from its Contact form.
- **How it travels:** the site's backend calls `POST /v1/leads` on the storage API with its own key, so the site comes from the key and class storage must be on. The storage function writes no lead: it asks the leads function, which checks again and applies the same limits as the card (not the 5 an hour per connection, because the call comes from the site's backend).
- **Nothing is sent** while the lead card is off for that site.
- **Say it on the site.** The visitor saw the site's own words, not the card's notice (the lead's consent says `site_form`). The starter's Privacy page has the sentence; in an older app add it before you switch the card on.

## Import old enquiries

`node admin.mjs leads-import <file.json|file.csv> --site <name> [--status contacted] [--write]`, on the owner's computer with the platform's AWS profile and `STACK_NAME`, as for the other `admin.mjs` commands. Only on a site whose privacy text covers it.

1. **It is a dry run unless you add `--write`.** It prints counts only, never a name or a number.
2. Columns: `name`, `phone` (or `mobile`), `email`, `interest` (or `course`), `message` (or `note`), `date` (or `created_at`, `submitted_at`), `page`, `status`. The saved entries of `class_forms` work as they are. A date without a zone is UTC.
3. Dates are kept, and rows older than 180 days (or `leads.retentionDays`, when shorter) are skipped. A lead expires that long after the person last wrote.
4. The same person becomes one lead. What your team or a newer enquiry said is never replaced.
5. No alert e-mail, no sync, no next step. Rows imported as `new` do count in the morning follow-up e-mail, if you switched that on; give `--status contacted` for people already called.
6. Running it again changes nothing, unless a lead was deleted in between: that person would come back. After a "please delete my details" request, take them out of the file too.

## A site hosted somewhere else

The owner can let up to 5 outside addresses use a project's card: project, **Features**, **Lead card**, **Outside sites…**. Give each exact address (`https://www.example.com`; with and without `www` are two), then **Copy script line** and paste it before `</body>` on that site. Its leads come to this project. A site with its own content security policy must allow the leads address in `script-src` and `connect-src`. Admins cannot change this list.

## The notice, consent and minors

The card always says, in plain words: *By sending this form you agree that <business> [and <institute>] may contact you about your enquiry. Your details are kept for up to 180 days and you can ask for them to be deleted.* The visitor must tick *I am 18 or older, or a parent or guardian filling this in for a child.* The marketing box is separate and never ticked for them. Each lead keeps the version of the notice it was sent with, and the exact texts of each version are kept, so you can show what a visitor agreed to. A form shown with an older notice is refused with "reload the page".

This is built for India's DPDP Act (most duties apply from about May 2027) and GDPR-style notices. It records the visitor's age declaration; it does not verify age itself. If you want to use leads for your own institute's marketing, name the institute in the notice first.

## Leads from Meta lead ads (off by default)

People who send a lead ad's instant form on Facebook or Instagram land in the same Leads tab, on the site you name for that Page, with the channel **Meta lead ad** (`meta_ad`), the ad, form and campaign ids, and the source `meta / lead_ad`. The same person from the site's form and a lead ad on the same day stays one lead, with both channels.

1. **One secret** in Secrets Manager, named `leads-meta/<stack name>` (the stack's region), written by you:
   `{"app_secret": "<Meta app secret>", "verify_token": "<any long random text>", "pages": {"<Page id>": {"token": "<Page access token>", "site": "<site name>"}}}`.
   Add `"graph_version": "v25.0"` to choose the Graph API version (that is the default). A Page that is not listed is ignored. Use a long-lived Page token (a system user's token in Meta Business Manager does not expire) with the `leads_retrieval` permission.
2. **The switch:** set the stack parameter `LeadsMetaEnabled=true` (it needs `LeadsEnabled=true`), then `plan` and `apply`. It adds two environment variables and one secret permission to the leads function. Nothing else changes.
3. **In your Meta app:** Webhooks, object **Page**, callback address = the `LeadsApiUrl` output + `/v1/meta`, verify token = the one in the secret, subscribe to the `leadgen` field. Then subscribe the app to each Page (Page settings, or the Graph API `subscribed_apps` call).
4. **Test** with Meta's Lead Ads Testing Tool: a test lead should show in the Leads tab within seconds.

How it is kept safe: a notice is refused unless it carries the app secret's signature (`X-Hub-Signature-256`); each lead is read from Meta with that Page's own token; a repeated notice keeps nothing new (`metalead#` markers); answers, tokens and the secret are never logged; the project's lead card switch must be on. The person agreed to Meta's form and its privacy policy, not to the platform's notice, so the lead's consent says `meta_lead_form`; name the business in the form's privacy policy. When Meta cannot be reached, the platform answers 503 and Meta sends the notice again later.

## Real caller numbers (off by default, costs money)

A website never learns a caller's number; the phone company does. With a rented **virtual number** that forwards to the business's phone, the phone provider tells the platform about each call, and the caller becomes a lead with their real number, channel **Phone call**.

- **A missed call** makes a Hot lead that comes **first** under **Follow up now** in the client app, marked "Missed call", until a later call of that person is answered, somebody presses **Mark as replied**, or the status changes.
- **An answered call** makes an Interested lead. Its status stays **New** until the team changes it.
- **The same person** stays one lead: a call joins what they sent by form or WhatsApp, and their last message stays on the list.
- **Not kept:** withheld numbers, outgoing calls, calls to another number than the line's, and every call while the site's lead card is off. A recording's address is never stored.
- **Not seen:** calls to the business's own number. Only calls to the rented number are, so that number has to be the one on the site.

**The provider is your choice**; none is built in. The usual notices of Exotel, MyOperator, Tata Smartflo, CallerDesk and Twilio are read as they are, written from their documentation and not yet tried with a real account. For any other, name its fields in the secret.

1. **Rent a number** and forward it to the business's phone. Ask the provider: the monthly rent, the price per forwarded minute, which papers the business must give, and whether a webhook after each call is in the plan.
2. **One secret** in Secrets Manager, named `leads-calls/<stack name>` (the stack's region), written by you:
   `{"lines": {"<any short name>": {"key": "<random>", "site": "<site name>", "numbers": ["<the rented number>"]}}}`.
   Make each key with `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. One line per rented number, each with its own key (at least 32 letters or digits). `numbers` is optional and recommended. For a provider with other field names add `"fields": {"caller": "...", "called": "...", "status": "...", "id": "...", "direction": "..."}`, only the ones that differ.
3. **The switch:** `node setup.mjs plan --enable calls` (it needs lead analytics), read it, then `apply`. It adds one environment variable and one secret permission to the leads function. Nothing else changes.
4. **At the provider,** set the webhook for the end of a call to the `LeadsApiUrl` output + `/v1/call/<key>`, GET or POST. In Exotel this is a Passthru applet, placed **after** the Connect applet.
5. **Test:** one answered and one missed call. If a call shows "not known if it was answered", name the provider's status field in `fields`.
6. **Say it in the site's privacy text:** who calls is kept as an enquiry, for how long, and which phone company handles the calls.

**The address is the password.** Anyone who has it can add false callers to that one site, and nothing else. To change a key, write a new one in the secret and at the provider; the old one stops within about five minutes. At most `leads.callsPerSiteDay` calls (500) are kept per site per day.

## Lead alert e-mails (off by default)

With `leads.alertPerSiteDay` above 0 (a setting, see [SETTINGS.md](SETTINGS.md)) and the alerts e-mail set at install, each new lead sends one e-mail to the alerts address: the site, the channel, a masked name and phone, and what the person was interested in, so someone can call quickly. At most that many per site per day; a merged repeat sends none. Full details stay in the Leads tab.

## Leads from the chat agent (Studio's save_lead tool)

A business's chat agent can keep a customer as a lead, on WhatsApp, the site chat or any other channel, with the channel **chat**. In Studio, add a tool of type **Save lead** (no connection needed), name the site whose Leads tab gets the lead, attach it to the agent and make it live after a test. The test only asks whether that site collects leads; it keeps nothing.

1. The model may call the tool only after the customer said yes to sharing their name and number (the tool's `consent` must be true, and the tool says so to the model). Without it the tool keeps nothing and tells the model to ask first.
2. The chat worker never writes leads itself: it invokes the leads function (one permission, `lambda:InvokeFunction` on that function, only when lead analytics is installed), which checks the site, the name and the number again and keeps the lead with the same limits as a form. The source is `chat / studio_agent` with the agent's name as the campaign, and the consent says `chat_agent`.
3. A test chat in Studio checks the name and number the same way and keeps nothing. So do a test suite, a teach session and a client's trial chat. Every other message is a real one, with Traces on or off.
4. If the agent hands warm leads to a person (`handover_on` includes `warm_lead`), the hand-over comes first and the tool is not reached; leave that out for agents that should take details themselves. On a website chat this loses nothing: the platform keeps the number itself (next section).

**A number typed into a website chat** is kept by the platform itself, before any hand-over and whether or not the model calls the tool: Hot, channel **website chat** (`web_chat`), with the message, the page and the bot as campaign, on the chat's own site (else the tool's). The consent says `chat_number`. The daily limits per person and per site do not drop it; the chat has its own. Rules and sentences: [SITE_CHAT.md](SITE_CHAT.md), "A number typed into the chat".

Nothing the customer wrote is logged: one `lead_chat` line with the site, the business and an outcome code.

## WhatsApp chats that start on a site

A tap on a site's WhatsApp link adds a short code to the ready-written text, `Hi, the fees? (Ref ABC234)`, and sends the same code with the tap. When that message reaches a bot with a live **Save lead** tool for the same site, the lead gets the page and campaign of the tap.

- A code lives 7 days and works once. An unknown, old or used code, or one from another business, is ignored. The visitor may delete it; the lead is then kept without its page.
- The bot, its memory and its trace never see the code. The team sees it in the conversation.
- What a form or an ad said before is never replaced.
- When no code can be made, the link opens unchanged. `wa.me/message/...` and QR links never get one.
- Only the site named by the bot's Save lead tool matches. A front desk that serves several sites needs one Save lead tool per department.

## Morning follow-up e-mail (off by default)

With `LeadsFollowupEnabled=true` (it needs lead analytics and the alerts e-mail), a small function runs every morning at 09:00 in India (`leads.followupCron`) and, when leads are still **new** after `leads.followupAfterHours` (24 by default), sends one e-mail to the alerts address: how many wait on each site, how long the oldest has waited, and which channels they came from. It has no names or numbers on purpose; the people are in the Leads tab and the client screen. When nothing waits, nothing is sent. Leads older than 30 days are left out.

It runs on AWS, so it does not depend on the laptop. Its function may only scan the leads table and publish to the alerts topic.

## Sending new leads to n8n (off by default)

With the workflow engine installed ([WORKFLOW_ENGINE.md](WORKFLOW_ENGINE.md)) and a site's lead setting `sync` on (`POST /api/admin/tokens/{id}/leads` with `{"sync": true}`), each **new** lead on that site, from the form, a Meta lead ad or the chat agent, also becomes one `lead_sync` job on the engine's queue. n8n then does what that business wants with it: a row in a Google Sheet, a CRM, a WhatsApp or e-mail to the owner. Import `engine/flows/lead_sync.json`, replace its middle step with yours, and make it Active.

- **Once per lead:** the job's key is the lead's id; a merged repeat (the same person on the same day) makes no job.
- **The contact travels only in the queue message** (SQS keeps it at most 14 days), as the engine's contract says for every input. The job record holds ids, status and times; logs hold the site and an outcome code. Name the engine's laptop and the place the flow sends leads in the business's privacy notice.
- **Never in the way:** a queue or table failure never stops the lead from being kept; a job that could not be queued is marked failed and asks for attention, and one the engine does not finish in 6 hours sends the owner alert.
- The job's business is `site-<site name>`, so it never mixes with a Studio business.
- Template: `UseLeadsSync` (lead analytics and the engine both on) gives the leads function the job keys in the Chatwoot table and `sqs:SendMessage` on the engine's queue, and nothing else.


## Next-step bots (off by default)

Studio 2.0 Phase 3b. A site's lead setting `next_step` (`POST /api/admin/tokens/{id}/leads` with `{"next_step": {"agent": "fees-reminder", "kind": "reminder", "on": "won"}}`, or `null` to switch it off) names a next-step bot made in Studio, what it is for (`reminder`, `feedback` or `upsell`) and the lead status that starts it (`contacted`, `qualified` or `won`). When the team moves a lead to that status, the platform makes one `next_step` job on the engine's queue (once per lead and status), with the lead's details only in the queue message. n8n then writes to the person through that bot, with the channel's own rules: on WhatsApp, an approved template and the person's opt-in.

- A reminder or feedback request needs the person's own consent to be contacted about their enquiry; a lead the business typed in has none.
- A next offer (`upsell`) is marketing and needs the marketing tick.
- Needs the same stack switch as lead sync (lead analytics and the workflow engine both installed).

## Level and interest (every chat person is a lead)

A bot with a live **Save lead** tool keeps everyone who writes to it as a lead of the site the tool names (an orchestrator: the answering department's tool first). No tool, no capture. One lead per phone number (else e-mail, else chat contact) on a site; a repeat from any source updates it and keeps it for the retention time from then.

| Level | When |
|---|---|
| Neutral | a greeting or a general question |
| Interested | price, timing, availability, one of the site's interests is named, or a site form or Meta ad form was sent |
| Hot | wants to visit, book or buy, asks for a call (in chat or in a form's message), shares a number in chat, or agreed to be contacted by the bot's Save lead tool |

The level only rises by itself; the team may set any level. **Needs reply** marks a complaint, a request for a person or to delete details; changing the status clears it. The interest is matched from the site's own list (Lead card settings; `Sarees / साड़ी` gives two ways to name one). The message is read for these and dropped: no text is stored or logged. The first reply of a conversation from a person with a number or e-mail adds a short line saying it may be kept (`LEAD_NOTICE`, `lambda/chatwoot_api.py`). Not captured: website-chat visitors who leave no number, messages after a person has taken the conversation over, chats from before this was deployed, and phones not connected to the platform. These are word rules, so some messages will be judged wrongly.

## The client app: clients.<your domain> (a business sees its own leads)

The same app lets the people named on a bot try it by text or voice: [CLIENT_CHAT.md](CLIENT_CHAT.md).

A business you work for reads its own leads in a small app of its own, **apart from the portal**. Its people are **clients**: a role of their own, not the portal's owner, admin or user. A client never gets a portal account and never sees the portal.

1. **Make the client** (platform owner only) in the portal under **Leads → Clients** (`#/admin/leads?clients=1`): the business's name, its sites and its **one owner's** Google e-mail. **Project → Features → Lead card → Client viewers → Set client owner** does the same for one site; if that e-mail already owns a business, the site joins it, so one sign-in shows all their sites. A site belongs to one business only. Admins see businesses and may change their sites, nothing else. The business's owner then adds and removes their own staff under **Team** in the client app. At most 20 people and 20 sites per business; one person can be on up to 10 businesses and switches between them in the app.
2. **The address is `https://clients.<your domain>`.** `portal-publish` puts the app there by itself (into `sites/clients/`; the platform's sites already answer every `<name>.<your domain>`). The same app is also under the portal at `https://deploy.<your domain>/clients`, which is the only address on a platform without its own domain. The names `clients`, `leads` and `chat` are reserved: no project can take them. If a project called `clients` already exists from before, publishing says so and leaves it alone. An app published by hand at `leads.<your domain>` keeps working, but is no longer updated unless you publish it again.
3. **They sign in with Google.** The portal's start page has an **I am a client** door that goes straight there. Only an address named on a client gets in; the portal's sign-in rules (token-only, invite, domain, request) do not apply to clients, and no portal user is made. Google's return address is still the portal's `/student.html`; `web/portal-switch.js` hands a return that the client app started (its `state` begins `leads-c-`, `leads-d-` or `leads-p-`) back to the app at `clients.<domain>`, `leads.<domain>` or `/leads.html`, on the portal's own domain only. So no sign-in setting changes.
4. **What they see:** buttons at the bottom for what they have: **Home**, **Leads**, **Bot** (only when a bot lists their address; someone with only a bot sees just the chat). Above them: the business's name (with a switcher for someone on more than one), four numbers (Leads, New, This week, Win rate) and three screens. The app reloads every minute while it is open and says when it last did. They count every lead of the business, or of the chosen project, not only the ones listed; spam is left out of Leads and This week.
5. **Delivering a client** (all from **Leads → Clients**): make the business (name, sites, owner's address); add their address on each bot in Studio and make a version live; add **Links shown to them** (up to 10, `https` only: a plan to approve, a teach session, the inbox, a report), which appear on their **Home**; then **Copy invite** and send the message yourself. A **Website** button shows each site's address, and its preview once one has been published. Links are the platform owner's to set. A link that works for anyone who has it can still be passed on.
6. **Visitor messages:** the **Website** screen also lists what visitors wrote with the site's Feedback form, for this business's sites only; its owner and staff can mark one done (the same record the portal shows).
   - **Home** opens first: **Follow up now** (hot leads not yet called or who came back, then those marked Needs reply, then new leads waiting over two days, then every other new lead), and under it a funnel (tap a step to see those leads), new leads per day for 30 days, and where leads come from. The portal's Leads screen and a user's Leads page show the same numbers and graphs.
   - **Leads** has everyone, newest activity first, 100 at a time (**Show more**). On a laptop it is the same **Board** and **Table** as the owner's Leads screen; on a phone, a list. **Filter** opens search by name or number, level, source, interest, status, project and (owner) the CSV.

   Each lead shows where it came from (website form, website chat, WhatsApp, Messenger, Instagram, Meta ad, added by hand; all of them if more than one), the site and Call, WhatsApp and e-mail links. Opening it shows what they wrote, the bot and when they last wrote, and lets the team change the level and status, clear Needs reply and keep notes. Owners can download a CSV of every lead matching the filters, and add and remove staff under **Team**.

   **Add a lead** records a phone call, e-mail or walk-in, which the platform cannot see by itself: a phone number or an e-mail, and optionally a name, interest, level (Interested if not chosen) and a note. The same person on the same project joins their lead instead of making another. No alert e-mail is sent for it.

   **Insights** (owner and staff; last 7, 30 or 180 days), counts people by where they first came from, by interest and by project, with how many are hot or won, leaving out spam. It also counts how many people the bot had no answer for and what they were interested in; their wording is not copied here and stays in the bot's analytics in Studio.

| Who | Sees | Can do |
|---|---|---|
| owner | the business's leads, full contacts, channel and source; who is on the team | set level, status and notes, download a CSV, add and remove staff |
| staff | the same | set level, status and notes |

The app is built from `portal/src/client/` (`cd portal && npm run build`), which shares the charts, board and table with the owner's Leads screen and none of its screens or calls. The build writes the same three files into `web/`, so publishing does not change: after an update, publish all three again.

How it is kept apart: a client session (`r: "client"`, its own signing key, 12 hours) opens `/api/client/*` and nothing else, and no portal session opens those routes. The business comes from the signed-in address on every request (`leadmember#<address>` lists their clients), never from the address bar or the body; every lead a client route reads or changes is checked against the client's sites; a removed member or a deleted client loses access at once. A change to a business is stored only if nobody changed it in between (otherwise 409, reload). Calls from another site are allowed only from `https://leads.<your domain>`. Every sign-in, view, change and export is logged with the client id and a short hash of the address, never with contacts. Leads stay when a client is deleted.

Records: `leadbiz#<id>` (the client) and `leadmember#<address>` in the leads table, written by the portal function only. The portal function's one `PutItem` permission on that table is limited to four key prefixes: those two, plus `lead#` and `person#` for a lead a business adds (or merges) by hand with **Add lead**.

## Spam and limits

A hidden field (bots fill it), a minimum time between opening and sending (`leads.minFillMs`, 3 s), the visitor's page must be the site's own address (or its custom domain), at most 5 forms an hour from one connection, 3 a day from one phone or e-mail, 200 a day per site, field checks (no links in names or messages), and the same person on the same site within a day updates the first lead instead of adding another. The API has its own throttle (20 a second), so a flood cannot slow the portal. Every number is a setting (`docs/SETTINGS.md`, group *Lead analytics*).

## Privacy

Leads hold what visitors typed, so: their own table (`LeadsTable`), deleted automatically after `leads.retentionDays` (180), never in logs (a log line has the site, a lead id and an outcome code), the teacher's routes answer with `no-store`, the export is logged (row count only), and spreadsheet formulas in a cell are defused in the CSV. The CSV holds names and phone numbers: keep it safe.

**When a visitor deletes their account in the student's app** (kit 2.21.0, EU3), the app's `class_account` asks the platform (`POST /v1/visitor/forget-leads` on the storage API, with the app's own storage key) to remove that site's leads with the visitor's e-mail. Only the key's own site is touched, at most 20 calls a site a day, and the e-mail is never logged. The Leads tab then shows a **Deleted on request** line for that site (date and count, never who), kept 180 days (`gone#<site>#…` rows). It needs the storage function to reach the leads table: one IAM line in `template.yaml` (`StorageFunction`), so an `apply`. Before that apply the app's delete still works and answers `leads: null`.

## Summaries for the new portal (off by default)

The new portal app draws the funnel and the trend from what the Leads list already returns, which is capped at `leads.listMax`. With the stack parameter `LeadsSummaryEnabled=true` it can ask for exact numbers instead:

- `GET /api/admin/leads/summary` counts every lead of the class (or one site) by status and source, per day over the last 30 days (up to `leads.summaryMaxDays`), and the median time from a lead arriving to its first status change.
- From the moment the switch is on, each real status change is saved with its time (`status_at`), so the time to first contact covers only leads changed after that.
- `GET /api/admin/leads/chat` counts site chat contacts (new, warm, hot) per Studio agent from the chat's own index. It returns no names, numbers or messages.

It reads only; there is no new table. With the switch off both routes answer `{"enabled": false}` and nothing is saved.

## How it is built

| Part | Where |
|---|---|
| Rules: settings, the notice, checks, storage, the teacher's and student's views, the script line | `lambda/leads.py` |
| The public API: `GET /v1/lead.js`, `GET /v1/config?site=`, `POST /v1/lead`, `POST /v1/tap` | `lambda/leads_api.py` (template `LeadsApi`, `LeadsFunction`) |
| The card (no cookies, Shadow DOM, about 10 KB), its `data-class-enquire` buttons and the pill's place | `lambda/lead_widget.js` |
| The script line at publish, and at once when the switch changes | `lambda/app.py` `page_bytes`, `apply_leads` |
| Teacher tab and drawer switch | `web/leads_admin.js` |
| Student card | `web/leads_student.js` |
| Summaries for the new portal (off by default) | `lambda/leads_summary.py` |
| Meta lead ads: the webhook check, signatures, reading each lead, repeats | `lambda/leads_meta.py` (routes in `lambda/leads_api.py`) |
| Phone calls: the line's key, the providers' shapes, answered or missed, repeats | `lambda/leads_calls.py` (route in `lambda/leads_api.py`) |
| Client access: client records, memberships, the client routes | `lambda/lead_clients.py` |
| Leads from the chat agent: the worker's call and the leads function's checks | `lambda/leads_chat.py`, `lambda/builtin_tools.py` |
| Taps, WhatsApp codes and Coverage | `lambda/lead_taps.py` |
| A site's own form and the import | `lambda/lead_intake.py`, `lambda/storage_api.py`, `student/class_leads.py` and `.mjs`, `installer/leads-import.mjs`, `admin.mjs` |
| New leads to the workflow engine | `lambda/lead_sync.py`, `engine/flows/lead_sync.json` |
| The morning follow-up e-mail | `lambda/leads_followup.py` (template `LeadsFollowupFunction`) |
| Tests | `tests/test_leads.py`, `tests/test_leads_summary.py`, `tests/test_lead_widget.mjs`, `tests/test_leads_meta.py`, `tests/test_lead_clients.py`, `tests/test_template_leads_meta.py`, `tests/test_builtin_tools.py`, `tests/test_lead_sync.py`, `tests/test_leads_followup.py`, `tests/test_lead_taps.py`, `tests/test_lead_intake.py`, `tests/test_leads_import.mjs`, `tests/test_lead_capture.py`, `tests/test_lead_fixture.mjs`, `tests/test_leads_calls.py`, `tests/test_template_leads_calls.py` |

Routes: [API_REFERENCE.md](API_REFERENCE.md) section 10.

## Not in this phase

People merged across sites with a timeline and a warmth score, funnels (card shown, opened, sent), the daily digest e-mail, a public "delete my details" page, Hindi texts, and the integrations (Google Sheets, Meta Conversions API, webhook): phases L2 and L3 in [FUTURE.md](FUTURE.md) section 18.
