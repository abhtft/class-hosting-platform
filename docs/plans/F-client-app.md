# F-client-app: one address for everything a client gets

> **Checked 25 Dec 2026 (weekly docs run):** built in #158, #160, #161 and #172, then continued in #181 (client chat); released in 3.1.0, applied on dev. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: **approved and built on `claude/F-client-chat` (2026-12-24); local commits, not pushed or applied.** Phases 1 and 2 as below. Of phase 3, visitor messages and bot numbers are built; plan approval and teaching stay as links. Still to do: apply on dev and one real Google sign-in on a phone.

## 1. Goal

A client gets **one link, `clients.<domain>`, and one Google sign-in**. Whatever they have (leads, a bot to try, a website to review, something to approve) is there. Whatever they do not have is not shown. A new thing for clients becomes a part of this app, never a new address.

## 2. What clients use today

| Thing | Where it is | Sign-in | State |
|---|---|---|---|
| Leads, insights, team | client app, `deploy.<domain>/leads` | Google | built, on dev |
| Try the bot (text, voice) | same app | Google | built on `claude/F-client-chat`, not applied |
| Approve a bot plan | Studio link `/plan/<code>` | none, the code is the key | built |
| Teach the bot | Studio link `/?t=<code>` | none, the code is the key | built |
| Their website, and its preview | the site's own two addresses | none | built |
| Messages from their site's visitors | the portal only | clients cannot see them | built for us, not for clients |
| How the bot is doing | Studio only | clients cannot see it | built for us, not for clients |
| Answering customers in person | Chatwoot | Chatwoot's own | outside |

So the parts exist, but a client would receive four or five links with different rules. The sign-in, the roles and the lead screens of the client app are the right base: we extend it and build no second app.

Checked on 2026-12-24: `leads.`, `clients.` and `chat.` answer 403 on both dev and live, so nothing is published there. Choosing the name now breaks no address of that kind.

## 3. What the client sees

On a phone, up to four buttons at the bottom. A person with only a bot sees only the chat, with no buttons.

| Button | Holds | Shown when |
|---|---|---|
| **Home** | what needs them today: leads to call, links we sent them | they have leads or links |
| **Leads** | today's leads, insights and team screens | they are on a business |
| **Bot** | try it by text or voice; a list when there is more than one | their address is on a bot |
| **Website** | open the live site, open the preview | their business has a site |

**Links we sent them** is the piece that joins the rest: on a business we add a title and an `https` address, and it shows as a card on Home. A plan to approve, a teach session, the Chatwoot inbox, a report or a folder all fit, with no new screen for each.

## 4. Who can see what

Access stays with two lists, and one sign-in checks both on every request:

- **The business** (portal, Leads → Clients): its owner and staff see its leads, links and websites.
- **The bot** (Studio, "Who can try this bot"): only the addresses listed on that bot can chat with it. Being on the business does not open a bot, and being on a bot does not open the leads.

## 5. How we deliver a client

The portal's Clients screen becomes the one place for it:

1. Make the business: name, sites, the owner's Google address.
2. In Studio, add the addresses to each bot and make a version live.
3. Add any links (plan, teach, inbox).
4. Press **Copy invite**: a short message with the address and which Google account to use, to paste in WhatsApp. We send it ourselves.

A line per business shows what is ready: owner added, number of sites, links.

## 6. Phases

| Phase | Work | Done when |
|---|---|---|
| **1. One address** | `clients.<domain>` replaces `leads.<domain>`; `portal-publish` puts the app there by itself (today three files are published by hand); `clients`, `leads` and `chat` become reserved names; `/leads` forwards to `/clients`; the "I am a client" door goes there; bottom buttons Home, Leads, Bot | on dev, one real Google sign-in on a phone opens leads and chat at `clients.dev.<domain>` |
| **2. Delivery** | links on a business, the Website button, Copy invite and the ready line in the portal | a test client is set up from start to invite without explaining anything by hand |
| **3. After real clients ask** | bot numbers for the month, messages from the site's visitors, plan and teach inside the app instead of as links | decided one by one |

Phase 1 goes on the same branch as the bot chat, before it is pushed, so clients never learn an address that then changes. It needs no new AWS resources: `clients.<domain>` is served like every other site name.

## 7. Risks

- **The name must be ours.** The app's address is trusted by the sign-in and the API. Today any user could make a project called `leads` and hold that address; reserving the names closes this. Before that, check on dev and live that no project already has one of them.
- **Links that are keys.** A plan or teach link works for anyone who has it. In the app it is shown only to that business's people, but it can still be forwarded. Teach and plan links also expire, so an old card can lead to a page that says so.
- **Three records for one business.** The portal's business, the portal's projects and Studio's project are separate. Phases 1 and 2 do not need them joined. Bot numbers in phase 3 do: the business would then name its Studio project.

## 8. Left out

A store app, passwords or e-mail codes, payments and invoices, changing the website or the bot from the client app, and sending the invite automatically.
