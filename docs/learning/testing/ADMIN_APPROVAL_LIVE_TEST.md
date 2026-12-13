# Teacher-approved AWS extras: live test guide (after deployment)

For the owner (teacher) and whoever tests phases R1 to R4 of [../../archive/plans/ADMIN_APPROVAL_PLAN.md](../../archive/plans/ADMIN_APPROVAL_PLAN.md) on the real platform. The local suite (`node tests/run.mjs`) covers the logic against fakes; this guide checks what fakes cannot: IAM, CloudFormation, the Lambda role switch, CloudWatch numbers, SES. Run it on the owner's own platform (test students only), as the `test_claude` project, never on a class in use.

Every step says what to do, where, and what you should see. Write the result in the table at the end. Stop at the first ✗ and keep the logs (section 9).

## 0. Deploy (needs the owner's yes)

| # | Do | Expected |
|---|---|---|
| D1 | `node tests/run.mjs` on the merged `main` | `All local tests passed` |
| D2 | `node setup.mjs plan --profile default > plan.txt` (never pipe it through `head`) | The plan adds `StudentExtendedBoundary` and `StudentProvisionRole`, changes the policies and variables of `DeployFunction` and `SweeperFunction`, and replaces nothing that holds data (no table, bucket or distribution replaced) |
| D3 | The owner reads `plan.txt` and says yes to **that plan id** | – |
| D4 | `node setup.mjs apply <plan id> --profile default` | `UPDATE_COMPLETE`; the portal, kit 2.18.0 and the editor package are republished |

Set these once (PowerShell):

```powershell
$env:AWS_REGION = "us-east-1"
$STACK = "student-hosting"
$SWEEPER = aws cloudformation describe-stack-resource --stack-name $STACK --logical-resource-id SweeperFunction --query StackResourceDetail.PhysicalResourceId --output text
$PORTAL  = aws cloudformation describe-stack-resource --stack-name $STACK --logical-resource-id DeployFunction  --query StackResourceDetail.PhysicalResourceId --output text
$SLUG = "<the test project's slug>"       # e.g. the project used by test_claude
$APP  = "$STACK-app-$SLUG"                # the app's own stack
```

Running the daily job by hand (safe: it is the same job that runs at 03:00 UTC every day):

```powershell
aws lambda invoke --function-name $SWEEPER --payload '{}' sweep.json; Get-Content sweep.json
```

## 1. Before you start

| # | Check | How | Expected |
|---|---|---|---|
| P1 | Provisioning is on | Teacher page > Requests tab | A **Granted AWS extras** box with **Add an extra…**, **Set up e-mail…** and **Class cap…** |
| P2 | The test project has the backend on | Teacher page > the project's card | Backend on, a published function `sd-<slug>` |
| P3 | The kit is 2.18.0 | in `test_claude`, run any `npm run` command once (the kit updates itself), then read `kitVersion` in `platform.json` | `2.18.0` |
| P4 | Alert e-mail is set (for the 80% warning and request mails) | installer settings | an alert address is confirmed in SNS |

## 2. R1: a request for an existing feature

| # | Do | Expected |
|---|---|---|
| A1 | In the editor of `test_claude`, ask the AI: "My app needs class storage; check what I can ask for" | The AI calls `check_capabilities` and lists storage as off, with its numbers and ranges |
| A2 | Ask it to draft and send a request for storage | A file in `infra/requests/`; the AI asks "Send this request to your teacher?"; after yes: "Sent to your teacher" |
| A3 | Teacher mailbox | One e-mail "A student asks for more of the platform" with the project and "Class storage", **no student text** |
| A4 | Requests tab: **Adjust…**, lower one number, approve | The student's `npm run requests` shows `approved` with "your teacher changed it"; the project card shows storage on with the lower number; category `admin` |

## 3. R2: a queue and a schedule in the app's own stack

