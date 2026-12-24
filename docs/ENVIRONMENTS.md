# Environments: develop and dev, main and prod

> **Zone: Reference** (how the project is worked on). Agreed with the owner on 2026-12-14. The `develop` branch and the per-stack names exist; the dev stack is not installed yet (it waits for the new AWS account). The step-by-step checklists for the dev install, the account move and the weekly applies are in [DEPLOY_CHECKLISTS.md](DEPLOY_CHECKLISTS.md).

New work lands on `develop` and is tried on a **dev stack**. `main` changes only in the weekly release (and in an emergency hotfix), and only `main` is planned and applied to **prod**, on Sunday.

## 1. Branches

| Branch | What lands there | How | Applied to |
|---|---|---|---|
| `develop` (the default branch) | Every feature, fix and docs pull request | A pull request, CI green | The dev stack, any day, by the owner or an AI session on the owner's laptop (section 3) |
| `main` | The weekly release pull request from `develop`; an emergency `hotfix/<name>` | A pull request, CI green, merged with a merge commit | Prod, by the owner, on Sunday |
| `hotfix/<name>` | One urgent fix, cut from `main` | A pull request to `main`; afterwards `main` is merged back into `develop` | Prod |

- **Protection (GitHub rules):** on `main` and `develop`, a pull request is required, the CI `test` check must pass, force pushes and deletion are blocked; no approvals are required (one maintainer).
- **Versions and releases:** `develop` always carries an `X.Y.Z-dev` version. Tags and GitHub releases are made only from `main`, only on the owner's "release X"; the Release workflow refuses a tag whose commit is not on `main`.
- **Open pull requests** from before 2026-12-14 were retargeted to `develop`.

## 2. Stacks

| | Prod | Dev |
|---|---|---|
| Stack name | `student-hosting` | `student-hosting-dev` |
| Built from | `main` | `develop` |
| AWS account | the new account (from the 31 Dec 2026 move) | the same account, beside prod |
| Region | `us-east-1` | `us-east-1` |
| Addresses | `deploy.<root>`, `<student>.<root>` | `deploy.dev.<root>`, `<student>.dev.<root>`, own certificate for `*.dev.<root>` in us-east-1 |
| SSM parameters and AI secret | template defaults (`/student-deploy/...`, `openrouter`) | own names (`/student-deploy-dev/...`, `openrouter-dev`) |
| Keys | the class keys | an OpenRouter key capped at $2, its own Google sign-in client, the Playground GitHub App only when a Playground test needs it |
| Features | as the teacher chose | the same features installed; EC2 worker and Chatwoot off unless that week's test needs them |
| Student sites | the real students | test sites only, each with a name the live platform never uses (`zz-e2e` and other `zz-` names), with dev tokens; no real student data |
| Student kit | the released kit | `develop`'s kit, published as a development kit; only dev test sites sync to it |

The real domain never goes into this repository. One AWS budget (about $15 a month, e-mail alert) covers both stacks. Lambda concurrency is shared by the account: ask for the increase on day one, and run no load test on dev during class hours.

**Same account, so names matter.** The per-stack parameter and AI secret names come from one installer change ([#71](https://github.com/abhtft/class-hosting-platform/pull/71), merged 2026-12-14). Student backends (`sd-<site>` functions, queues, tables, buckets and roles) still share one name space in the account, so every dev site name starts with `zz-` and the live platform never uses that prefix. A dev site with a live site's name would overwrite the live site's backend.

**A copy of a live project on dev** (to find a bug): [COPY_TO_DEV.md](COPY_TO_DEV.md). It is always a `zz-` project and brings no customer data.

## 3. The weekly loop

1. **Monday to Saturday:** feature branches open pull requests to `develop`; CI runs; they merge.
2. **Dev apply (laptop, any day a batch is ready; the owner or an AI session, see below):** `git checkout develop && git pull`, then `node setup.mjs plan --stack student-hosting-dev --profile <new account> > plan-dev.txt`, read it, then `node setup.mjs apply <plan id> --stack student-hosting-dev --profile <new account>`, then `node setup.mjs verify --stack student-hosting-dev --profile <new account>` and the week's live checklist on dev.
3. **Sunday release pull request** from `develop` to `main`, carrying the one folded `HANDOFF.md` section ([DOC_MAINTENANCE.md](DOC_MAINTENANCE.md) section 4). It merges only if: CI is green; dev was applied from `develop` after its last merge; `verify` passes on dev; the week's live checklist is done on dev. For a full release from `develop`, run `node tools/promote.mjs` (strips `-dev` across all manifests, records the kit hash, updates `CHANGELOG.md`, opens and merges the PR to `main`, pushes the `v<version>` tag, and bumps `develop` to the next `-dev`).
4. **Prod apply (owner, Sunday):** `git checkout main && git pull`, `plan`, read, `apply <plan id>`, `verify`, one line in [DEPLOY-LOG.md](DEPLOY-LOG.md). A tag follows only on "release X".
5. **Emergency:** `hotfix/<name>` from `main`, pull request to `main`, plan and apply prod, then merge `main` into `develop`.
6. **Rollback of prod:** revert the release merge on `main`, then plan and apply the previous code. Data is not rolled back; student backends created at run time (`sd-*` functions, outside CloudFormation) are checked by hand.

**Who may apply (changed by the owner on 2026-12-24).**

- **Dev:** an AI session on the owner's laptop may run `plan`, `apply` and `verify` with `--stack student-hosting-dev`, from `develop` or from a `night-test/<date>` branch, without asking each time. It checks the account first, reads every plan, and stops to ask when a plan is Blocked, removes or replaces anything that holds data, or adds something that costs money while idle. It never runs `destroy`, `transfer` or `import`. The morning after a night run works this way: [plans/F-morning-check.md](plans/F-morning-check.md).
- **Prod:** unchanged. The plan is shown to the owner, and nothing is applied before the owner's yes.
- **Cloud sessions** have no AWS access and never run any of these.

## 4. Order of the first setup

1. `develop` from `main` (done 2026-12-14), default branch `develop` (done 2026-12-14), protection rules, open pull requests retargeted (done 2026-12-14).
2. Per-stack names in the installer ([#71](https://github.com/abhtft/class-hosting-platform/pull/71), merged 2026-12-14).
3. New account ready (profile, CloudFront verification, concurrency request); dev keys. [DEPLOY_CHECKLISTS.md](DEPLOY_CHECKLISTS.md) section 2.
4. Dev install from `develop` on `dev.<root>`, teacher login, `verify`; `zz-` test sites only. Section 3 there.
5. Rehearse the move into a separate stack `student-hosting-rehearsal` and remove it. `transfer` cannot copy into an existing stack, so the rehearsal never touches dev. Section 4 there.
6. The move on Sunday 27 Dec: first release pull request merged; `transfer` from `main`; DNS switched; keys, alerts and sign-in set again; students run `npm run trust` and publish again. Section 5 there. The old account emptied only on the owner's own typed `destroy`, by 30 Dec. Section 6 there.
7. After the move, optionally: an Actions button that deploys `develop` to dev with a role limited to the dev stack and the owner's approval in GitHub.
