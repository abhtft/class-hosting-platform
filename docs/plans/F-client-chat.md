# F-client-chat: clients try their bot in a simple app before connecting WhatsApp or Facebook

Status: **draft for the owner's approval. Nothing is built.** Written 2026-12-24. Platform (`class-hosting-platform`) and Studio (`margdarshak-sites/Studio`).

## 1. Goal

A client installs a very small app on their phone, signs in with their e-mail, and chats with their own bot the way their customers will on WhatsApp. They use it for a few days, say what is wrong, and only then is the bot connected to WhatsApp or Facebook. The client never sees Studio or the portal.

## 2. What already exists

| Need | Already built | Gap |
|---|---|---|
| A small app for clients | `leads.<domain>` (`portal/src/client/`, served as `web/leads.html`): own role, own Google sign-in and 12 hour session, `/api/client/*` | Shows leads only; no chat; no install manifest, so it cannot be installed as an app |
| Get an answer from a bot outside WhatsApp | Site chat: the Chatwoot worker's `site` kind answers from the bot's live version, stores nothing, counts cost against the business's month (`lambda/chatwoot_api.py`) | Only for the public bubble on a website |
| Say which bot belongs where | The agent's **Show on websites** field and the `site#<slug>` link | Nothing links a bot to a person's e-mail |

So this is mostly wiring. It needs no new AWS resource, only new routes, a few DynamoDB items and two permissions.

## 3. Recommendation

**Add chat to the existing client app. Do not build a second app.** One sign-in, one thing to install, and the client who trials a bot later finds their leads in the same place.

**Map the e-mail on the bot, in Studio.** A card **Who can try this bot** next to **Show on websites**, holding up to 10 e-mail addresses. A person with no business record and no website can then try a bot.

```
Studio: add e-mail on the bot
        │
Client: install app → Google sign-in → sees the bot → chats
        │                                   │
        │                        worker answers from the live version
        │
Client: 👍 / 👎 "it should have said …" → owner fixes it in Studio (Teach)
        │
Client: "Connect to WhatsApp" → request to the owner → connected by hand, as today
```

## 4. What the client sees

- A chat screen that looks like a messaging app: their bot's name and logo, bubbles, a typing indicator, a few starter questions.
- With more than one bot: a list first, like a list of chats.
- Under each answer: 👍 and 👎. On 👎, a box "What should it have said?".
- A banner: "This is a trial. Your customers do not see this chat."
- A button **Connect to WhatsApp / Facebook**. It only sends a request; nothing connects by itself.
- A **Leads** tab only when their business has a website.

The bot needs a **live version**. Making a version live does not connect any channel, so it is safe during a trial.

## 5. Rules and limits

| Topic | Rule |
|---|---|
| Who gets in | A business member (as today) **or** an address listed on a bot. Removing the address ends access on the next request |
| What a tester reaches | Only the bots that list their address. The bot is taken from their own link record, never trusted from the request |
| Cost | A limit per person per day (default 50 messages) and the business's monthly cap, which already applies |
| Trial length | The link expires after 14 days; the owner can renew it |
| Chat history | Kept on the client's phone only. Nothing a client types is stored or logged on the platform, the same as site chat |
| Feedback | The one question and answer are stored only when the client presses 👎 and sends; the box says so. Kept 90 days |
| Test leads | A trial chat must not create real leads or real handovers. Tools that write run as a dry run, as Studio's Try does |

The last row matters: the `site` path saves leads for real. The trial path needs its own flag, and a test that proves it.

## 6. Phases

Each phase is built, smoke checked and tried on the dev stack before the next.

| Phase | Work | Done when |
|---|---|---|
| **0. Prove the base** | One real Google sign-in to the client app on dev, on a phone. It has not been tried yet | A named address sees the app on a phone |
| **1. Chat works** | Platform: agent field `testers`, `tester#<hashed e-mail>` link, sign-in accepts testers, `GET /api/client/bots`, `POST /api/client/chat` (worker kind `preview`, dry-run tools), per person limit. Studio: the card. App: a plain chat screen | On dev, an added address gets an answer on a phone; a removed one is refused; another business's bot is refused; no lead is created |
| **2. Feels like WhatsApp** | Installable app (manifest, icon), list of bots, typing indicator, starter questions, history on the phone, 👍 👎, Connect button, trial expiry | The app is on the home screen of an Android phone and an iPhone, and a 👎 reaches the owner |
| **3. Owner's view** | Studio shows per bot: who tried, how many messages, the 👎 list with "Teach the right answer" | A reported answer is fixed from that list and the client gets the new answer |
| **4. Only if a client asks** | Photos and files in answers, e-mail code sign-in for addresses without Google, history across devices | Decided after the first pilots |

Full live testing runs once after phase 3. Sign-in and access rules are tested immediately in phase 1.

## 7. Where the changes go

| Repo | Files |
|---|---|
| Platform | `lambda/chatwoot_registry.py`, `chatwoot_admin.py`, `chatwoot_api.py`, `lead_clients.py`, `portal.py`, `template.yaml` (the portal function may read `tester#*` and invoke the chat worker), `config/settings.json`, `portal/src/client/`, tests, `docs/` |
| Studio | The **Who can try this bot** card, then the feedback list |

## 8. Risks

- **Answer time.** The portal function and the HTTP API stop at 29 to 30 seconds. A slow model or a long tool call would show as an error. Phase 1 measures it on dev.
- **A trial that writes real data.** Covered by the dry-run rule and its test.
- **Google sign-in only.** A client whose address is not a Google account cannot enter until phase 4. They can make a Google account with any address.
- **Other work on the client app.** It changed several times this week (`F-lead-app`, `F-lead-views`). Start from a fresh `develop` and check the board first.

## 9. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| D1 | Extend the client app, or a separate chat app? | Extend |
| D2 | Where is the e-mail mapped? | On the bot, in Studio |
| D3 | Sign-in in the first version | Google only |
| D4 | Chat history | On the phone only |
| D5 | Trial limits | 50 messages a day, 14 days |
| D6 | Address of the app | Keep `leads.<domain>` for the first pilot, rename later |
