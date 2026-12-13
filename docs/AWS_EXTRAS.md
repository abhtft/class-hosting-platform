# AWS extras for student apps (teacher-approved)

> **Status: Built** (phases R1 to R4, live since 2.20.0). This page says what is true today. The design and the reasons are in the archived plan [archive/plans/ADMIN_APPROVAL_PLAN.md](archive/plans/ADMIN_APPROVAL_PLAN.md); the routes are in [API_REFERENCE.md](API_REFERENCE.md); the live test is [learning/testing/ADMIN_APPROVAL_LIVE_TEST.md](learning/testing/ADMIN_APPROVAL_LIVE_TEST.md).

## 1. What it is

Every app starts as a **user app**: a site, an optional backend whose role can only write logs, and the platform features the teacher switches on. When a project really needs more from AWS, the student's AI editor asks for it and the teacher decides. The first approved request makes the app an **admin app**.

| Step | Who | What happens |
|---|---|---|
| 1 | Student's AI editor | `check_capabilities` (or `npm run requests`) lists what the teacher can switch on or raise, with the ranges |
| 2 | Student's AI editor | `draft_resource_request` writes `infra/requests/<file>.json` with a plain-words justification; nothing is sent |
| 3 | Student | Says yes; `submit_resource_request` sends it. One request waits at a time |
| 4 | Teacher | Gets an e-mail; in the **Requests** tab approves, adjusts, asks for changes or declines. For AWS extras the teacher approves the exact CloudFormation plan by its id |
| 5 | Platform | Runs the features' own save functions (switches and numbers) or provisions the extras in the app's own stack; the app then runs as its own bounded role `sd-<slug>-app` with `CLASS_RES_*` variables |

## 2. The extras

| Extra | What the app gets | Variable |
|---|---|---|
| `schedule` | EventBridge Scheduler calls the app's web function every N hours with `{"class_schedule": {...}}` | `CLASS_RES_SCHEDULE` |
| `queue` | One private SQS queue; messages kept for the hours the teacher approved | `CLASS_RES_QUEUE_URL` |
| `table` | One private on-demand DynamoDB table, keys `pk` and `sk` | `CLASS_RES_TABLE` |
| `bucket` | One private S3 bucket; files deleted after the days the teacher approved | `CLASS_RES_BUCKET` |
| `email` | SES sending from the one class address the teacher verified; off until that sender is set | `CLASS_RES_EMAIL_FROM` |
| `proposal` | A note to the teacher for a service not in the catalogue; nothing is created | (none) |

## 3. Money and limits

- **Caps:** each app has a monthly cap (`capabilities.appMonthlyCapUsd`, default 5 USD) and the class has one (`capabilities.classMonthlyCapUsd`, default 50 USD). See [SETTINGS.md](SETTINGS.md).
- **Warn and pause:** a warning at 80%, a pause at 100% until the new month or until the teacher raises the cap. A paused extra keeps its data; calls to it are refused (`AccessDenied`) and a paused schedule does not run.
- **Measured once a day**, at list prices without free tiers, so a fast burst can pass a cap by up to a day of use. `email` cost is not measured per app (SES's own sending quota is the limit).
- **End of a project:** extras pause at expiry and are removed 30 days later, or at once when revoked. `table` and `bucket` are kept in the account when revoked (DeletionPolicy Retain); the teacher deletes them from the terminal, and a new request for the same app fails until then because the names are fixed.
- **Teacher controls** in the Requests tab: pause, resume, revoke, change the cap, move an app back to a user app, add extras to a project directly, and a history of every change.

## 4. What it does not do

- The student is not e-mailed when a request is answered; they see it in `npm run requests` and in their AI editor.
- No editor tool can approve; approval needs the teacher's portal session.
- Never in the catalogue: EC2 or anything in a VPC, IAM users or keys, database servers (RDS), public buckets, domains, or anything without a hard cost ceiling.
