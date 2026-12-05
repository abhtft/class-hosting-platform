# Deploy log

One line per deploy of the platform stack: date, commit, change set and result. Newest first.

| Date | Commit | Change set | Result |
|---|---|---|---|
| 2026-12-05 | `ac8db82` | `main-ac8db82` | `UPDATE_COMPLETE`. Adds sheet linking and one worker statement. Live suite 41 of 45, the same four failures as an earlier run on version 10. Link records work; the first live Google sign-in was refused (fixed on `fix/sheets-google-signin`). |
| 2026-12-05 | `90d69de` | `main-90d69de` | Applied. Adds the Google Sheets schedule tool. Live suite 42 of 45. |
