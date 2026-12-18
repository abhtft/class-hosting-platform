# Guide 1: AWS foundations

> **Zone: Learning.** Guide 1 of the weekly learning series (written 18 Dec 2026). It explains the base layer under everything else: the account, regions, who may do what, stacks, money and moving to a new account. For each AWS service in depth, read [../AWS_LEARNINGS.md](../AWS_LEARNINGS.md) next. If this page and a reference page disagree, the reference page wins.

**In one line:** AWS is a set of rented building blocks. An *account* holds them and pays for them, a *region* is where they live, *IAM* decides who may touch them, and a *stack* is the list of blocks you asked for, written in one file.

The diagrams are PNG pictures. Under each one is the same idea as a numbered list, so the page reads fine without them. The pictures are made by [aws-foundations/make-diagrams.mjs](aws-foundations/make-diagrams.mjs) (run `node make-diagrams.mjs <folder>`).

## 1. Account, region, service

![Account, region, service](aws-foundations/01-account-region-service.png)

1. **The account** is the outer wall. It has one bill, one root sign-in, and nothing inside it can see another account unless you allow it.
2. **A region** is a group of data centres in one part of the world. This platform runs in **us-east-1** (North Virginia). Most services are *regional*: a table made in us-east-1 does not exist anywhere else.
3. **Regional services** used here: Lambda (functions), DynamoDB (tables), S3 (files), SQS and SNS (a queue and the alert topic), API Gateway, KMS (the kit signing key).
4. **Global services** are the same in every region: IAM (people and permissions), CloudFront (the edge network in front of every site), Route 53 (DNS) and Budgets. CloudFront certificates must be made in us-east-1, which is one reason the platform lives there.

**Plain idea.** Think of the account as a rented building, the region as the city it stands in, and services as the rooms. You only pay for rooms you use, and you can lock each door separately.

## 2. Who can do what (IAM)

![Who can do what](aws-foundations/02-who-can-do-what.png)

1. **The root user** is the e-mail address that opened the account. It can do anything, including close the account. Use it only to set up billing, MFA and your first admin user, then lock it away.
2. **Your IAM user** (or SSO user) is what your laptop uses. It has its own key and MFA. The laptop knows it as a *profile*, which is why every command in HANDOFF has `--profile <name>`.
3. **CloudFormation** does the building. When you run `node setup.mjs plan` and `apply`, your user asks CloudFormation to create or change the stack.
4. **Roles** are permissions with no password, worn by a service. Each platform function gets its own narrow role. Every student backend (`sd-<site>`) wears one shared role, **StudentSandboxRole**, whose permission boundary allows only writing its own logs. Teacher-approved AWS extras use **StudentProvisionRole**, which can create only `sd-*` queues, tables, buckets and bounded roles.
5. **Students have no AWS access at all.** They hold a portal token. The portal checks the token and does the AWS work for them.

**The rule behind it:** *least privilege*. Give each person or function only what its job needs, so a mistake or a stolen key can do little damage.

## 3. One template, two stacks

![One template, two stacks](aws-foundations/03-one-stack.png)

1. **template.yaml** in the repository lists every AWS part of the platform: 18 functions, 6 DynamoDB tables, the sites bucket, two CloudFront distributions, the APIs, the alarms and the roles.
2. **Plan** makes a *change set*: CloudFormation's list of what would be added, changed or removed. Nothing changes yet. You read it (`plan-dev.txt` in HANDOFF) before you go on.
3. **Apply** runs the change set. One AWS account can hold several stacks made from the same template.
4. **Two stacks:** `student-hosting` is prod (released from `main`), `student-hosting-dev` is dev (from `develop`). Each has its own names, secrets and data, so testing on dev cannot break prod.

**Why this matters:** the template is the truth. If someone clicks a change in the AWS console, the next apply may undo it. Change the template instead.

## 4. One visit, step by step

![One visit, step by step](aws-foundations/04-one-request.png)

