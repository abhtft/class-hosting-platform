# Testing: moderation and the report queue (end user plan EU4, kit 2.21.0-dev)

How to check the moderation helper ([../../APP_BASELINE.md](../../APP_BASELINE.md), "Keeping posts kind") and the takedown queue for site reports. Tick the boxes as you go.

## 1. Automated tests (no AWS)

```bash
python3 tests/test_class_moderation.py      # helper, Python
node tests/test_class_moderation.mjs        # helper, Node, and the same word matches as Python
python3 tests/test_site_baseline.py         # report rows, project match, status route
node tests/test_report_page.mjs             # the teacher page's report queue
```

- [ ] All four print "ok" lines and end without an error.

## 2. A local app (no AWS)

In a new project from the kit, with `npm run dev` running:

| Step | What you should see |
|---|---|
| In `backend/app.py` set `post_collections=["comments"]` and your Google address in `owner_emails`; add a `POST /comments` route that calls `check` and saves with `save_for` | `npm run check` passes |
| Post "you idiot" | 400 "Please write this again without rude words." and nothing saved |
| Post "id10t" | Refused the same way (look-alike letters) |
| Post "because of the rain" | Saved and shown |
| Set `under_18=True` and post again as a new visitor | The post shows only to its author until approved |
| Open `/owner/moderation` | The waiting post, Approve, Hide, Block visitor and the word list |
| Approve, then post again | The second post shows at once |
| Block the visitor (confirm), then post | 403 "You can't post here..." |

- [ ] Every row behaves as shown.

## 3. Live, after the next apply

| Step | What you should see |
|---|---|
| Open a test site's footer link "Report this site" and send a report | Thank-you message |
| Teacher portal > Feedback | The report shows **Open**, the project it belongs to, and Take site offline…, Acted on, Dismiss |
| Press **Dismiss**, then **Open again** | The state changes each time and stays after a reload |
| Press **Take site offline…** and confirm | The site stops being served; the report shows **Acted on**; bringing the site online again restores it |
| Report an address no project serves | "No project here serves this address", no offline button |

- [ ] Every row behaves as shown.