| # | Do | Expected |
|---|---|---|
| B1 | Ask the AI for a `queue` (retention 24 h) and a `schedule` (every 1 hour) and send it | The request waits; after a few seconds the card shows **AWS plan … on `<stack>-app-<slug>`**: Add `AWS::SQS::Queue`, `AWS::Scheduler::Schedule`, two `AWS::IAM::Role`; no "Blocked" line |
| B2 | `aws cloudformation describe-change-set --stack-name $APP --change-set-name rr-<request id>-1 --query "Changes[].ResourceChange.[Action,ResourceType]"` | The same four changes as on the card |
| B3 | **Approve…** | "Approved: AWS is creating it"; within 1 to 2 minutes the request is `approved` (reload) |
| B4 | `aws lambda get-function-configuration --function-name sd-$SLUG --query "[Role, Environment.Variables]"` | Role `…:role/sd-<slug>-app`; `CLASS_RES_QUEUE_URL` and `CLASS_RES_SCHEDULE` set; the student's own variables still there |
| B5 | `aws iam get-role --role-name sd-$SLUG-app --query Role.PermissionsBoundary` | `StudentExtendedBoundary` |
| B6 | Let the AI write backend code that sends a message to the queue on `POST /api/ping` and reads it back on `GET /api/ping`, publish, call both | The message comes back; no `AccessDenied` in `npm run logs` |
| B7 | Wait for the next full hour, then `npm run logs` | One run with the event `{"class_schedule": {"name": "every"}}` |
| B8 | On the student page (backend variables), add a variable `CLASS_RES_QUEUE_URL` | Refused: the name belongs to a granted resource |

## 4. R3: spend, pause, revoke, back to a user app

