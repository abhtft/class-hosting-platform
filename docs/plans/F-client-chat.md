# F-client-chat: clients test their bot on a phone, by text or voice

> **Checked 25 Dec 2026 (weekly docs run):** built in #181 (both repos), released in 3.1.0, applied on dev on 24 Dec. Google sign-in from a phone not yet tried. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: **approved by the owner and built on 2026-12-24 (both repos), not yet applied or tested with a real Google sign-in.** How it works now: [docs/CLIENT_CHAT.md](../CLIENT_CHAT.md). Written 2026-12-24, version 2 (cut down after the owner's reply: a mobile chat with text and audio input is enough). Platform (`class-hosting-platform`) and Studio (`margdarshak-sites/Studio`).

## 1. Goal

A client opens one simple screen on their phone, signs in with their e-mail and talks to their own bot, by typing or by speaking. WhatsApp or Facebook is connected later, by hand, once they are happy.

## 2. The screen

```
┌──────────────────────────┐
│  (logo)  Sunrise Bakery  │
├──────────────────────────┤
│ Hello! How can I help?   │
│            Cake price?   │
│ A 1 kg cake is ...       │
│                          │
├──────────────────────────┤
│ [ Type a message ] 🎤  ➤ │
└──────────────────────────┘
```

- Designed for a phone first; works on a computer too.
- **Text:** type and send.
- **Voice:** tap the mic and speak in English or Hindi. The words appear in the box, the client checks them and presses send.
- A person with more than one bot picks one first. Nothing else is on the screen.
- It can be added to the phone's home screen like an app.

## 3. How it is built

| Part | How |
|---|---|
| Sign-in | The client app's Google sign-in (`/api/client/*`), which already exists |
| Which bot | A card on the bot in Studio, **Who can try this bot**: up to 10 e-mail addresses |
| The answer | The same path as the website chat: the bot's live version answers |
| Voice | The browser's own speech recognition, copied from Studio (`frontend/src/speech.ts`). No server work and no cost to us |
| The screen | A chat page in the client app (`portal/src/client/`) |

No new AWS resource is expected: new routes, a few DynamoDB items and two permissions for the portal function.

## 4. Rules that stay, even in the small version

- Only a listed address reaches a bot; removing it ends access on the next request.
- 50 messages a day per person (a setting). The business's monthly cap applies as well.
- A test chat never creates a real lead, sheet row or hand-over: tools that write run as a dry run. The website chat path runs them for real, so this needs its own flag and a test.
- The chat stays on the phone. The platform stores and logs none of it.

## 5. Steps

| Step | Done when |
|---|---|
| 1. Check the client app's Google sign-in on dev with a real account (never tried) | A named address gets in on a phone |
| 2. Platform: the address list on the bot, sign-in for listed people, the chat route with limits and dry run | Tests pass; on dev a listed address gets an answer, a removed one and another business's bot are refused, no lead appears |
| 3. The phone screen with text and mic; the Studio card | It works on an Android phone and an iPhone, in English and Hindi |

## 6. Know before building

- **Voice notes differ from WhatsApp.** Here speech becomes text before it is sent. On WhatsApp the bot does not listen to a voice note today; it only knows that one arrived. Tell clients, or plan voice-note reading as separate work.
- **The browser vendor does the listening.** Chrome sends the audio to Google and Safari to Apple.
- **iPhone home-screen mode** may not offer speech recognition. Step 3 checks it on a real phone. Where it is missing, the mic button is hidden and the keyboard's own mic still works.
- **Google accounts only** at first.

## 7. Left out on purpose

Thumbs up and down, a Connect button, trial expiry, usage view for the owner, photos and files, e-mail code sign-in, spoken replies. Add one when a client asks.
