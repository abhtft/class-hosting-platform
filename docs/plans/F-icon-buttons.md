# F-icon-buttons: compact Enquire and Feedback buttons

> **Checked 25 Dec 2026 (weekly docs run):** built in #145, released in 3.0.0, live on prod since 20 Dec. The dev check (phase 3) is not reported as done.

Status: approved and built (20 Dec 2026). The owner took every proposed default, and it goes into 3.0.0. Dev check (phase 3) is still to do.

## Request

The floating Enquire button and the Feedback button take too much room. Show a meaningful symbol only, with the name on hover.

## Today

| Button | Where | Now | Code |
|---|---|---|---|
| Enquire (lead card) | floating, bottom corner of every site with leads on | a pill with the word "Enquire" | `lambda/lead_widget.js` |
| Feedback (site) | header of kit apps | icon and word on a computer, **already icon only on a phone** | `starter/template/frontend/src/platform/SiteFeedback.tsx`, `platform.css` |
| `<InquiryCta>` and `data-class-enquire` buttons | inside page content | the site's own wording | unchanged by this plan |
| Feedback (portal) | account menu item | not a floating button | unchanged by this plan |

## Proposal

- Enquire: a round 48px button with a chat-bubble symbol. The name "Enquire" shows on hover and keyboard focus, and is the `aria-label`.
- Feedback: icon only on every screen size, with the same hover name. The symbol becomes a bubble with a pencil, so it does not look like Enquire.
- Phones have no hover. Enquire shows its word for a few seconds on a visitor's first view of a site, then shrinks to the symbol.
- Teacher settings `button` (right, left, off) and `lift` keep working. No new setting.

Trade-off: a symbol alone is noticed less than a word, so a site may get fewer enquiries. The first-view word reduces this.

## Phases

1. **Enquire button.** `lead_widget.js` and `docs/LEADS.md`. Done when `tests/test_lead_widget.mjs` and `tests/test_leads.py` pass, and a browser check at 375px and desktop shows the symbol, the hover name, focus outline and left/right placement.
2. **Feedback button.** `SiteFeedback.tsx`, `platform.css`, `docs/SITE_FEEDBACK.md`, then the recorded kit hash (`tests/kit-versions.json`). Done when `tests/test_kit.mjs` passes and a built starter app shows the symbol and hover name in English and Hindi.
3. **Dev check.** `plan`, `apply`, `portal-publish` on dev. Done when both buttons are checked on a phone and a laptop.

## Reach

- Enquire: every site with leads on, after `plan` and `apply`. No republish needed (to be confirmed in phase 1: the cache time of `/v1/lead.js`).
- Feedback: kit apps, after their next kit sync.

## Open questions

1. Which buttons: these two only, or others too?
2. Phone behaviour: the word for a few seconds on first view (proposed), or symbol only from the start?
3. Should the header Feedback button also float in a corner? Proposed: no, two floating buttons take more room.
4. In 3.0.0, or in 3.1.0 after it?