| # | Do | Expected |
|---|---|---|
| C1 | Run the daily job by hand (section 0) | `sweep.json` holds no `failed`; the **Granted AWS extras** box shows this month's spend (a few cents at most) and "measured <time>" |
| C2 | **Pause** the schedule | `aws scheduler get-schedule --name sd-$SLUG-every --query State` → `DISABLED` (after about a minute); `npm run requests` shows `PAUSED (paused by the teacher)` |
| C3 | **Pause** the queue, then call `POST /api/ping` | The app answers with its error message; `npm run logs` shows `AccessDenied` for `sqs:SendMessage`; the queue still exists (`aws sqs get-queue-url --queue-name sd-$SLUG-queue`) |
| C4 | Run the daily job | Both stay paused (a teacher's pause is never lifted by the job) |
| C5 | **Resume** both | Schedule `ENABLED`; `POST /api/ping` works again; the history lists paused and resumed with "by teacher" |
| C6 | **Set cap…** 0.5, then **Set cap…** empty | Saved, then back to "(class default)" $5; both in the history |
| C7 | **Revoke…** the queue | The queue is deleted (`get-queue-url` fails), `CLASS_RES_QUEUE_URL` is gone from the function, the schedule still runs |
| C8 | **Move back to user app…** | The function's role is the shared sandbox role again (B4 command), no `CLASS_RES_*` variable; `aws cloudformation describe-stacks --stack-name $APP` → `DELETE_COMPLETE` or "does not exist"; the card shows `user` |

Not checked live, covered by `tests/test_extras.py`: the 80% e-mail and the pause at 100% (the test app cannot spend $5 in a test), the class cap, the pause at expiry and the removal 30 days later. To see the cap path live anyway: set the class cap to $1 and a queue extra on a project, then send about 2.5 million messages; it costs about $1 and is not worth it.

## 5. R4: table, bucket, e-mail, proposals, the teacher's own extras

| # | Do | Expected |
|---|---|---|
| E1 | Requests tab > **Add an extra…** > your own test project > Database table | A request "added by you" with a plan: Add `AWS::DynamoDB::Table`, `AWS::IAM::Role`; approve it |
| E2 | `aws dynamodb describe-table --table-name sd-$SLUG-table --query "Table.[BillingModeSummary.BillingMode, SSEDescription.Status]"` | `PAY_PER_REQUEST`, `ENABLED` |
| E3 | Let the AI write and publish a backend that puts and gets an item (`pk`, `sk`) from `CLASS_RES_TABLE` | Works; `npm run logs` clean |
| E4 | Ask the AI (as the student) for a `bucket` with 7 days; approve | `aws s3api get-public-access-block --bucket <name from the card>` all `true`; `get-bucket-lifecycle-configuration` shows 7 days; a file written and read back by the backend |
| E5 | `aws s3 cp test.txt s3://<bucket>/ --endpoint-url http://s3.amazonaws.com` (plain HTTP) | Denied by the TLS-only policy |
| E6 | **Set up e-mail…** with an address that is **not** verified | Refused: "SES does not allow sending from this address yet" |
| E7 | Verify it: `aws sesv2 create-email-identity --email-identity <address>`, click the link in the mail, then **Set up e-mail…** again | Saved; the student's `check_capabilities` now lists `email` |
| E8 | Grant `email` to the test project; backend sends one mail from `CLASS_RES_EMAIL_FROM` to a verified address | The mail arrives. Sending from another address gives `AccessDenied`. (A new SES account sends only to verified addresses until AWS grants production access.) |
| E9 | Ask the AI for something not in the list ("my app needs image recognition") | It drafts a `proposal` item (service, what); the card shows it as quoted text "creates nothing"; approving it changes nothing and adds "proposal_noted" to the history |
| E10 | **Revoke…** the table | It leaves the stack, `CLASS_RES_TABLE` is gone, but `aws dynamodb describe-table --table-name sd-$SLUG-table` still works (kept on purpose) |

## 6. Security checks

| # | Do | Expected |
|---|---|---|
| S1 | `aws iam simulate-principal-policy --policy-source-arn <sd-<slug>-app role arn> --action-names s3:GetObject --resource-arns arn:aws:s3:::<the platform's sites bucket>/sites/x` | `implicitDeny` |
| S2 | Same role, `dynamodb:GetItem` on the platform's tokens table | `implicitDeny` |
| S3 | `aws iam simulate-principal-policy --policy-source-arn <StudentProvisionRole arn> --action-names dynamodb:DeleteTable s3:DeleteBucket iam:AttachRolePolicy` | all `implicitDeny` |
| S4 | Portal logs during the test: `aws logs filter-log-events --log-group-name /aws/lambda/$PORTAL --filter-pattern "AccessDenied"` | nothing |
| S5 | Sweeper logs: the same with `/aws/lambda/$SWEEPER` | nothing |

## 7. Clean up (terminal, with the owner's yes)

Kept data is never deleted by the platform. When the test is over:

```powershell
aws dynamodb delete-table --table-name sd-$SLUG-table
aws s3 rm s3://<bucket> --recursive; aws s3api delete-bucket --bucket <bucket>
aws sesv2 delete-email-identity --email-identity <address>   # only if it was made for the test
```

Then **Move back to user app…** on any test project that still has extras. A new request for a table or bucket on the same project fails until the kept one is deleted (the names are fixed per app).

## 8. Results

| Section | Result (✓ / ✗ + note) | Date | Who |
|---|---|---|---|
| 0 Deploy | | | |
| 2 R1 | | | |
| 3 R2 | | | |
| 4 R3 | | | |
| 5 R4 | | | |
| 6 Security | | | |
| 7 Clean up | | | |

## 9. When something fails

- A request stuck in `provisioning`: `aws cloudformation describe-stack-events --stack-name $APP --max-items 15`; the first `*_FAILED` line names the missing permission. A failed stack marks the request `failed` with that reason; nothing is granted.
- "The plan changed since it was shown": reload the page; a pause or another grant since the plan was made gives a new plan to look at.
- `AccessDenied` in the portal or sweeper logs: note the action and the resource; it is a template permission to add, in a new change, with its own plan and apply.
- A function not switched back on removal: the box shows "removal waiting"; the next daily run tries again; nothing is deleted while the function still uses the app role.
