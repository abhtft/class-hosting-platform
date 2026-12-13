# Playground: one click from an approved project to a ready GitHub repo (plan)

> **Archived 2026-12-13.** Built: G1 to G4 live since 2.20.0, parked (off by default). The AWS-mode follow-up is its own plan. What is true today: [PLAYGROUND.md](../../PLAYGROUND.md), [future/PLAYGROUND_AWS_MODE_PLAN.md](../../future/PLAYGROUND_AWS_MODE_PLAN.md). Kept as the record of what was decided and why; git keeps the history.

> **Status: G1 to G4 built (not released, not tried on real GitHub or AWS).** Written 2026-12-10; the owner chose D1 (OIDC) and asked for everything as an add-on, with D2 to D9 on the recommended defaults. As built: **no kit change** was needed (the kit's `deploy.yml` is left out of Playground repos and the Playground's workflow is added, so the kit's `portal-deploy.mjs` runs unchanged with a short `mdg_` deploy token); hand-over unbinds the repo and the teacher transfers it on GitHub (an App cannot transfer repos); the work runs in the portal function, no queue. How to use it: [../PLAYGROUND.md](../../PLAYGROUND.md). It is the "next step" that `docs/archive/notes/STUDENT-SITE-BUTTON-PLAN.md` section 9 names (the portal creating the repo itself) and replaces that button plan. When built, the behaviour moves to `TECHNICAL_SPECIFICATION.md`, `API_REFERENCE.md` and `DECISIONS.md`, and this file becomes a design note.

> **Update 2026-12-12: parked.** After a live test the owner chose **token paste as the main way** and keeps the Playground built but switched off (no revert). It is switched on per project only when a student has no laptop setup or wants GitHub experience. Section 0 below explains both ways side by side.

## 0. Read this first: the token way and the Playground (tokenless) way

**Short answer: yes, in the Playground way every student needs their own GitHub account.** The teacher never shares theirs. The teacher owns the class organisation (`margdarshak-sites`) and the platform's GitHub App; each student signs in with their own free account and is invited to one private repo, with write access but not admin.

### Who needs what

| | Token way (today's main way) | Playground way (tokenless) |
|---|---|---|
| Student needs | A computer with Node, the kit folder, the token from the card | A browser and their own GitHub account (and a paid Claude plan only if they want Claude Code) |
| Teacher needs, once | Nothing extra | A GitHub org, the platform's GitHub App on it, `node admin.mjs github-setup`; the Claude GitHub App on the org if students use Claude Code |
| Where the code lives | On the student's computer (plus project sync, if they use it) | In a private GitHub repo in the class org, with full history |
| What publishes the site | The student runs `npm run deploy` | Merging into `main` on GitHub (GitHub Actions runs the deploy) |
| Long-lived secret | The `mdp_` token, saved on the student's computer | None. GitHub proves which repo is deploying, each time |
| Parties involved | 2: student's computer, platform | 3: student, GitHub, platform |
| Steps for a student, first time | Copy token, `npm run login`, paste, `npm run deploy` | Connect GitHub, Make my playground, accept invitation, open editor, merge |

### Token way

```mermaid
sequenceDiagram
    autonumber
    actor S as Student (own computer)
    participant P as Platform (portal)
    participant W as Student site
    S->>P: Sign in, open project card
    P-->>S: Card shows token mdp_...
    S->>S: npm run login, paste token (saved in the kit folder)
    S->>S: Edit code locally (any editor, any AI)
    S->>P: npm run deploy (sends files + token)
    P->>P: Check token: project active, person still on it
    P->>W: Publish
    W-->>S: Site live
```

One secret (the token) does everything. Simple, but the token sits on the student's computer: if it leaks, anyone can deploy until **New token** is pressed.

### Playground way (tokenless)

```mermaid
sequenceDiagram
    autonumber
    actor S as Student (browser)
    participant G as GitHub (class org)
    participant P as Platform (portal)
    participant W as Student site
    Note over S,P: Once per student
    S->>P: Connect GitHub
    P->>G: Sign-in with the student's OWN GitHub account
    G-->>P: Verified login (e.g. ann-gh), no token kept
    Note over S,G: Once per project
    S->>P: Make my playground
    P->>G: GitHub App: create private repo, commit the kit
    P->>P: Bind repo id to the project
    P->>G: Invite ann-gh (write access)
    S->>G: Accept the invitation
    Note over S,W: Every change
    S->>G: Edit in Codespaces / github.dev / Claude Code, merge into main
    G->>G: GitHub Actions starts the deploy
    G->>P: "I am repo #123, branch main" (GitHub-signed OIDC token, minutes long)
    P->>P: Check signature, repo bound to an active project, branch main
    P-->>G: Short deploy token mdg_ (30 minutes)
    G->>W: portal-deploy.mjs publishes
```

### The one idea that makes it "tokenless"

In the token way, the platform trusts **a secret the student holds**. In the Playground way, the platform trusts **GitHub's signature** saying "this run comes from repo #123, branch main", and it remembers that repo #123 belongs to this project. There is nothing to copy, paste, leak or rotate, but in return the student must live on GitHub (account, invitation, merge), which is why it feels heavier.

### Which to use

- **Token way** (default): students have laptops, want the shortest path, or don't want GitHub.
- **Playground**, switched on for that one project: no laptop or a locked school PC (works in a browser), the teacher wants to review code on GitHub, or the student wants a GitHub portfolio.
- Common trip-ups in the Playground way: the repo is private, so a normal Claude chat cannot open it (use Claude Code); the browser must be signed in to GitHub as the connected account; **Check my access** on the card checks and fixes access (PR #48).

## 1. The idea, and the short answer

**The owner's idea.** A student signs in, asks for a project, the teacher approves it. On the project card the student presses **Playground**. The platform creates a GitHub repo with the name the student asked for, already wired to that project, and the student starts building at once in an online AI editor (Claude Code on the web or similar). No setup on the student's side.

**Can this platform support it?** Yes. Most of the pieces exist and two of them were already proven by hand on 2026-12-08 in the `margdarshak-sites` organisation (`STUDENT-SITE-BUTTON-PLAN.md` section 3): a push to `main` publishes the site, and a Claude cloud session's merged pull request reached the live site. What is missing is the part that does it by itself: a GitHub App the portal uses, a **Playground** button, a way to know each student's GitHub account, and a safe way to connect the repo to the project.

**Is the direction right?** Yes, with three changes to the idea (section 2). The biggest: **do not put the project's token in the repo at all.** Let GitHub prove which repo is deploying (GitHub's built-in OIDC sign-in) and let the portal remember which repo belongs to which project. The repo then has no secret to leak, rotate or forget.

## 2. What should change in the idea

| Idea as stated | Change | Why |
|---|---|---|
| "The repo is created with the same token" | **No token in GitHub.** The repo is *bound* to the project; the deploy signs in with a short-lived GitHub OIDC token that names the repo, and the portal checks the binding (section 5). The old `PORTAL_TOKEN` secret path keeps working for repos students made themselves | A repo secret can be read by anyone with write access (one `echo` in a workflow), must be re-saved whenever **New token** is pressed, and writing it through GitHub's API needs libsodium encryption, which the platform's standard-library-only functions do not have. OIDC needs none of this |
| "The workload is completely removed" | **Almost removed.** The student still needs a GitHub account (one-time **Connect GitHub**), must accept a repo invitation (one click, linked from the portal), and needs an AI editor account | GitHub will not let anyone add a person to a private repo without that person's account and acceptance. These are three clicks, done once |
| "Directly start building with Claude or something else" | **Editor-neutral repo, Claude as one option.** Claude Code on the web needs a paid Claude plan per student (Pro, Max, Team or Enterprise seat). Offer GitHub Codespaces with Copilot as the free path | A class where some students have no paid Claude plan must still be able to start. The kit already carries rules for every editor (`AGENTS.md`, `CLAUDE.md`, Copilot, Cursor, Windsurf) |

Two smaller points: Playground is a **feature the teacher switches on** per project (the platform rule: everything is off per student until the teacher turns it on), and it is offered only on projects made through Google sign-in, because that is where the platform knows who the people are.

## 3. What already exists (verified in the repo, 2026-12-10)

| Need | Already built | Where |
|---|---|---|
| Student identity, project requests, teacher approval | Google sign-in, `new_site` requests, accept / modify / reject, members per project | `lambda/identity.py`, `lambda/access.py`, `docs/STUDENT_IDENTITY.md` |
| A per-person token that survives | Card token `mdp_…`, derived from the signing secret, no expiry of its own, revoked when the person leaves | `access.py` `derive_card_token()`, `card_credential()` |
| A deploy from GitHub | Workflow on push to `main`: check, build, `portal-deploy.mjs` | `starter/template/.github/workflows/deploy.yml`, `student/CICD.md` |
| A ready project layout with AI rules | The student kit, versioned and signed, served by the portal as `starter-kit.zip` | `starter/build-kit.mjs`, `web/github.js` |
| Checking a signed JWT with the standard library | RS256, key by `kid`, issuer, audience, expiry | `lambda/jwtcheck.py` (built for Cognito; GitHub OIDC needs a different key-list address) |
| Secrets read by the portal function | SSM SecureString parameters, `ssm:GetParameter` only, no `kms:` permission | `template.yaml` (`KeysParameterName`, `TeacherParameterName`, `AuthGoogleParameterName`) |
| A GitHub org for student repos, the Claude GitHub App on it | `margdarshak-sites`, `claude1` test repo | `STUDENT-SITE-BUTTON-PLAN.md` |
| Feature switches a student can ask for | `FEATURES` in `access.py`, checked by the teacher's own save functions | `access.py` |

## 4. The flow, end to end

```
student (portal)                 portal function                        GitHub (org margdarshak-sites)
----------------                 ---------------                        ------------------------------
asks for project "robot-club"
with Playground ticked  ------>  request (existing)
                                 teacher accepts  (Playground on)
Connect GitHub (once) -------->  GitHub App sign-in: verified login + id
Playground  ------------------>  1. claim the repo name                ->  POST /orgs/{org}/repos (private, empty)
                                 2. one commit of the kit              ->  tree + commit + ref (git data API)
                                 3. bind repo id -> site, store state
                                 4. invite every connected member      ->  PUT /repos/{o}/{r}/collaborators/{login} (write)
card: "Accept invitation", then
"Open in Claude Code" / "Open in Codespaces" / "Open on GitHub"
student builds in the editor --------------------------------------->  push / merge to main
                                                                        workflow: check, build, get OIDC token
                                 OIDC check: repo id bound to an  <---  portal-deploy.mjs --oidc
                                 active site, ref is main
                                 normal deploy session -> site live
```

Every step is idempotent and its result is stored on the site item, so pressing **Playground** again resumes from the step that failed and never makes a second repo (section 10).

## 5. How the repo is connected to the project (no token in GitHub)

**Recommended: GitHub OIDC binding.**

1. The deploy workflow asks GitHub for an OIDC token (`permissions: id-token: write`) with the audience set to the portal's address.
2. `portal-deploy.mjs --oidc` sends it to a new route, `POST /api/student/oidc-session`.
3. The portal checks it like `jwtcheck.py` does (RS256 only, key by `kid` from `https://token.actions.githubusercontent.com/.well-known/jwks`, issuer, audience, expiry) and then reads `repository_id`, `repository_owner_id` and `ref`.
4. It looks up `ghrepo#<repository_id>` → site id. The site must be active, Playground must still be on, the owner id must be the class org's, and `ref` must be `refs/heads/main` (setting, D7).
5. It answers with the same short deploy session a token login gives today. Everything after that is the existing deploy.

Why the numeric `repository_id` and not the name: it survives a rename, and a deleted repo's name re-created by someone else gets a new id, so the binding cannot be hijacked by re-creating a name.

What it gives: no secret in GitHub; **New token**, leaving a team, or token expiry never break the pipeline or need a GitHub change; unbinding (teacher button, project revoked, hand-over) stops deploys at once; every deploy log line names the repo and the commit.

What it costs: a kit change (`portal-deploy.mjs` gains `--oidc`, the workflow template gains the permission), so a kit version bump and a release. The existing `PORTAL_TOKEN` path stays as it is.

**Alternative (the idea as stated): write the student's card token into the repo secret `PORTAL_TOKEN`.** Works with today's kit. But GitHub's secrets API needs the value sealed with libsodium (`crypto_box_seal`), which would mean vendoring a native library into the function or writing that cryptography by hand; any repo collaborator can read the secret through a workflow; and **New token** or a member change has to rewrite it. Only worth it if a kit release must be avoided.

## 6. Where the repo is created, and with which credential

| Question | Recommended | Alternatives and why not |
|---|---|---|
| Owner of the repos | The existing org `margdarshak-sites`, kept for student repos only | The teacher's personal account: no org settings (base permissions, Actions policy, budgets), and a personal account's repos mix with the teacher's own. The student's account: GitHub does not let an app create repos in a user's account without that user installing it, and the teacher loses control of the pipeline and cleanup |
| Credential | A **GitHub App** owned by the org ("Class Playground"), installed on that org only, private key in a new SSM SecureString parameter | A fine-grained personal token: simpler, but tied to the teacher's own account, expires within a year, and every action shows as the teacher. The App gets one-hour installation tokens, its own audit name and its own rate limit |
| App permissions (repository) | Administration: write (create repo, add collaborators), Contents: write (first commit), Workflows: write (the commit contains `.github/workflows/`), Metadata: read | Secrets: write is **not** needed with OIDC |
| App permissions (account) | none; the App's user sign-in gives the student's login and id | |

Signing the App's own JWT needs RS256 *signing* in the function. The standard library has no RSA signing, but it is the same arithmetic `jwtcheck.py` already does for checking (plus a small PEM/DER reader); it is tested against the RS256 example in RFC 7515 appendix A.2. This keeps the platform's "standard library only" rule. (A native library or KMS would break that rule and the no-`kms:` rule.)

## 7. What goes into the new repo

Built from the **teacher's current kit**, the same `starter-kit.zip` the portal serves, so a new repo always matches the portal's kit version and there is no separate template repo to go stale (the button plan's risk in section 8).

| Path | Content |
|---|---|
| everything in the kit | `frontend/`, `backend/`, `AGENTS.md`, `CLAUDE.md`, `INTERVIEW.md`, `LOGO.md`, editor rule files, `tools/`, `portal-deploy.mjs`, `platform.json`, `kit-manifest.json` |
| `.github/workflows/deploy.yml` | The OIDC variant: `permissions: { contents: read, id-token: write }`, `node portal-deploy.mjs --oidc`, runs on push to `main` only |
| `.devcontainer/devcontainer.json` | Node 22 and Python 3.12, so Codespaces opens ready to `npm run dev` |
| `README.md` | Short: what this repo is, the live address, "ask your AI to read INTERVIEW.md and start", how a merge publishes |
| `SPEC.md` (seed) | The request's note from the student, as the starting brief the interview refines |

Not in the repo, ever: any token, `.env*`, the teacher's settings. The kit's own checker already refuses `mds_` and `mdp_` shapes.

How it is written: one empty private repo (`auto_init: true`), then one tree with the files' contents inline (text) or as blobs (the few PNG icons), one commit, one ref update: about 10 GitHub calls per repo.

## 8. Student access

1. **Connect GitHub** (once per student, on the student page): the GitHub App's user sign-in. The portal keeps only the GitHub login and numeric id on the account, not the user token. A typed username is not accepted: a typo would invite a stranger into a private repo.
2. On **Playground**, every member of the project who has connected GitHub is added as an **outside collaborator with `write`**. Not `admin`: they cannot change settings, make the repo public, add people, or delete it. A member who connects later is added on their next visit.
3. The card shows **Accept invitation** (link to the repo's invitation page) until GitHub reports the student is in.
4. Org settings the owner sets once (section 11): base permission *No access* (students do not see each other's repos), members cannot create repos or change visibility, Actions limited to GitHub-made and verified actions.
5. Leaving the project removes the collaborator. The binding is to the repo, not the person, so the others keep deploying.

## 9. The online editor

The repo is editor-neutral. The card offers three buttons; the teacher can hide any of them (setting).

| Editor | Cost to the student | How it connects | Notes |
|---|---|---|---|
| **Claude Code on the web** (claude.ai/code) | A paid Claude plan (Pro, Max, Team, or an Enterprise seat with Claude Code) | The Claude GitHub App on the org, **all repositories**, so new repos appear without a step. The student signs in to Claude with GitHub once | Works in branches and pull requests; the student merges on GitHub and the merge publishes (proven 2026-12-08). The `Class_site` connector gives site status inside Claude |
| **GitHub Codespaces + Copilot** | Free within GitHub's personal quota (120 core-hours a month on a Free account, about 60 hours on the smallest machine); Copilot Free, or Copilot Pro free for verified students | `https://codespaces.new/<org>/<repo>`; billed to the student unless the org opts to pay (keep it off) | The free path. `.devcontainer` makes it start ready |
| **github.dev** | Free | `https://github.dev/<org>/<repo>` | A browser editor with no terminal and no AI agent. For small edits only |

Desktop editors (VS Code, Cursor, Antigravity) still work: clone and go, as today.

## 10. Failure, retries and cleanup

The site item gets `playground: { state, step, repo_id, full_name, created_at, error }`. States: `off → creating → ready | failed → archived`.

| Step | If it fails | Retry rule |
|---|---|---|
| Claim name | Name taken in the org by a repo that is not ours | Offer `<slug>-2`, `-3` (D5); never take over an unbound repo |
| Create repo | GitHub error or rate limit | Look up the name first: a repo carrying our `ghrepo#` binding is reused |
| First commit | Partial failure | Only written while the repo has just the initial commit; otherwise skipped |
| Invite members | One person fails | Per person; the card shows who is waiting |

The work runs in the portal function within one request (about 10 to 15 calls, a few seconds); if it nears the time limit it stops at a step boundary and the card's next poll continues it. No queue or new function is needed.

**Cleanup.**
- Project revoked or expired: unbind (deploys stop) and **archive** the repo (read-only). Never deleted automatically.
- Teacher **Delete repo** button with a typed confirmation, for mistakes and test repos.
- **Hand over** (end of term, D6): transfer the repo to the student's own GitHub account, unbind, and switch the workflow back to the `PORTAL_TOKEN` path if the project lives on.
- **Erase** (the Google tab's existing button) also removes the GitHub login it stored.

## 11. Limits, cost, security

**Limits.** GitHub allows an App installation at least 5,000 calls an hour, but only 80 content-creating calls a minute and 500 an hour. At about 10 per repo, that is about 8 new repos a minute and 50 an hour across the class. The platform caps it lower: one Playground per project, at most 20 new repos an hour for the class (setting), and a polite "try again in a minute" on GitHub's 403 or 429.

**Cost.**

| Item | Cost |
|---|---|
| AWS | One SSM SecureString parameter (free standard tier) and a few more portal calls: effectively $0 |
| GitHub org on Free | $0, with $12 of Actions compute a month for private repos, about 2,000 Linux minutes. A deploy takes 2 to 3 minutes, so roughly 700 deploys a month for the whole class |
| GitHub Team via GitHub Education | $0 for a verified teacher; $18 of compute, about 3,000 minutes, plus more org controls. **Recommended for a class** |
| Overage | Set the org's Actions budget to stop at $0, so a busy month pauses deploys rather than billing |
| Public repos instead | Actions free without limit, but students' code is public. Not recommended for students by default (D4) |
| Editors | Claude: the student's own plan. Codespaces and Copilot: free tiers |

**Security and abuse.**
- The App's key can create and administer repos in the org, so the org holds student repos only, and the key lives only in SSM, read only by the portal function.
- A student with `write` can edit the workflow. With OIDC that gives them nothing beyond their own site: the binding fixes which site a repo deploys to, and only from `main`.
- A student could spend the org's Actions minutes (a long or looping workflow). The $0-stop budget caps the damage; the teacher page shows Actions use per repo (phase G4).
- Repo names come from the already-validated site name (`SLUG_RE`), so no free text reaches GitHub names.
- Every GitHub action is a log line (`{"portal": "playground_…"}`), never with a token.
- Student code is private; the teacher (org owner) can read it, like project sync today. Tell students.

## 12. Decisions for the owner

| Id | Question | Recommended default |
|---|---|---|
| **D1** | How the repo deploys: GitHub OIDC binding (no token in GitHub), or the student's token as the repo secret `PORTAL_TOKEN` | **OIDC binding** (section 5). Needs a kit release |
| D2 | Where repos live | The existing org `margdarshak-sites`, student repos only |
| D3 | Credential | A GitHub App owned by that org |
| D4 | Private or public repos | Private, with GitHub Education's free Team plan and a $0-stop Actions budget |
| D5 | Repo name | The site's name (`robot-club`); if taken in the org, `-2`, `-3`. Optional class prefix setting (for example `2027-`), empty by default |
| D6 | End of term | Archive by default; **Hand over** to the student's account on request |
| D7 | Which branch deploys | `main` only. Pull requests and other branches build and check but do not publish |
| D8 | Who switches Playground on | A feature in the request, granted by the teacher, off by default; a class-wide setting can make it on for every accepted request |
| D9 | Editors offered | Claude Code on the web, Codespaces and github.dev; the teacher can hide any |

## 13. Phases

| Phase | Work | Done when |
|---|---|---|
| G0 (owner, browser) | Create the GitHub App in the org, install it on the org, store its id and key (section 14). Apply for GitHub Education. Org settings from section 8. Claude GitHub App on **all repositories** | The App is installed; `node setup.mjs github check` (G2) answers OK |
| G1 | OIDC deploy: `portal-deploy.mjs --oidc`, `POST /api/student/oidc-session`, `ghrepo#` binding, `jwtcheck` key-list address per issuer, workflow variant. Kit bump | The hand-made `claude1` repo, bound by a teacher command, deploys with no `PORTAL_TOKEN` secret; an unbound repo and a non-`main` ref are refused |
| G2 | GitHub App client (`lambda/github_app.py`: RS256 signing, installation token, calls), SSM parameter, `setup.mjs github` to store and check it, **Connect GitHub** for students | A test student connects; the portal shows their verified login |
| G3 | **Playground**: feature flag, button, repo creation, first commit, binding, invitations, card states and editor links, teacher drawer row | From a fresh approved project, one click gives a repo that a Codespace and a Claude cloud session open, and a merge publishes |
| G4 | Lifecycle: removal, revoke → archive, Delete repo, Hand over, hourly cap, Actions use on the teacher page | Each path tested on a test repo |
| G5 | Live test on the owner's platform with `test_claude` and a second test account, once, after the owner approves the plan | Owner confirms the page is live from a phone, no laptop |

Tests for each phase follow the repo's pattern (`tests/test_playground.py`, a fake GitHub API like the other fakes), and the GitHub calls are checked once against the real API in G5, since fakes have missed a bug in nearly every feature (HANDOFF section 2).

## 14. What changes in AWS (for the laptop plan and apply)

No new function, table or bucket. One new template parameter and one permission:

- `GitHubParameterName`: an SSM **SecureString** holding `{app_id, installation_id, private_key, client_id, client_secret, org}`. Stored once by the teacher with `node setup.mjs github set` (G2), never in the repository, same pattern as `AuthGoogleParameterName`.
- The portal function's role gains that parameter in its existing `ssm:GetParameter` statement.
- One new public route (`/api/student/oidc-session`) and the student/teacher routes in the portal function, behind the existing CloudFront paths.

Laptop steps for G1 to G4, when built, go in `HANDOFF.md` with the release: `git pull`, `node setup.mjs plan --profile default`, review, `node setup.mjs apply <plan id> --profile default`, then the post-apply checks.

## 15. Not in this plan

- Giving students admin on their repos, or repos in their own accounts from day one.
- Preview deploys for pull requests (a possible later step: a second site per project).
- Paying for students' Claude plans, or any Claude API use billed to the platform.
- GitHub Classroom: it also makes one repo per student from a template, but it knows nothing about the platform's projects, approvals or deploys, so the platform would still need sections 5 and 8.
