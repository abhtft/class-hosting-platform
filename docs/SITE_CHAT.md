# Studio chat on client sites

> **Zone: Reference.** A chat bubble on a client's website, answered by the business's own Studio agent. Built 2026-12-14 (the archived HANDOFF section 7 (`docs/archive/handoff/2026-12-20-applied-3.0.1.md`, was section 29)), not yet applied: it goes live only after the 31 Dec AWS move. Plan: the uploaded `STUDIO_CHAT_BUILD_GUIDE.md` (decisions D1 to D8) and the Claude Doc "Studio chat on client sites: spec" (rows S1 to S11).

## What it does

A visitor on a client's site (a project on the platform) opens a small bubble in the bottom left corner and asks a question. The business's Studio agent answers from its live version and its books, the same way it answers on WhatsApp or the Chatwoot web widget. When it cannot answer, or the visitor asks for a person, the bubble offers the site's lead form (when the project's lead card is on) or a fixed contact line.

A site shows the bubble only when **both** are true:

1. In **Studio**, the business's agent lists the site under **Show on websites** (agent field `websites`, up to 10 site names). The first business to list a site keeps it; another business gets "site taken".
2. In the **teacher portal**, the project's drawer has **Studio chat** switched on. The switch is refused when no agent lists the site, and when the site's `site.json` says `audience.under18: true`. A site with no `site.json` on the live site is treated as for adults and the drawer says "No audience information found".

The bubble starts above a menu or bar fixed to the bottom of the site, so it does not cover its buttons; the open panel may cover it.

## A number typed into the chat

Nobody watches a website chat, so the platform keeps a visitor's mobile number itself (`lambda/website_lead.py`, `website_number` in `lambda/chatwoot_api.py`), before any hand-over and without a model call. It applies to the website channel only (this bubble and Chatwoot's own web widget) and to a bot that collects leads: it, or one of its departments, has a live **Save lead** tool or hands over `warm_lead`.

| The visitor writes | What happens |
|---|---|
| a mobile number | A **Hot** lead on this site, source website chat, with the message, the page and the bot as campaign. "Our team will call you soon." The same number again updates the same person. |
| a number and "do not save it" ("save mat karo", "सेव मत करो") | Nothing is kept. The bot answers and never sees the number. |
| a number and "delete my number" | No new lead. They are asked to contact the business directly. |
| "demo chahiye", asks for a person, a complaint, distress, or the bot is stuck | "Please type your name and mobile number here, and our team will call you." If the number was already kept, it says so instead. |

- The agent's own hand-over sentence is not used on the website, because it may promise that someone will write. The sentences are in the bot's language. The model is told the same rule.
- A front desk that has not found a department yet asks for the number too on "demo chahiye", when one of its departments hands over `warm_lead`. Any other message it cannot place still gets the list of departments.
- If this site's lead card is off, the site of the bot's Save lead tool is tried. If neither collects leads, or saving fails, the visitor is told to contact the business directly, never that the number was saved.
- It works when the business's monthly limit is spent. It does not work past the visitor and site limits below: those messages never reach the bot, and the bubble offers the lead form.
- In Chatwoot the private note and the `open` status are as before.

## Switching off and opting out

Switching off removes the bubble from the live pages at once. A page can opt out with `<meta name="studio-chat" content="off">`.

## Where the code is

| Part | Files |
|---|---|
| The public chat (its own folder, its own function, imports nothing from `lambda/`) | `sitechat/site_chat.py` (rules: request cleaning, site checks, limits, the worker's event, the public answer), `sitechat/site_chat_api.py` (routes, AWS calls), `sitechat/chat_widget.js` (the bubble) |
| The answer | `lambda/chatwoot_api.py` worker kind `site` (`site()`, `page_of()`), the page block in `lambda/chatwoot_runtime.py`, `source`/`site` on the trace in `lambda/chatwoot_trace.py` |
| The agent's websites and the `site#<slug>` link | `lambda/chatwoot_registry.py` (`websites`, `site_key`), `lambda/chatwoot_admin.py` (`sites_taken`, `link_sites`, `drop_site`), `lambda/chatwoot_archive.py` (purge removes links) |
| The teacher's switch, the script line, the security policy | `lambda/site_chat_switch.py`, the route in `lambda/portal.py`, `apply_site_chat` and `page_bytes` in `lambda/app.py`, `web/site_chat.js` |
| AWS | `SiteChatApi`, `SiteChatFunction` in `template.yaml`; output `SiteChatApiUrl` |
| Studio | the **Show on websites** card on the agent page (`margdarshak-sites/Studio`) |

## Public API (`SiteChatApiUrl`)

| Route | What it does |
|---|---|
| `GET /v1/chat.js` | The bubble's script. The page loads it with `data-site="<slug>"`. |
| `GET /v1/chat/config?site=<slug>` | `{enabled, title, greeting, lead_form, lines}`, or `{enabled: false}` for an unknown site, a wrong origin, a switch that is off, a project that is not active or a site with no agent. |
| `POST /v1/chat` | Body (text/plain JSON) `{site, text, history, page: {url, title}}`. Answer `{reply, route, lead?}`. `lead: true` means "show the lead form or the contact line". |

The origin must be one of the project's own addresses (the same check as the lead card). The page's path (200 characters, no query) and title (120) reach the agent as fenced data, never as instructions.

## Limits (settings registry, group `siteChat`)

| Setting | Default | What happens |
|---|---|---|
| `siteChat.perVisitorHour` | 20 | Messages per visitor (a salted hash of the address, never the address) per hour; then the limit line and the lead form, and no model call |
| `siteChat.perSiteDay` | 300 | Messages per site per day, the same way |
| `siteChat.maxChars` | 1000 | Longest message |
| `siteChat.historyTurns` | 6 | Earlier turns the bubble sends back from the visitor's tab |

The agent's month cap still applies: at the cap the visitor gets the contact line.

## Privacy

- **Nothing a visitor writes is stored or logged, except a mobile number they type** (above): the lead keeps the number, the name and that one message, like a form, for `leads.retentionDays`. The conversation lives in the visitor's tab (`sessionStorage`, gone when the tab closes). The worker posts nothing to Chatwoot for these messages, writes no message item and no memory. Logs carry the site and an outcome code only.
- **Traces** keep ids, route, version, tokens and cost, with `source: site` and the site name; the question and the answer are left out.
- **Under 18:** a site whose `site.json` says `audience.under18: true` cannot be switched on. Note: the kit keeps `site.json` inside the app's bundle, so today most live sites have none and are treated as for adults. Publishing the audience on the live site is a kit change for later.
- **No key in the page.** The bubble only knows the site name; the business and agent are found on the server.

## Permissions (exactly)

- `SiteChatFunction`: GetItem on the tokens table; GetItem on the Chatwoot table for `site#*`; UpdateItem for `chatrate#*` and `chatday#*` (expiring counters); InvokeFunction on the Chatwoot worker.
- Portal (`DeployFunction`): GetItem on the Chatwoot table for `site#*` only, when Chatwoot is installed.
- Chatwoot admin function: GetItem, PutItem and DeleteItem gain `site#*`. Purge function: GetItem and DeleteItem gain `site#*`.

## Tests

`tests/test_site_chat.py`, `tests/test_site_chat_api.py`, `tests/test_chat_widget.mjs`, `tests/test_chatwoot_site.py`, `tests/test_website_lead.py`, `tests/test_site_chat_switch.py`, `tests/test_site_chat_page.mjs`, `tests/test_template_site_chat.py`. Live checklist: [learning/testing/SITE_CHAT_TESTING.md](learning/testing/SITE_CHAT_TESTING.md).
