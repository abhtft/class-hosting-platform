# Lead analytics: one place where the teacher sees every lead from every student site (plan)

**Status:** Building · L1 built (live and tested in 2.20.0, guide [../LEADS.md](../LEADS.md)); much of L2 and L3 built as their own features in 3.1.0 (lead sources and Meta lead ads #152, lead clients and the client app #153 to #161, follow-up e-mail #157, lead sync #156, chat lead capture #164; live on prod by 25 Dec); chat and form capture CP1 to CP3 in #194, live with 3.2.0. *(Checked 2026-12-25; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: phase L1 built (not released, not tried on real AWS); guide [../LEADS.md](../LEADS.md).** The owner asked to build it behind a per-project teacher switch (2026-12-10); D1 to D3 run on the recommended answers until the owner picks. As built, the student's masked view (planned for L2) came with L1, the switch also rewrites the live pages at once (no new publish needed), and the function has no reserved concurrency (the account limit is 10; the API throttle is the wall). Written 2026-12-10 for the owner (teacher and super admin). It is an **add-on**: off by default, switched on per project by the teacher, and it changes no existing feature (the Chatwoot lead counters in `lambda/chatwoot_leads.py`, the storage connector, feedback and publishing all keep working as they are). Open choices are in section 13 with a recommended answer each. When built, the behaviour moves to `TECHNICAL_SPECIFICATION.md`, `API_REFERENCE.md` and `DECISIONS.md`, and this file becomes a design note.

## 1. The idea, and the short answer

**The owner's idea.** Every student site shows a small form a few seconds after a visitor arrives. When a visitor fills it in, the lead is recorded. The teacher sees the leads of **all** sites in one clear view, to drive lead marketing.

**Can the platform do it?** Yes, cheaply, and without the student doing any setup. Every student site is already published by the platform (`lambda/app.py` unzips into `sites/<slug>/`) and served from one CloudFront distribution, so the platform can add one small script to a site's pages at publish time when the teacher switches the feature on. A new small public endpoint receives the form, checks it, and writes the lead to its own table. The teacher gets a **Leads** tab next to **Usage**.

**Is the direction right?** Mostly. Three changes make it far more useful and far safer (section 2): capture leads from the site's **own forms**, not just a timed popup; record **where the lead came from** (campaign, page, site) so it is real marketing data; and decide **whose lead it is** before collecting anyone's phone number, because the visitor gives consent to a specific someone.

**The creative part, "convergence".** One visitor often shows interest on more than one class site (an admissions page, a demo-class page, a fees page built by different students). The teacher view links those into **one person with a timeline across sites**, scores how warm they are, and shows which sites and which campaigns actually produce people who convert. That is section 7.

## 2. What should change in the idea

| Idea as stated | Change | Why |
|---|---|---|
| A form that pops up after a few seconds | **A small corner card, not a blocking modal**, shown on the first of: 50% scroll, about 20 seconds, or exit intent on desktop; once per visitor per 7 days; never full-screen on phones. The teacher can choose the trigger per project | Popups that cover the page on a phone hurt the page in Google search ("intrusive interstitials") and annoy visitors; a timed popup at 3 to 5 seconds mostly collects junk. Timing on engagement gives fewer but real leads |
| Only the popup | **Also turn any existing form into a lead form** with one attribute (`data-lead`), and offer a "Call / WhatsApp us" button that is counted as a lead click | Students already build contact and admission forms. Today those go nowhere or to a backend each student writes. One attribute sends them to the same place |
| "Recorded in lead analytics" | Record **source** too: the site, page, referrer, UTM tags (`utm_source`, `utm_campaign` ...), Meta and Google click ids, first visit vs return | Without the source, the teacher sees a list of names, not marketing data. With it, the teacher sees which campaign and which site works |
| The teacher uses all leads for marketing | **Consent names who will contact the visitor.** If the teacher's institute will market to them, the form must say so (section 6) | The visitor agrees to be contacted by the site they are on. Using the lead for a different business without saying so is the riskiest part of the idea (India DPDP Act, GDPR for visitors in Europe) |

## 3. What already exists (checked in the repo, 2026-12-10)

| Need | Already built | Where |
|---|---|---|
| A place to add a script to every page | The publish step unzips the student's site into `sites/<slug>/` | `lambda/app.py` `publish` |
| Sites on one domain each | `<slug>.<RootDomain>`, custom domains through the multi-tenant distribution | `template.yaml` `Distribution`, `custom-domain/` |
| Who is on a project | `cred#`, `card#` items and project membership | `lambda/access.py` |
| Per-project switches, off by default | Token-item fields read by each feature; **My settings** table | `lambda/student_limits.py`, `web/limits.js` |
| Counters with caps and TTL | `counter_add(pk, delta, limit, ttl)` | `lambda/portal.py` store |
| Alerts to the teacher's e-mail | The alert SNS topic | `template.yaml` (SNS topic), `lambda/resource_requests.py` uses it |
| Leads from the chat agents | **Hashed** lead counters and intents per business (no raw phone or e-mail is ever stored) | `lambda/chatwoot_leads.py` |
| Teacher tabs and the student page | Projects, Requests, Feedback, Storage, Usage ... | `web/teacher.html`, `web/teacher.js`, `web/student.js` |
| Keyless Google Sheets access | Used for the class schedule tool | `lambda/google_sheets_auth.py` |

Note: the chat agents' lead store is deliberately anonymous. Form leads are the opposite: the whole point is a name and a phone number. They must therefore live in their **own table with their own rules** (section 5) and never mix into `ChatwootTable`.

## 4. How a site gets the form, with no student setup

```
teacher switches "Leads" on for a project (drawer)
        |
student publishes as always (portal-deploy, GitHub, Playground)
        |
publish step (app.py): for each .html file, add one line before </body>
   <script src="https://<portal>/lead.js" data-site="<slug>" defer></script>
        |
visitor opens the site -> lead.js reads the project's lead settings (cached 5 min)
   -> shows the corner card on the chosen trigger, or wires forms marked data-lead
        |
visitor submits -> POST https://<leads api>/v1/lead   (cross-origin, CORS limited to the site's own hosts)
```

- **Platform injection is the default** (decision D3). Switching it off removes the line at the next publish. A student can opt a page out with `<meta name="lead-widget" content="off">`, and can place the script by hand if they want it only on some pages.
- **The kit also gets a snippet and a helper** (`leadForm()` for React or plain JS) for students who want their own design. This is a kit change, so it waits for a release (HANDOFF rule).
- **What the card asks:** name, phone or e-mail (at least one), an optional "interested in" choice the teacher sets per project (for example Admission, Demo class, Fees), a consent line, and for an under-18 check "I am a parent or guardian, or 18 or older" (section 6). Fields are kept short: every extra field costs leads.
- **Language:** English and Hindi texts, chosen by the page's `lang` or the browser; the teacher can edit the texts.
- **Size:** `lead.js` under 8 KB, no dependencies, no cookies. It keeps a random visitor id in `localStorage` (cleared if the visitor declines) to count returns and to link a later form to earlier visits.

## 5. Where leads are stored, and who owns them

**Central, in a new `LeadsTable`** (DynamoDB, on-demand, TTL on, point-in-time recovery on), not in each student's storage connector and not in the tokens table.

| Item | Key | Holds |
|---|---|---|
| A lead | `lead#<site>#<time>#<id>` | contact fields, interest, page, source and UTM, consent text version and time, status, tags, notes, person id |
| A person (dedupe across sites) | `person#<hash>` | the normalised phone and e-mail hash, list of lead ids, first and last seen, score |
| Daily funnel counters | `agg#<site>#<yyyymmdd>` | card shown, opened, closed, submitted, spam blocked, by source (numbers only) |
| Per-site settings | on the token item (`leads` field), like other features | on/off, trigger, fields, texts, consent wording, who sees contacts |

Why central: the teacher view needs to read across all sites in one query, dedupe needs one place, deletion requests ("forget me") need one place, and a separate table keeps IAM narrow (only the leads function and the portal's leads routes may touch it).

Why its own function and API (not the portal's `/api/{proxy+}`): the endpoint is open to the whole internet. A flood of fake submissions must not slow the teacher's and students' portal. A small `LeadsFunction` behind its own HTTP API with its own throttle (for example 20 per second, burst 40) and reserved concurrency (5) contains any abuse, the same way the storage connector has its own API.

**Ownership.** The lead belongs to **whoever the consent line names** (D1). The platform only processes it. Retention default **180 days** (same as `chatwoot.leadRetentionDays`), teacher adjustable 30 to 730; after that the item expires by TTL and the daily counters stay.

## 6. Consent, privacy, and minors

This is the part that can hurt the owner if done loosely.

- **Law.** India's DPDP Act 2023 and the DPDP Rules notified in November 2025 roll out in phases; most duties of a "data fiduciary" (notice, consent, purpose limits, erasure, breach reporting) apply about 18 months after notification, so around **May 2027**. Build to them now: it costs little and the platform will still be running then. Visitors from Europe bring GDPR; the same design covers both.
- **Notice in plain words, on the card:** who collects it (the site, and the teacher's institute if D1 says so), what for ("to contact you about admissions"), how long, and a link to "delete my details". The exact text shown is stored with each lead (consent version), so the teacher can prove what the visitor agreed to.
- **No pre-ticked boxes.** The submit button is the consent for being contacted by the site; a separate, unticked box is needed for "also send me offers from <institute>" (marketing).
- **Children.** Under DPDP a child is anyone under 18, and their data needs verifiable parental consent. Admission sites are visited by school students. The card therefore asks "I am 18 or older, or a parent or guardian filling this in" and refuses without it. The platform does not try to verify age itself (that is the "verifiable" part the Rules allow a business to do by its own means); it records the declaration.
- **Students as site owners may be minors too.** That is why, by default, students see **counts and masked contacts** only, and full contact details are for the teacher (D2).
- **Erasure.** A public "delete my details" page takes a phone or e-mail, sends a one-time code, and deletes every lead and the person record for it across all sites. The teacher can also delete from the tab.
- **Logs** never hold contact details: only site, lead id, outcome code (the same rule as feedback and the chat agents).
- **No selling, no sharing outside the platform** except the integrations the teacher switches on (section 10), each named in the notice.

## 7. The teacher's view: the **Leads** tab (the convergence)

One tab, four views.

1. **Inbox.** Every lead from every site, newest first. Filters: site, date range, interest, status, tag, source or campaign, "same person on several sites". Each row: name, masked phone with a reveal click (logged), site, interest, source, age ("2 h ago"), status. One-click actions: **Call**, **WhatsApp** (opens `wa.me` with a prefilled message), **E-mail**, set status, add tag or note.
2. **People.** Leads merged into people. Phone numbers are normalised (Indian numbers to `+91XXXXXXXXXX`), e-mails lower-cased; a person is the same if the phone or the e-mail matches. Each person shows a **timeline across sites** ("visited the Demo site 3 times, filled Admission form on Fees site, chat agent marked them hot") and a **warmth score** from simple rules: number of sites, repeat visits, interest, recency, and the chat agent's existing `hot` status when the same contact is known there. The teacher can merge or split people by hand.
3. **Funnels.** Per site and for the class: card shown, opened, submitted, contacted, converted, with the rate at each step and a 30-day trend. Side by side, so the teacher sees which student's site converts best (also a teaching tool: show the class why one page beats another).
4. **Sources.** Leads and conversions by `utm_source` / `utm_campaign`, referrer and click id (Meta `fbclid`, Google `gclid`). This is where the owner's Meta Business Suite and Google ads work meets the platform: tag each campaign link with UTM, and the tab shows which ad produced real admissions, not just clicks.

Follow-up **status**: `new`, `contacted`, `qualified`, `won`, `lost`, `spam`. Marking `spam` trains nothing; it only hides the lead and counts it. **Export** CSV (filtered view; the export itself is logged). **Daily digest** e-mail through the existing alert topic: counts per site, hottest people, leads not contacted after 24 hours, and a link to the tab. The digest carries **no** contact details, because SNS e-mail is plain text to an inbox the platform does not control.

## 8. What each student sees about their own site

On the student page, a **Leads** card (only when the feature is on for that project):

- the funnel and counts for their site, the sources, the trend;
- the list of their own leads with **masked** contacts by default (`Ri*** · +91 98xxxxxx12`), interest, page, status set by the teacher;
- full contacts and the right to set status only if the teacher allows it for that project (D2), for example when the student runs the site for a real client;
- in the student's AI editor (later, kit change): an MCP tool `lead_stats` that reads counts and funnel only, so the AI can suggest page improvements from real numbers.

## 9. Spam and bot protection

Layered, cheapest first, all in P1 except the last:

1. **Honeypot** field hidden from people; filled means bot, dropped silently.
2. **Time to submit**: less than 3 seconds after the card opened is refused.
3. **Origin check**: the `Origin` header must be the site's own host (`<slug>.<RootDomain>` or its custom domain). Stops other sites posting into a class site (not a defence against scripts, which the next layers handle).
4. **Rate limits** with the existing counter pattern: per IP (5 an hour), per site (200 a day, teacher adjustable), per phone or e-mail (3 a day).
5. **Field checks**: phone shape, e-mail shape, length caps, no links in the name, a short list of obvious junk words.
6. **Duplicate folding**: the same person on the same site within 24 hours updates the existing lead instead of making a new one.
7. **API throttle and reserved concurrency** on the leads API (section 5) as the last wall.
8. **Later (P3), optional: Cloudflare Turnstile** (free, no puzzles for most people) if a site is targeted. AWS WAF CAPTCHA is left out: it costs a monthly fee per web ACL plus per-request charges, too much for a class.

## 10. Integrations (later, each switched on separately and named in the notice)

- **Google Sheets**: append new leads to a sheet the teacher names, using the keyless Google access the platform already has. Many teachers live in a sheet.
- **Meta Conversions API**: send a `Lead` event (e-mail and phone SHA-256 hashed, as Meta requires) for sites running Meta ads, so Meta optimises campaigns for real leads. Needs the teacher's dataset id and access token in SSM, and the marketing consent box.
- **Webhook**: a signed POST to a URL the teacher gives (a CRM, Zapier, n8n).
- **Chat agents**: when a lead's phone matches a contact the chat agent knows, show the chat agent's labels on the person's timeline (read only; the chat store stays hashed).
- **WhatsApp follow-up** stays click-to-chat (`wa.me`) in this plan; sending messages from the platform needs the WhatsApp Business API and approved templates and is not planned here.

## 11. Limits and cost

| Thing | Estimate for a class of 30 sites |
|---|---|
| Leads table writes | 1 per lead plus about 3 counter writes per visitor who sees the card. 1,000 card views a day per site is about 90,000 writes a day, about 3.4 USD a month on demand. Real classes will be far below this |
| Reads | The teacher tab reads by site and date; a few thousand reads a day, cents |
| Lambda | Under the free tier |
| `lead.js` | Served from the portal's CloudFront with long caching; negligible |
| E-mail digest | SNS e-mail, free tier |
| **Cap** | `leads.maxPerSiteDay` (200), `leads.maxEventsPerSiteDay` (5,000; counters stop above it and the tab says "sampled"), `leads.retentionDays` (180) in `config/settings.json` |

## 12. Phases

| Phase | What | Done when |
|---|---|---|
| **L0** | This plan; the owner answers D1 to D3 | Decisions recorded |
| **L1, capture** | `LeadsTable`, `LeadsFunction` + API, `lead.js` (card and `data-lead`), injection at publish when switched on, spam layers 1 to 7, consent text and versioning, teacher **Leads** tab: inbox, status, notes, CSV export, delete. Per-project switch in the drawer | A test site on the owner's platform shows the card, a submission appears in the tab within a second, a bot-shaped post is refused, the switch off removes the script at next publish |
| **L2, convergence** | People and dedupe, warmth score, funnels and counters, sources and UTM, the student's **Leads** card (masked), daily digest, public "delete my details" page | Two test submissions on two sites with the same phone show as one person; funnel numbers match a scripted visit run |
| **L3, reach** | Google Sheets append, Meta Conversions API, webhook, chat-agent labels on the timeline, Turnstile option, kit helper `leadForm()` and MCP `lead_stats` (kit release) | Each integration tested on a test site with the owner's own accounts |

Each phase is one PR, merged in order with CI green, and ends with HANDOFF.md laptop steps (plan, review, apply, checklist). No phase touches the chat agents' lead code, publishing for projects with the switch off, or any existing table.

## 13. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| **D1** | Whose leads are they, and who may contact the visitor? | **The site, and the teacher's institute named in the notice**, with a separate unticked box for marketing offers. The teacher sees all leads as the platform's admin. If sites are built for outside clients, that project's notice names the client instead (per-project text) |
| **D2** | What do students see about their own site's leads? | **Counts, funnel, sources and masked contacts**; the teacher can unmask per project |
| **D3** | How does the form reach a site? | **Platform adds the script at publish** when the switch is on, plus `data-lead` for existing forms; kit helper later |
| D4 | Popup trigger default | Corner card on 50% scroll or 20 s or exit intent, once per 7 days, never full-screen on phones |
| D5 | Fields | Name, phone or e-mail, interest choice, age or guardian line, consent |
| D6 | Retention | 180 days, teacher adjustable 30 to 730 |
| D7 | Storage | New `LeadsTable` and `LeadsFunction` with own API and throttle |
| D8 | Digest | Daily at 8 AM India time, counts only, through the alert topic |
| D9 | Spam | Layers 1 to 7 in L1; Turnstile only if a site is attacked |
| D10 | Visitor id | `localStorage` random id, no cookies, cleared on decline |

## 14. What changes in AWS (for the laptop plan and apply, phase L1)

- New `LeadsTable` (DynamoDB, on demand, TTL attribute `ttl`, point-in-time recovery on, KMS AWS-owned key).
- New `LeadsFunction` (Python 3.12, standard library + boto3) and `LeadsApi` (HTTP API, CORS for `https://*.<RootDomain>` and the custom domains, throttle 20/40), reserved concurrency 5. Its role: `PutItem`, `UpdateItem`, `GetItem` on `LeadsTable` only, and `GetItem` on the tokens table for the site's `leads` settings.
- Portal function: `Query`, `GetItem`, `UpdateItem`, `DeleteItem` on `LeadsTable` for the teacher and student routes; environment `LEADS_TABLE`.
- Deploy function (`app.py`): environment `LEADS_SCRIPT_URL`; no new permission (it already writes `sites/`).
- L2: one EventBridge schedule for the digest (publishes to the existing alert topic).
- Outputs: `LeadsApiUrl`.
- No change to the student sites distribution, the Chatwoot resources or any existing table.

## 15. Risks and honest notes

- **Consent is the real risk, not the code.** Using a student site's visitors for the teacher's own marketing without saying so on the form is the one thing in the idea to avoid (D1).
- **A timed popup hurts the sites** (search ranking on phones, bounce). The engagement trigger fixes most of it.
- **Injection edits the student's HTML at publish.** It is one line, only when switched on, and reversible, but a student who looks at the live page will see a script they did not write. The student page says so.
- **Fake leads will come**, especially once a site runs ads. The layers stop most; the `spam` status handles the rest.
- **Lead counts are not visits.** The funnel counts card views, not page views. True page analytics (all visitors) is a different feature and is not in this plan.
- **Masked contacts can still leak** through export. Export is teacher-only and logged.

## 16. Not in this plan

Sending WhatsApp or SMS from the platform; full page analytics (all page views, heatmaps); A/B testing of the card; a visitor login; paid lead scoring or enrichment services.
