# Testing 3.1.0 on the dev platform, before promotion

> **Zone: Learning.** Written for the dev stack applied on 2026-12-24.

`<root>` is your platform's domain. On dev the portal is `deploy.dev.<root>` and the client app is `clients.dev.<root>`.

**Part A** must pass before we promote (about 30 minutes). **Part B** is worth doing the same day. Write `OK` or `FAIL` in the last column.

## Before you start

- Two Google accounts: yours (owner) and a second one that will play the client.
- A phone.
- One test project whose name starts with `zz-`, with its lead card on and a page published.
- One bot in dev Studio with a live version.
- Hard refresh the portal and Studio once (Ctrl+Shift+R).

## Part A: must pass

### A1. Client app, bot trial (new, never tried signed in)

| # | Do | You should see | Result |
|---|---|---|---|
| 1 | Portal: **Leads → Clients**. Add a business: your `zz-` site, and the second Google address as its owner. Add one `https` link | The business is listed, with the link | |
| 2 | Press **Copy invite** and paste it somewhere | The text names the `clients.` address and the right e-mail | |
| 3 | Studio: your bot → **Overview → Who can try this bot**. Add the second address. Then make a version live | The card shows 1 person | |
| 4 | Phone, private window: open the invite address and sign in with the **second** account | Home, with your link under **For you** | |
| 5 | Press **Bot**, type a question your book answers | A correct answer | |
| 6 | Press the mic and ask by voice (Chrome on Android, Safari on iPhone) | Your words appear and the bot answers. No mic button means this browser cannot do it | |
| 7 | Portal: **Leads** | **No** new lead came from the test chat | |
| 8 | Studio: remove the second address. Send one more message on the phone | The message is refused | |
| 9 | Sign in with a third account that is on nothing | "Not linked to a business yet" | |

### A2. Client app, website and leads

| # | Do | You should see | Result |
|---|---|---|---|
| 10 | On your `zz-` site, send one enquiry with the lead card, and one message with the **Feedback** button | Both say sent | |
| 11 | Phone: **Leads** | The enquiry is there; a change of status stays after a reload | |
| 12 | Phone: **Website** | The live address opens; your feedback is under **Messages from visitors** | |
| 13 | Press **Mark as done** and reload | It stays done | |
| 14 | On a lead, type a note and wait a minute before saving | The note is still in the box | |

### A3. Project tags and token

| # | Do | You should see | Result |
|---|---|---|---|
| 15 | **Projects** → your project → **Overview → Tag and store**. Choose **Internal** | The card shows Internal; the Projects filter finds it | |
| 16 | On the same project, try to show it on the store | Not possible for Internal or Test | |
| 17 | On a `zz-` project only: **New token** | It asks first; the old token no longer works, the new one does | |

### A4. Studio

| # | Do | You should see | Result |
|---|---|---|---|
| 18 | Home | Every agent is listed with whether it is answering | |
| 19 | An agent: change one instruction, press **Publish**, make it live | The version says what changed | |
| 20 | **Test** tab: ask the question your change was about | The new behaviour | |

## Part B: same day

| # | Do | You should see | Result |
|---|---|---|---|
| 21 | Start page: **I am a client** | Google sign-in, then the client app | |
| 22 | Sign in to the portal as an admin who is not the owner, open **Leads** | No Export CSV and no delete | |
| 23 | Open **User view** from a project | That project opens | |
| 24 | Switch a feature off on a `zz-` project | It asks first and says what stops; switch it on again | |
| 25 | On a published site, type in a text box while the lead card is due to open | Your cursor stays in your box | |
| 26 | Open `deploy.dev.<root>/guide.html` and `/guide-hi.html`, last Admin slide | The client app slide, readable on the phone | |
| 27 | Studio: **Corrections → Check the books** | It lists book text that disagrees, or says none | |
| 28 | Studio: open the shared **Media** library | It loads | |

## Not testable on dev as it is set up now

| Change | Why | What to do |
|---|---|---|
| Versions of Make live and **Bring back** | Preview sites are off on dev | Test only if you plan to switch previews on |
| Meta lead ads | Off | Not needed for this release |

## If something fails

Note the step number, the time, the account used and what you saw. A screenshot helps.

| What you see on the phone | Likely cause |
|---|---|
| "This Google account is not linked to a business yet" | The address is on no business and no bot, or you chose another Google account |
| Signed in, but no bot | The agent is off or archived |
| "This bot is not ready to try yet" | No version is live |
| "The bot did not answer" | A fault on our side: send me the time |

## Before the live apply (not a dev test)

1. No live project may be named `clients`, `leads` or `chat`, unless it is the `leads` site published by hand.
2. To keep old platform logs, set `alerts.platformLogDays` to 0 first; the default keeps 90 days and deletes older lines.
