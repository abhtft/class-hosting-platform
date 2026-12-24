# Testing: the enforced security policy for student apps (EU16, kit 2.21.0)

> **Zone: Learning.** Phase 1 of the end user plan, item EU16 (`plans/END_USER_PLAN.md`). The deploy adds a `Content-Security-Policy` to every built page of an app with `site.json`, so only the app's own scripts run. Design: [../../APP_BASELINE.md](../../APP_BASELINE.md), "What the platform adds for every app". The kit part and the platform part (`lambda/leads.py`) ship in the same release (the archived HANDOFF section 7 (`docs/archive/handoff/2026-12-20-applied-3.0.1.md`, was section 28)).

Tick the boxes as you go. Part 3 needs the platform `apply` and the new kit published together.

## 1. Automated tests (no AWS)

```bash
node tests/test_security_policy.mjs          # what the policy blocks, where it is added, the opt-out
node tests/test_check_baseline.mjs           # npm run check: security-ok, security-blocked, security-off
python tests/test_leads.py                   # the lead card's address joins script-src while the card is on
node tests/test_kit_e2e.mjs                  # the starter deploys with "Security policy: added"
```

## 2. On your computer (no AWS)

In a new app from the kit:

| Do | You should see |
|---|---|
| `npm run check` | `security-ok` with a tick |
| Add `<script src="https://cdn.jsdelivr.net/npm/x"></script>` to `frontend/index.html`, then `npm run check` | A `security-blocked` warning naming `frontend/index.html` and the address; the check still passes |
| Remove it again, add `"strictSecurity": false` to `frontend/src/site.json`, `npm run check` | A `security-off` warning |
| Take the line out again, `npm run build`, open `frontend/dist/index.html` | No policy yet (it is added at deploy, not at build) |

## 3. On the live platform (after `apply` and the new kit)

| Do | You should see |
|---|---|
| Deploy a fresh app from the new kit | The deploy prints "Security policy: added to N pages" |
| Open the site, view the page source | `<meta http-equiv="Content-Security-Policy" ...>` right after the charset line |
| Use the app: sign in, save a note, send Feedback, open Help, switch light and dark, open `/account` | Everything works; the browser console shows no "Refused to load" or "Refused to execute" errors |
| A page with a picture or video from class storage | It shows and plays |
| The teacher switches the get-in-touch card on for that site | The card appears; page source shows the lead address in `script-src` |
| The teacher switches the card off | The card and the lead address are both gone from the page source |
| Add an inline `<script>` to `index.html`, deploy again | The deploy warns "The security policy was NOT added this time" and the site still works |
| A hand-made site (no `site.json`) or an app on an older kit | Published exactly as before, no policy added |
