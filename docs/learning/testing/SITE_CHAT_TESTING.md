# Testing: Studio chat on client sites

> **Zone: Learning.** A chat bubble on a client's site, answered by the business's Studio agent. Design: [../../SITE_CHAT.md](../../SITE_CHAT.md). Laptop steps: the archived HANDOFF section 7 (`docs/archive/handoff/2026-12-20-applied-3.0.1.md`, was section 29). It can go live only after the 31 Dec AWS move, on a stack where Chatwoot is on.

Tick the boxes as you go.

## 1. Automated tests (no AWS)

```bash
python tests/test_site_chat.py           # the rules: request cleaning, site checks, limits, the public answer
python tests/test_site_chat_api.py       # every route on fakes: CORS, refusals, limits, worker errors, no words in logs
node tests/test_chat_widget.mjs          # the bubble: opt-out, off, a conversation, the contact line, the lead form
python tests/test_chatwoot_site.py       # the agent's websites, the site links, the worker's site answer
python tests/test_site_chat_switch.py    # the teacher's switch, the script line, the security policy
node tests/test_site_chat_page.mjs       # the drawer card
python tests/test_template_site_chat.py  # the template: own API, own function, exact permissions
node tests/run.mjs                       # everything
```

All should pass.

## 2. After the apply (live)

Pick one client project with a published site (for example `basera`) and one business in Studio with an agent that has a live version and books.

| Do | You should see |
|---|---|
| Open `<SiteChatApiUrl>/v1/chat.js` in a browser | JavaScript text |
| In Studio, open the agent, **Show on websites**, add `basera`, save | Saved. The card lists `basera` |
| In the teacher portal, open the `basera` drawer | A **Studio chat** card naming the agent and its business, and an audience line |
| Switch **Studio chat** on | A toast with the number of pages updated |
| Open the site (hard refresh) | A round chat button bottom left, above the "new version" bar if it shows |
| Ask five questions the books answer | Short answers from the books |
| Ask two questions the books do not answer | The fallback line, then the lead form (or the contact line when the lead card is off) |
| Write "I want to talk to a person" | The hand-over line and the lead form |
| Send the lead form from the chat | The lead appears in the **Leads** tab with source `studio-chat` |
| Send 21 messages quickly | From the 21st, the limit line; Studio's spending does not rise for those |
| Studio **Activity** | Traces with source `site` and the site name, no question or answer text |
| Switch **Studio chat** off | The button is gone after a refresh; switching on again brings it back |
| In CloudWatch, open the site chat function's logs | Only `site_chat` lines with a site and an outcome; no visitor words |

## 3. Things that must be refused

| Do | You should see |
|---|---|
| Switch on a project whose site no agent lists | "No bot answers this site yet…" and the switch stays off |
| In Studio, a second business adds `basera` | "Another business's agent already answers the chat on basera" |
| Open `<SiteChatApiUrl>/v1/chat/config?site=basera` from another site's page (browser console `fetch`) | `{"enabled": false}` |
| A site whose live `site.json` says `audience.under18: true` | The switch is refused ("people under 18") |
| Add `<meta name="studio-chat" content="off">` to one page and publish | That page has no button; the others do |