1. **A visitor** opens a student site.
2. **CloudFront** answers on the site's address, holds the certificate and keeps a cached copy of pages.
3. **Pages** come from **S3**, where `deploy` put the built site. Most visits end here and run no code.
4. **Calls to `/api/...`** go to **API Gateway** (the `BackendApi`), with a secret header that proves they came through CloudFront.
5. **Two Lambdas:** the platform's *gateway* function runs its checks (secret, site, size, teacher switch, rate, in-flight cap, allowance) and then invokes the student's own function `sd-<site>`.
6. **Class storage** has its own API and function, which write to DynamoDB. The student's function never gets a database password.

## 5. Where the money goes

![Where the money goes](aws-foundations/05-money.png)

1. **You pay for use.** Nothing here is a server left running, so a quiet week costs very little.
2. **The four kinds of cost:** requests (Lambda runs, API calls), data sent out (CloudFront), storage (S3 files, DynamoDB rows), and a few things that cost a little every month whatever happens (the KMS signing key, about $1 a month, and the alarms).
3. **A budget plus alarms.** `setup.mjs install --budget 15` (or `alerts --budget 15`) makes an AWS Budget that e-mails at 80% and 100% of actual spend and at 100% of forecast. **A budget only warns. It never stops anything.** The platform's own caps (AI dollars per student, runs per day, storage size) are what actually stop spending.
4. **AI is billed outside AWS** (OpenRouter or Google Gemini), with a dollar cap per student that the teacher sets.

## 6. Moving to a new account

![Moving to a new account](aws-foundations/06-the-move.png)

1. **The old account ends on 31 Dec 2026.** Prod (2.20.0) still runs there. The new account gets the dev stack first, then prod on **Sunday 27 Dec**.
2. **`setup.mjs transfer`** installs the platform in the new account, copies the data and checks it.
3. **The DNS switch** points `deploy.<root>` and `*.<root>` at the new CloudFront. Until then the old platform keeps serving.
4. **Students** run `npm run trust` once (the new account has a new kit signing key), then publish again.

The full step list is [../DEPLOY_CHECKLISTS.md](../DEPLOY_CHECKLISTS.md). This guide only explains why each step exists.

## How this platform does it (real names)

| Idea | In this project |
|---|---|
| Region | us-east-1 |
| Infrastructure as code | `template.yaml`, run by `setup.mjs` (`install`, `plan`, `apply`, `upgrade`, `verify`, `status`, `alerts`, `transfer`) |
| Two environments | stacks `student-hosting` (prod, `main`) and `student-hosting-dev` (dev, `develop`), see [../ENVIRONMENTS.md](../ENVIRONMENTS.md) |
| Narrow roles | one role per platform function; `StudentSandboxRole` (logs only, with a permission boundary) for every `sd-*` function |
| Bounded self-service | `StudentProvisionRole` builds teacher-approved extras, only with `sd-*` names |
| Secrets | in SSM Parameter Store and the KMS key, never in the repository |
| Alerts | one SNS topic (`AlertsTopic`) for alarms and the budget e-mail |
| Who runs AWS | only ani, from the laptop, on Sunday. Cloud sessions never run plan or apply |

## Theory in short

- **Shared responsibility.** AWS secures the buildings, hardware and its own software ("security *of* the cloud"). You secure what you put in it: who has access, your code, your data ("security *in* the cloud").
- **Blast radius.** Split things so one failure or leak stays small: separate accounts, separate stacks, one role per function.
- **Immutable, reviewed change.** Change the template, read the plan, then apply. Never fix prod by hand in the console.
- **Defence in depth.** A request passes CloudFront, a secret header, the gateway checks and a logs-only role. Each layer covers a hole in another.
- **Cost is a design choice.** Pay-per-use services make idle cheap but traffic spikes expensive, so caps live in the code, not only in a budget.

## Questions and answers

