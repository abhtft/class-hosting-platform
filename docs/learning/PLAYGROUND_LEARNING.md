# Learning guide: the Playground, GitHub Apps and keyless deploys

> **What this is.** A study guide written 2026-12-12 at the owner's request, to learn the architecture behind the Playground: why a GitHub App was created, how every connection works (theory and the real calls), what went wrong on the way, and the final conclusion including the planned AWS mode. It explains what is already in the code; it changes nothing. The general guide is [LEARNING.md](LEARNING.md); the user guide is [../PLAYGROUND.md](../PLAYGROUND.md); the design is [../archive/plans/PLAYGROUND_PLAN.md](../archive/plans/PLAYGROUND_PLAN.md) and [../future/PLAYGROUND_AWS_MODE_PLAN.md](../future/PLAYGROUND_AWS_MODE_PLAN.md).
>
> **Status line.** GitHub mode is merged on `main` (PRs #21, #33, #48) and has been switched on and used on the owner's platform (repo `margdarshak-sites/repo2`). AWS mode is a plan only (PR #36).

## Contents

1. The problem in one picture
2. Theory: the five ways software can act on GitHub
3. Theory: why a GitHub App, and what its three kinds of token are
4. Theory: OAuth sign-in ("Connect GitHub") and the `state` value
5. Theory: OIDC, or how a workflow proves who it is without a secret
6. Practice: the one-time setup, step by step
7. Practice: the four runtime flows, with the real GitHub calls
8. Where every secret lives (trust boundaries)
9. What went wrong, and the lesson from each
10. GitHub mode vs AWS mode: the final conclusion
11. Hands-on exercises
12. Glossary and self-check questions

---

## 1. The problem in one picture

Four parties have to trust each other, and none of them should hold a long-lived password of another:

```
   Student (browser)          Class platform (AWS)                GitHub (org margdarshak-sites)
   -----------------          --------------------                ------------------------------
   signed in with Google ---> portal function (Lambda)  --App-->  creates repo, commits kit, invites
   "Connect GitHub"  -------> learns GitHub login + id  <-OAuth-  github.com/login/oauth
   edits in Claude Code / Codespaces -------------------------->  push / merge to main
                              /api/student/github-deploy <-OIDC-  GitHub Actions workflow
                              gives a 30-min mdg_ token  ------>  runs portal-deploy.mjs
                              site goes live (S3 + CloudFront)
```

The questions the design had to answer:

| Question | Answer used |
|---|---|
| Who creates repos in the org? | A **GitHub App** owned by the org (section 3) |
| How does the platform know a student's GitHub account? | **OAuth** sign-in through that same App, keeping only login + numeric id (section 4) |
| How does a repo prove to the platform it may publish site X? | **GitHub Actions OIDC** token + a stored binding `repo id -> site` (section 5) |
| What does the workflow use to publish? | A **30-minute deploy token** `mdg_...` traded for the OIDC token; the normal `portal-deploy.mjs` runs unchanged |

## 2. Theory: the five ways software can act on GitHub

| Identity | What it is | Lifetime | Acts as | Good for | Why not used for the Playground |
|---|---|---|---|---|---|
| **Personal access token (classic)** | A password-like string for a person | Up to never-expiring | That person, with broad scopes | Quick scripts | Tied to the teacher's own account; one leak = everything the teacher can do |
| **Fine-grained personal token** | A person's token limited to some repos and permissions | At most 1 year | That person | Scripts on known repos | Still the teacher's identity; expires; cannot cover repos that do not exist yet in a clean way |
| **OAuth App** | An older kind of "Sign in with GitHub" app | User tokens, no expiry by default | The signed-in user | Sign-in only | Cannot act on its own; would need each student's token to make repos |
| **GitHub App** | A first-class actor installed on an org, with exact permissions | App JWT 10 min, installation token 1 hour | **Itself** ("Class Playground[bot]") | Automation in an org | **Used** |
| **`GITHUB_TOKEN` / OIDC inside Actions** | Identity GitHub gives each workflow run | The run | That repo's run | Proving "I am repo R, branch main, run N" | **Used for deploys** (section 5) |

**Rule of thumb you can reuse:** a person's token for a person's work; a GitHub App for a product's automation; OIDC for a workflow talking to a cloud.

## 3. Theory: why a GitHub App, and its three kinds of token

**Reasons it was created (PLAYGROUND_PLAN section 6):**

1. It acts as itself, so GitHub's audit log shows "Class Playground", not the teacher.
2. Its permissions are exact: Administration RW (create repos, add collaborators), Contents RW (first commit), Workflows RW (the commit contains `.github/workflows/`), Metadata R. Nothing else, no account permissions, no Secrets permission (OIDC removed the need).
3. It has its own rate limit (at least 5,000 calls an hour per installation), separate from any person.
4. Its tokens are short-lived by design. A leaked installation token dies within an hour.
5. One App does two jobs: automation (installation token) **and** "Connect GitHub" for students (OAuth user sign-in), so there is only one thing to set up.

**The three tokens, and how one leads to the next:**

```
private key (.pem, kept in AWS SSM)
   │  sign RS256
   ▼
App JWT  (iss = client id, iat = now-60s, exp ≤ 10 min)       lambda/github_app.py app_jwt()
   │  POST /app/installations/{id}/access_tokens
   ▼
Installation token (1 hour, the org's permissions)           installation_token(), cached in memory, renewed 5 min early
   │  used for: POST /orgs/{org}/repos, git data API, PUT collaborators, PATCH archive ...

client id + client secret + a student's one-time code
   │  POST github.com/login/oauth/access_token
   ▼
User-to-server token (the student)                           user_from_code(): used ONCE for GET /user, then forgotten
```

**A detail worth learning:** Python's standard library has no RSA signing, and the platform's rule is "standard library only" in its functions. So `github_app.py` reads the PEM/DER key itself and does the RSA maths (`pow(m, d, n)`, with blinding), checked against openssl in the tests. That avoided adding a native library or AWS KMS (which would have broken the "no `kms:` permission" rule).

## 4. Theory: OAuth sign-in ("Connect GitHub") and the `state` value

Why it exists: GitHub will only add a **real, existing account** to a private repo, and the student must accept. A typed username is unsafe (a typo invites a stranger into a private repo). So the student proves their account by signing in.

The flow (standard OAuth 2.0 "authorization code" flow):

1. Student presses **Connect GitHub**. The portal makes a random `state`, stores `ghstate#<state> -> student` for 10 minutes, and sends the browser to `github.com/login/oauth/authorize?client_id=...&redirect_uri=<portal>/github.html&state=...`.
2. Student approves on GitHub. GitHub sends the browser back to `/github.html?code=...&state=...`.
3. The page posts `code` and `state` to the portal. The portal deletes the `state` record (one use only) and checks it belongs to the same signed-in student. **This blocks CSRF**: an attacker cannot make your browser finish *their* sign-in.
4. The portal trades `code` + client secret for a user token, calls `GET /user` once, stores only `github_login` and `github_id`, and **throws the token away**. Nothing to leak later.
5. One GitHub account can belong to only one student (409 otherwise).

Why keep the numeric id and not just the login: logins can be renamed; ids never change.

## 5. Theory: OIDC, or how a workflow proves who it is without a secret

**The old way (proven 2026-12-08):** put the student's token in the repo secret `PORTAL_TOKEN`. It works, but:

- anyone with write access can print it with one workflow line;
- writing a secret through GitHub's API needs libsodium sealing (`crypto_box_seal`), not in the standard library;
- every **New token** or member change means rewriting the secret.

**The new way (owner decision D1, 2026-12-10): OpenID Connect federation.**

- GitHub runs an identity provider at `https://token.actions.githubusercontent.com`. A workflow with `permissions: id-token: write` can ask it for a signed **JWT** naming exactly who is running: `repository`, `repository_id`, `repository_owner`, `ref` (branch), `sha`, `run_id`, and an `aud` (audience) the workflow chooses.
- Anyone can check that JWT with GitHub's public keys (`/.well-known/jwks`). No shared secret exists at all.

What our portal checks in `POST /api/student/github-deploy` (`lambda/playground.py` `deploy_token`):

| Check | Why |
|---|---|
| Signature with GitHub's key (RS256, key by `kid`) | It really came from GitHub |
| `iss` = GitHub's issuer, `aud` = **this portal's address**, not expired | A token made for another service cannot be replayed here |
| `repository_owner` = the class org | A repo outside the org is refused |
| `repository_id` is bound (`ghrepo#<id>` -> site) | Only playground repos publish, and only to their own site. The id survives renames; a deleted-and-recreated name gets a new id, so it cannot be hijacked |
| `ref` = `refs/heads/main` | Branches and pull requests never publish |
| Site active, Playground on, state `ready` | The teacher's switch stops deploys at once |

If all pass, the portal answers with `mdg_<random>`, valid 30 minutes, stores only its hash, and the workflow runs the normal `portal-deploy.mjs`. **Every request of that session re-checks the binding** (`deploy_ok`), so archiving or switching off stops even a deploy already running.

**Same idea elsewhere (useful for your AWS learning):** AWS IAM can trust GitHub's OIDC directly (an IAM role with a `token.actions.githubusercontent.com` identity provider and a `sub` condition like `repo:org/repo:ref:refs/heads/main`). We did not do that because students must never get AWS credentials; they only get a deploy session in our own portal. Google Cloud's equivalent is Workload Identity Federation.

## 6. Practice: the one-time setup, step by step

(Owner's steps; full text in [../PLAYGROUND.md](../PLAYGROUND.md) "Set it up".)

| # | Where | What | Why |
|---|---|---|---|
| 1 | GitHub org settings | Base permission **No permission**; members cannot create, change visibility or delete repos | Students see only their own repos |
| 2 | Org Actions settings | Only GitHub-made and verified actions; budget **stop at $0** | Limits supply-chain risk and surprise bills |
| 3 | Org, Developer settings, GitHub Apps, New | Name, homepage, **callback** `<portal>/github.html`, webhook **off**, permissions from section 3, "Only on this account" | Webhook off: the platform needs no events, so no public endpoint to defend |
| 4 | The App page | Note App ID and Client ID; make a client secret; download the private key `.pem` | The three secrets of section 3 |
| 5 | Install App | On the org, **All repositories** | It must cover repos that do not exist yet |
| 6 | Laptop | `node admin.mjs github-setup <org> <app-id> <client-id> key.pem` (secret asked hidden), then `node admin.mjs github-check` | Writes one SSM SecureString `/student-deploy/github-app`; nothing on a command line or in git |
| 7 | AWS (plan, review, apply) | Template parameter `GitHubParameterName`, env `GITHUB_PARAM`, one `ssm:GetParameter` resource | The portal function can read only that parameter |
| 8 | github.com/apps/claude | Install the **Claude GitHub App** on the org, All repositories | Without it a playground repo never shows in claude.ai/code (lesson in section 9) |

## 7. Practice: the four runtime flows, with the real GitHub calls

### 7.1 Connect GitHub (section 4)
`GET authorize` → `POST /login/oauth/access_token` → `GET /user`. Stored: `github_login`, `github_id`.

### 7.2 Make my playground (`create()` in `lambda/playground.py`)
Each step stores its result on the project, so **Try again** resumes and never makes a second repo; a lock stops two presses at once; at most 20 new repos an hour.

| Step | Call | Notes |
|---|---|---|
| Find a name | `GET /repos/{org}/{slug}` | 404 = free. A name used by a repo **not bound to this project** is never taken over; try `-2` to `-9` |
| Create | `POST /orgs/{org}/repos` `{private: true, auto_init: true}` | 422 = someone made it a moment ago, try next name. Then store `ghrepo#<id> -> site` |
| First commit (Git data API, no clone needed) | `GET git/ref/heads/main` → `GET git/commits/{sha}` (base tree) → `POST git/blobs` (only for binary files like PNG icons) → `POST git/trees` (text files inline) → `POST git/commits` → `PATCH git/refs/heads/main` | About 10 calls. Content: the teacher's current kit **minus** its `deploy.yml`, plus `playground-deploy.yml`, `.devcontainer/devcontainer.json`, `PLAYGROUND.md` |
| Invite | `PUT /repos/{full}/collaborators/{login}` `{permission: "push"}` | 201 = invitation sent (student must accept), 204 = already has access. Write, never admin |

**Lesson in the Git data API:** a commit is just *tree + parent + message*; a tree is *paths → blobs*; a branch is *a pointer to a commit*. Building them by API is exactly what `git commit` does locally.

### 7.3 Deploy (section 5)
Push or merge to `main` → workflow: check, `npm ci`, tests (warning only) → get OIDC token with `aud = portal` → `POST /api/student/github-deploy` → `mdg_` token masked into `PORTAL_TOKEN` env → `node portal-deploy.mjs` builds and publishes.

### 7.4 Lifecycle (teacher drawer)
| Button | GitHub call | Platform effect |
|---|---|---|
| Archive (also on revoke/offline) | `PATCH /repos/{full}` `{archived: true}` | Deploys stop |
| Unarchive | `{archived: false}` | Back to normal |
| Hand over | none (an App **cannot transfer** repos) | Unbind; teacher transfers by hand on GitHub |
| Delete repo | `DELETE /repos/{full}` after typing the name | Project and site stay |
| Person removed / account erased | `DELETE .../collaborators/{login}` | Others keep deploying (the binding is to the repo, not the person) |
| Check my access (#48) | `GET /repositories/{id}` (follows renames), collaborator check, re-invite | Explains "repo missing" plainly |

## 8. Where every secret lives (trust boundaries)

| Secret | Where | Who can read it | If it leaks |
|---|---|---|---|
| App private key, client secret | SSM SecureString `/student-deploy/github-app` | Only the portal function's role (`ssm:GetParameter` on that one name) | Attacker can act as the App in the org: rotate the key on the App page, re-run `github-setup` |
| Installation token | Lambda memory only, 1 hour | The running function | Dies within the hour |
| Student's GitHub user token | Nowhere (used once, dropped) | Nobody | Nothing to leak |
| OIDC token | Inside one workflow run, masked | That run | Useless elsewhere: wrong audience, expires in minutes |
| `mdg_` deploy token | Workflow env, masked; only its **hash** in DynamoDB | That run | One site, 30 minutes, stops at once if the binding changes |
| Repo secrets | **None** | | |

What a student with write access *can* do: edit the workflow and burn Actions minutes (capped by the $0 budget), or publish their own site. What they *cannot* do: publish another site, change repo settings, make it public, or read any platform secret.

## 9. What went wrong, and the lesson from each

| When | What happened | Lesson |
|---|---|---|
| 2026-12-08 | An **environment** secret did not work for the deploy; a repository secret did | An environment secret is only given to a job that names that environment (`environment:`), most likely the cause here. Check how a secret is scoped before blaming the token |
| 2026-12-08 → 12-10 | Repo-secret design rejected (readable by collaborators, libsodium, rewrite on every new token) | Prefer federated, short-lived identity over stored secrets |
| 2026-12-10 | Plan said a kit change was needed for OIDC | Not needed: leave the kit's `deploy.yml` out of playground repos and add a separate workflow; the kit's sync leaves a deleted file deleted. **Look for the add-on path before changing a shared component** |
| 2026-12-10 | "Hand over" planned as a transfer | GitHub Apps cannot transfer repos; read the API's permission table before promising a feature |
| 2026-12-12 (#33) | Owner switched it on and students saw almost nothing | The only entry was one grey line on one page until the App was stored. **A feature is not done until each role can see it and knows the next step** |
| 2026-12-12 (#48) | A Claude **chat** got 404 / "could not read Username" on `repo2` | The repo is private and a plain chat has no GitHub sign-in. Only Claude Code (claude.ai/code) with the **Claude GitHub App** on the org can open it. On GitHub a private repo you cannot see answers **404, not 403**, on purpose |
| Throughout | Fakes in tests missed real-API details in nearly every feature (HANDOFF) | Always do one live run against the real service before calling it done |

## 10. GitHub mode vs AWS mode: the final conclusion

The owner asked (2026-12-12) whether the project could be saved in AWS instead, since project sync already stores files there. Plan: [../future/PLAYGROUND_AWS_MODE_PLAN.md](../future/PLAYGROUND_AWS_MODE_PLAN.md).

| | GitHub mode (built) | AWS mode (planned) |
|---|---|---|
| Where files live | Private repo in the org | `projects/` in the platform bucket (project sync, built) |
| Identity work | GitHub App + OAuth + OIDC | None new: the student's existing platform sign-in |
| Browser editor | Codespaces, github.dev, Claude Code on the web | None today (Cloud9 and CodeCatalyst closed to new customers; WebContainers needs a paid licence). Would need our own editor + CodeBuild |
| Build | GitHub Actions | Student's computer (phase A) or CodeBuild (phase B) |
| History, collaboration | Full Git, branches, PRs, line merge | Whole-file history, whole-file conflicts |
| Cost | GitHub free tiers; $0-stop budget | Phase A: cents of S3; phase B: under 2 cents a build |

**Conclusion.**

1. **Keep GitHub mode as the main Playground.** It is the only path today that gives a browser editor and an AI agent with nothing to install, and it teaches students Git. Its complexity (App, OAuth, OIDC) is paid once and is now built.
2. **Add AWS mode as a toggle (phase A)** for students who will not use GitHub: project sync + any desktop AI editor. Small, no AWS change.
3. **Decide the browser editor for AWS mode after beta**, from real numbers on how many students have no computer or no GitHub.
4. The general pattern to remember: **storage is rarely the hard part; the editor, the build runner and identity are.**

## 11. Hands-on exercises

Do these in a throwaway org or repo, never with real student data.

1. **See an OIDC token's claims.** In a test repo add a workflow with `permissions: id-token: write`, request a token with `curl "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=test" -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN"`, and print only the **middle part** base64-decoded (the claims), never the whole token. Find `repository_id`, `ref`, `aud`, `exp`.
2. **Make an App JWT and an installation token.** Create a test GitHub App, then with Python `jwt` (PyJWT) sign `{iat, exp, iss}` with the `.pem`, call `GET https://api.github.com/app` with `Authorization: Bearer <jwt>`, then `POST /app/installations/{id}/access_tokens`. Compare with `lambda/github_app.py` `app_jwt()`.
3. **Build a commit with the Git data API.** Using an installation token, repeat section 7.2's six calls on a test repo and watch the commit appear.
4. **Run the platform's own tests.** `python3 -m unittest tests.test_playground -v` (or `node tests/run.mjs`): read how the fake GitHub and the locally signed OIDC tokens prove each refusal.
5. **Read the live logs.** In CloudWatch Logs Insights on the portal function: `fields @timestamp, @message | filter @message like /"playground"/ | sort @timestamp desc | limit 50`. Match `repo_made`, `deploy_signed_in`, `deploy_refused` to section 7.
6. **Try a refusal on purpose.** In a playground repo, push to a branch other than `main` and run the workflow by hand: the red step says "Only the main branch publishes".
7. **Compare with AWS's own OIDC.** Read AWS's guide on configuring an IAM role for GitHub Actions and note which `sub` condition you would write for `refs/heads/main` only.

## 12. Glossary and self-check questions

| Term | Meaning |
|---|---|
| JWT | A signed JSON token: header.claims.signature, base64url |
| RS256 | RSA signature with SHA-256; private key signs, public key checks |
| JWKS | The public keys an issuer publishes, chosen by `kid` |
| OIDC | OpenID Connect: a standard way for an issuer to vouch for an identity with a JWT |
| Audience (`aud`) | Who a token is meant for; checking it stops replay at another service |
| Installation | One GitHub App placed on one org or account, with chosen repos |
| Binding | Our record `ghrepo#<repo id> -> site id` |
| SecureString | An SSM parameter encrypted at rest with KMS (AWS-managed key) |

**Check yourself (answers are in the sections above):**

1. Why does a GitHub App need *two* tokens (JWT, then installation token) instead of one? (3)
2. What attack does the OAuth `state` value stop, and why is it deleted after one use? (4)
3. Why bind by `repository_id` and not by repo name? (5)
4. Why does the portal check `aud`? What would go wrong without it? (5)
5. A student edits `playground-deploy.yml` to publish to another site's slug. What stops it? (5, 8)
6. Why does a private repo answer 404 instead of 403 to someone without access? (9)
7. Why was no kit change needed for the Playground? (9)
8. What three things does GitHub give the Playground that AWS mode does not have today? (10)
9. If the App's private key leaked, what are the exact recovery steps? (8, 6)
10. When would you choose AWS IAM's own GitHub OIDC trust instead of our portal trade? (5)
