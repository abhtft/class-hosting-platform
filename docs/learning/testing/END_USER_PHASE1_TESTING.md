# Testing: end user plan, phase 1 (kit 2.21.0)

> **Zone: Learning.** One checklist for all of phase 1 of the end user plan. Each part is added when its pull request is built: **delete my data (EU3)** is here now; the moderation helper (EU4), the stricter security rules for sites (EU16) and feedback replies (EU7) are added by their own pull requests. Plan: the project file `plans/END_USER_PLAN.md`.

Tick the boxes as you go. Run the parts after one `apply` (owner rule: real-AWS testing is batched once per 3 to 5 features).

## 1. Automated tests (no AWS)

```bash
node tests/run.mjs                           # everything (needs Python 3 with boto3)
python tests/test_class_account.py           # delete my account: registered, scanned and lead records, Python
node tests/test_class_account.mjs            # the same, Node
python tests/test_leads.py                   # leads removed by e-mail, the "deleted on request" line
python tests/test_storage.py                 # POST /v1/visitor/forget-leads: this site only, 20 a day
```

## 2. Delete my data (EU3) on your computer (no AWS)

In a new app from the kit, `npm run dev`:

| Do | You should see |
|---|---|
| Open `/account/delete-info` without signing in | The page loads (no sign-in asked), names the owner from `site.json`, and gives the contact e-mail as a link |
| Set `audience.under18` to `true` in `site.json` and reload | One more line: a parent or guardian can ask |
| Open `/privacy` | The removal paragraph links to "how to delete your data" |
| Sign in (the pretend visitor), send Feedback and a Contact form message, then **My data** > **Delete my account** | Signed out; in `.class-storage/data/feedback` and `forms-contact` the two entries are gone, other entries stay |

## 3. Delete my data (EU3) on the live platform (after `apply`)

Needs lead analytics installed and a test site with sign-in and class storage on.

| Do | You should see |
|---|---|
| On the test site, send the get-in-touch card with your own test e-mail | The lead shows in the teacher's **Leads** tab |
| Sign in to the app with the same Google address, send one Feedback message, then **Delete my account** | Signed out; the browser's network tab shows the delete answer with `leads: 1` |
| Open the **Leads** tab again | Your test lead is gone, and a **Deleted on request** line shows the site, today's date and "1 lead(s)", with no name or e-mail |
| `npm run logs` on the test site, then the platform's storage function log | No e-mail address appears in either |
| A lead from another site with the same e-mail (if you have one) | Still there: only the site's own leads go |
