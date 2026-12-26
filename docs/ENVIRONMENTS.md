# Environments: develop and dev, main and prod

> **Zone: Reference** (how the project is worked on). Agreed with the owner on 2026-12-14. The `develop` branch and the per-stack names exist; the dev stack is not installed yet (it waits for the new AWS account). The step-by-step checklists for the dev install, the account move and the weekly applies are in [DEPLOY_CHECKLISTS.md](DEPLOY_CHECKLISTS.md).

New work lands on `develop` and is tried on a **dev stack**. `main` changes only in the weekly release (and in an emergency hotfix), and only `main` is planned and applied to **prod**, on Sunday.

## 1. Branches

| Branch | What lands there | How | Applied to |
|---|---|---|---|
| `develop` (the default branch) | Every feature, fix and docs pull request | A pull request, CI green | The dev stack, by the owner, any day |
| `main` | The weekly release pull request from `develop`; an emergency `hotfix/<name>` | A pull request, CI green, merged with a merge commit | Prod, by the owner, on Sunday |
| `hotfix/<name>` | One urgent fix, cut from `main` | A pull request to `main`; afterwards `main` is merged back into `develop` | Prod |

- **Protection (GitHub rules):** on `main` and `develop`, a pull request is required, the CI `test` check should pass before a merge (on 2026-12-26 neither rule names it as a required check, so GitHub does not enforce it), force pushes and deletion are blocked; no approvals are required (one maintainer).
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

## 3. The release loop: each step once

Agreed with the owner on 2026-12-26, after a release in which the same work was tested and published several times.

| # | Step | Tested by | Once means |
|---|---|---|---|
| 1 | **Build** on a feature branch, open a pull request to `develop` | CI, on the pull request | One CI run per push to the pull request. No second run for the branch, the merge or `main` |
| 2 | **Merge to `develop`, apply dev** (`plan`, read, `apply`, `verify`, each with `--stack student-hosting-dev`) | `verify` | One apply for a whole batch, after its last merge |
| 3 | **The owner tests on dev** | The owner, with the feature's "How to test" | What the owner tested is not tested again by a session |
| 4 | **Compare the switches:** `node tools/compare_stacks.mjs` | | The owner decides each difference now, not after the live apply |
| 5 | **Promote:** `node tools/promote.mjs`, on the owner's "promote" or "release X" | CI, everything, on the release pull request | It merges into `main`, pushes the tag and opens the bump of `develop` |
| 6 | **Live apply** from `main`: one `plan` with the code and the switches of step 4, the owner's yes, `apply`, `verify` | `verify`, and a two-minute look that the sites answer as before | One apply |
| 7 | **The owner tests on live**, a short list | The owner | |
| 8 | **Record:** the line in [DEPLOY-LOG.md](DEPLOY-LOG.md) goes on the branch of the bump pull request of step 5; then merge it | CI, the light checks | No separate pull request for the log |

**A release carries code, never switches or data.** A feature that is on for dev stays off on live until its switch is in a live `plan`.

**How much CI runs** (`tools/ci_scope.mjs`, tested by `tests/test_release_flow.mjs`):

| Pull request | What runs |
|---|---|
| Documents only, or the version bump after a release | The light checks: links, diagrams, identifiers, version numbers and the specification's facts |
| Code, to `develop` | The full suite, the template checks, and the browser jobs whose code changed |
| Into `main` | Everything, always |
| The tag | The Release workflow runs the full suite once more before it publishes |

Several pull requests that touch the same files are merged on one branch, and that one pull request is tested. A file CI does not know counts as code.

**Rules that stay:** every live `plan` is shown to the owner and applied only after a yes; a plan that removes something, or replaces something that holds data, stops the release. A tag follows only on the owner's "promote" or "release X".

**Other cases**

- **Emergency:** `hotfix/<name>` from `main`, pull request to `main`, plan and apply prod, then merge `main` into `develop`.
- **Rollback of prod:** revert the release merge on `main`, then plan and apply the previous code. Data is not rolled back; student backends created at run time (`sd-*` functions, outside CloudFormation) are checked by hand.

## 4. Order of the first setup

1. `develop` from `main` (done 2026-12-14), default branch `develop` (done 2026-12-14), protection rules, open pull requests retargeted (done 2026-12-14).
2. Per-stack names in the installer ([#71](https://github.com/abhtft/class-hosting-platform/pull/71), merged 2026-12-14).
3. New account ready (profile, CloudFront verification, concurrency request); dev keys. [DEPLOY_CHECKLISTS.md](DEPLOY_CHECKLISTS.md) section 2.
4. Dev install from `develop` on `dev.<root>`, teacher login, `verify`; `zz-` test sites only. Section 3 there.
5. Rehearse the move into a separate stack `student-hosting-rehearsal` and remove it. `transfer` cannot copy into an existing stack, so the rehearsal never touches dev. Section 4 there.
6. The move on Sunday 27 Dec: first release pull request merged; `transfer` from `main`; DNS switched; keys, alerts and sign-in set again; students run `npm run trust` and publish again. Section 5 there. The old account emptied only on the owner's own typed `destroy`, by 30 Dec. Section 6 there.
7. After the move, optionally: an Actions button that deploys `develop` to dev with a role limited to the dev stack and the owner's approval in GitHub.
