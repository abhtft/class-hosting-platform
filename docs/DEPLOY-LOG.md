# Deploy log

One line per deploy of the platform stack: date, commit, change set and result. Newest first.

| Date | Commit | Change set | Result |
|---|---|---|---|
| 2026-12-05 | `ac87153` (not pushed) | `main-ac87153` | `UPDATE_COMPLETE` (21:03 IST). Business tool library, generic `sheet_lookup`, durable daily cap, T3 revision checks, plus Studio projects/2.15.0 template delta (`92` Modify, `0` adds/removes, `0` True replacements). Checkov `35` passed, `sam validate --lint` `0` errors. Live suite `41 of 45` (`office-hours`, `q38`, `q40`, `q43`; `q41` flaky). Studio deployed after it to `https://studio.margdarshakss.com/` (commit `3a833a9`, rev `27`, `/api/health` 200). |
| 2026-12-05 | `e88c4a7` (not pushed) | `main-e88c4a7` | `UPDATE_COMPLETE` (18:45 IST). Code only (38 Modify, nothing added, removed or replaced; only `chatwoot_registry.py` differs): an empty inbox list serves every inbox of the account. Packaged with `sam package`; the template is the previous packaged one with the new code address. Checkov 35 passed, cfn-lint clean. Live suite 42 of 45 (`office-hours`, `q38`, `q43`, as before; 3 flaky). Studio published after it (commit `1887127`). Not tested with a real message from a new inbox. |
| 2026-12-05 | `e633f03` (pushed) | `main-e633f03` | `UPDATE_COMPLETE` (17:09 IST). Code only (38 Modify, nothing added, removed or replaced): the class schedule sheet wiring for Studio. Live suite 42 of 45 (`office-hours`, `q38`, `q43`), none flaky; no worker errors. The Studio screens are not deployed yet. |
| 2026-12-05 | `568a895` (pushed) | `main-568a895` | `UPDATE_COMPLETE`. Code only: sheets are read from the Sheets API v4 address. Live suite 41 of 45 with the same four failing cases, none flaky. A live read of a shared test sheet works. |
| 2026-12-05 | `8c05a71` (pushed) | `main-8c05a71` | `UPDATE_COMPLETE`. Code only: the Google sheet sign-in proof. Live suite 41 of 45 with the same four failing cases. Google still refuses the sign-in (`sts_exchange`, `invalid_request`); next suspect is the provider's `google.subject` mapping (the worker's ARN is longer than 127 bytes). |
| 2026-12-05 | `ac8db82` | `main-ac8db82` | `UPDATE_COMPLETE`. Adds sheet linking and one worker statement. Live suite 41 of 45, the same four failures as an earlier run on version 10. Link records work; the first live Google sign-in was refused (fixed on `fix/sheets-google-signin`). |
| 2026-12-05 | `90d69de` | `main-90d69de` | Applied. Adds the Google Sheets schedule tool. Live suite 42 of 45. |