1. **What is an AWS account, in one sentence?** A walled container of resources with one bill and one root sign-in.
2. **Why us-east-1?** CloudFront certificates must be made there, and most services arrive there first.
3. **Is IAM regional?** No, IAM is global. A user or role works in every region.
4. **Why not use the root user every day?** It can do everything, including close the account, and it cannot be limited. If it leaks, everything is lost.
5. **What is a profile?** A named set of credentials on your laptop. `--profile <name>` picks which account and user a command uses.
6. **What is a role?** A set of permissions with no password, which a service (like a Lambda) or a person *assumes* for a short time.
7. **What does a permission boundary do?** It sets the most a role can ever be allowed, even if someone later attaches a bigger policy.
8. **Why do all student functions share one role?** They need only logs. One small shared role is easy to check and cannot reach platform data.
9. **What is a stack?** All the resources made from one template, managed as one unit.
10. **What is a change set?** A preview of what an apply will change. It is what `plan` shows you.
11. **Why do prod and dev share a template?** So what you test on dev is exactly what goes to prod.
12. **If I change a table in the console, what happens?** The stack *drifts*. The next apply may undo your change or fail. Change the template instead.
13. **Does a budget stop spending?** No. It only sends e-mails. The platform's own caps stop spending.
14. **Where does most of the money go when sites are busy?** Usually CloudFront data out and Lambda runs. Cached pages are cheap.
15. **Why do students run `npm run trust` after the move?** The new account has a new KMS signing key, and the kit only accepts kits signed by the key it trusts.
16. **What keeps the old sites working during the move?** DNS. Until the records move, visitors still reach the old account.
17. **Who may run plan and apply?** Only ani, from the laptop. Cloud sessions build and test, never apply.

## Exercises

1. On your laptop, run `aws sts get-caller-identity --profile <new>`. Which user does it name? Is it root? (It should not be.)
2. Open IAM in the console and check that the root user has MFA and no access keys.
3. Run `node setup.mjs plan --stack student-hosting-dev --profile <new>` and read the change set. Find one item that is *Add* and one that is *Modify*. Do not apply unless it is Sunday's run.
4. Open `template.yaml` and find `StudentSandboxRole`. Read its boundary. What is the one thing it allows?
5. Open Billing, Budgets. Find your budget and its three alerts (80%, 100%, forecast 100%).
6. Draw diagram 4 from memory, then compare.

## References

Checked on 18 Dec 2026 through the AWS documentation search:

- Root user best practices: https://docs.aws.amazon.com/IAM/latest/UserGuide/root-user-best-practices.html
- Updating stacks with change sets: https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html
- Managing costs with AWS Budgets: https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html
- Shared responsibility, as AWS states it for Billing and Cost Management: https://docs.aws.amazon.com/cost-management/latest/userguide/security.html

To check (find the official page yourself before relying on it): the IAM guide's pages on roles and on permission boundaries, the AWS Regions and Availability Zones overview, and CloudFront's requirement for certificates in us-east-1.

In this repository: [../AWS_LEARNINGS.md](../AWS_LEARNINGS.md) (each service in depth), [../ENVIRONMENTS.md](../ENVIRONMENTS.md) (prod and dev), [../DEPLOY_CHECKLISTS.md](../DEPLOY_CHECKLISTS.md) (the move).

## Checklist for your next project

- [ ] New account: root has MFA and no access keys; daily work uses an IAM or SSO user with MFA.
- [ ] Pick one region and write down why.
- [ ] Every resource lives in a template. No console-only changes.
- [ ] A dev stack exists before prod, from the same template.
- [ ] Each function has its own narrow role; untrusted code gets a logs-only role with a boundary.
- [ ] Secrets in SSM or Secrets Manager, never in the repository.
- [ ] A budget with e-mail alerts on day one, *and* caps in the code.
- [ ] Alarms go to one topic you actually read.
- [ ] Write down how to move to another account before you need to.
