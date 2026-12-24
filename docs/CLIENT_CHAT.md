# Trying a bot in the client app

A business's own people chat with their bot on their phone, by typing or speaking, before it is connected to WhatsApp or a website.

## Using it

1. In Studio, open the agent. On **Who can try this bot** (Overview; not on departments), add the Google e-mail address of each person. At most 10 per agent. Only an owner of the project can change the list.
2. Make a version live. The test chat always answers from the live version.
The **Bot** screen also shows the last 30 days of real customer traffic for that bot as four counts (messages, answered, passed to a person, showed interest), from the monthly intent rollup: no words and no people. It appears once there is traffic.

3. The person opens the client app (`clients.<domain>`, or `deploy.<domain>/clients`), signs in with Google using that address, and chats. With more than one bot they choose from a list at the top. "Add to Home screen" in the browser makes an icon for it.

A person who has a business's leads and also a bot sees the leads screens with a **Bot** button at the bottom. A person who only has a bot sees only the chat.

## What a test chat does and does not do

- It is a dry run, like Studio's test chat: nothing is posted to Chatwoot, nobody is handed over to, **no enquiry or lead is saved**, no customer memory is written.
- The conversation is kept on the phone only and sent back with each message as history. The platform stores and logs no words. Signing out removes it from the phone.
- What it spends counts against the business's monthly cap, like a real answer.
- Each person may send `clientChat.perPersonDay` messages a day (50), across their bots.
- Removing an address, switching the agent off or archiving it takes effect on the person's next message.

## Limits to tell a client

- **Voice** uses the phone browser's own speech recognition (English or Hindi). Chrome sends the audio to Google and Safari to Apple. Where the browser has none (Firefox, some iPhone home-screen setups) the mic button is hidden; the keyboard's own mic still works.
- **WhatsApp differs:** there the bot does not listen to voice notes. Voice here is only a way to type.
- Photos and files a bot would send are not shown in the test chat.
- Sign-in needs a Google account.

## How it fits together

| Part | What it does |
|---|---|
| `lambda/chatwoot_registry.py`, `chatwoot_admin.py` | the agent's `testers` list, and one `tester#<sha256(address)>` item per address listing the agents to look at |
| `lambda/chatwoot_api.py` | worker kinds `preview_bots` and `preview`; the agent's own `testers` list decides, read on every request |
| `lambda/client_chat.py` | the portal's side: address from the session only, daily limit (`ct#` counter), invokes the worker |
| `lambda/lead_clients.py` | sign-in (business members or testers), `GET /api/client/bots`, `POST /api/client/chat` |
| `portal/src/client/BotChat.tsx`, `speech.ts` | the phone screen |

It needs both **Leads** (the client app and its sign-in) and the **chat adapter** (the bots) to be on. There are no new AWS resources: the portal function gets leave to invoke the chat worker, and the admin and worker functions to use `tester#` items.

An old `tester#` entry (left by a purged agent) gives no access: the agent's own list is what counts, and the key holds no address.

## When it does not work

| What the person sees | Cause |
|---|---|
| "This Google account is not linked to a business yet" at sign-in | the address is on no business and no agent, or it differs from the Google account used |
| Signed in, but no bot | the agent is off or archived, or the business is disabled |
| "This bot is not ready to try yet" | no version is live |
| "used its limit for the month" | the business's monthly cap |
| "The bot did not answer" | the worker failed or timed out: look for `client_chat_unavailable` in the portal function's log and `preview_` lines in the worker's |

After an upgrade, a `leads` site that was published by hand needs `web/leads.html`, `web/leads-app.js` and `web/leads-app.css` published again.
