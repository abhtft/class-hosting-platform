# Playground: a ready GitHub repo for an approved project

A student signs in with Google, asks for a project, and you approve it with **Playground** ticked (or switch it on later in the project's drawer). On the project card the student connects GitHub once and presses **Make my playground**. The platform makes a private repo in your class GitHub organisation, named after the site, with your current starter kit in it, and invites everyone on the project. The student opens it in Claude Code on the web, a Codespace or github.dev, and every change merged into `main` publishes the site. **No token goes into GitHub.**

It is an add-on: tokens, the kit, the kit's own `deploy.yml` (with the `PORTAL_TOKEN` secret) and every other feature work exactly as before. It is **off** until you store a GitHub App, and **off per project** until you switch it on. Design and reasons: [archive/plans/PLAYGROUND_PLAN.md](archive/plans/PLAYGROUND_PLAN.md). Routes: [API_REFERENCE.md](API_REFERENCE.md) section 9.

## Set it up (once)

You need: Google sign-in turned on (the Playground uses the portal address saved on the Google tab), a GitHub organisation for student repos only (the plan uses `margdarshak-sites`), and the platform updated to the release that has the Playground (`plan`, review, `apply`).

1. **Organisation settings** (GitHub, the org, Settings):
   - *Member privileges:* base permissions **No permission**; members cannot create repositories, change visibility or delete repositories.
   - *Actions, General:* allow GitHub-made actions and actions by verified creators only.
   - *Billing:* set the Actions budget to **stop at $0**, so a busy month pauses deploys rather than charging you. If you are a teacher, apply for GitHub Education (free GitHub Team, more Actions minutes).
2. **Make the GitHub App** (the org, Settings, Developer settings, GitHub Apps, New GitHub App):
   - *Name:* for example "Class Playground". *Homepage:* your portal address.
   - *Callback URL:* `https://<your portal address>/github.html` (the teacher page's Playground section shows the exact address). Leave "Request user authorization during installation" off.
   - *Webhook:* untick **Active** (the platform does not need events).
   - *Repository permissions:* **Administration: Read and write**, **Contents: Read and write**, **Workflows: Read and write**, Metadata: Read (automatic). Nothing else, and no account permissions.
   - *Where can it be installed:* Only on this account.
   - Create it. Note the **App ID** and the **Client ID**. Make a **client secret** and a **private key** (a `.pem` file is downloaded).
3. **Install the App** on the organisation, **All repositories** (the App makes new repos, so it must cover ones that do not exist yet).
4. **Store it** in your terminal (the secret is asked for hidden; the key file and secret never go on a command line):

   ```bash
   node admin.mjs github-setup <org> <app-id> <client-id> path/to/private-key.pem
   node admin.mjs github-check        # says what is stored, never prints a secret
   ```

   Delete the `.pem` file afterwards, or keep it somewhere safe. It is the App's password.
5. **Claude Code on the web** (optional, for students with a paid Claude plan): install the Claude GitHub App on the organisation for **All repositories**, so new repos appear in claude.ai/code without a step.
6. Open the teacher page, any project's drawer: the **Playground** section says whether the App is reachable.

## Class-wide choices (settings)

Three runtime settings (the registry in `config/settings.json`, reference in [SETTINGS.md](SETTINGS.md)); the defaults are the plan's recommended answers:

| Setting | Default | What it does |
|---|---|---|
| `playground.repoPrefix` | empty | Put in front of new repo names (`2027-` gives `2027-robot-club`). Lowercase letters, digits, dashes, at most 12; anything else is ignored. Only new repos |
| `playground.autoOn` | `false` | `true`: every project made by accepting a request has the Playground on, even when the student did not tick it. Existing projects are unchanged |
| `playground.editors` | `claude,codespaces,githubdev` | The editor buttons students see. Remove `claude` if students have no paid Claude plan |

Today they change the way every runtime setting does ([SETTINGS.md](SETTINGS.md), "How to change a setting today"): edit the `default` in `config/settings.json`, run `python tools/gen_settings.py`, then `node setup.mjs upgrade`. A page to change them without a release is a later step of the settings plan.

## Per project

- **With a request:** the student ticks *Playground* when asking for a project; accepting the request switches it on.
- **By hand:** the project's drawer, **Playground** switch.
- **Off again:** the switch. The repo is kept; it stops publishing at once (a deploy that is running stops at its next step).

The drawer shows the repo, who has access and who is still invited, and:

| Button | What it does |
|---|---|
| **Archive** | The repo becomes read-only on GitHub and stops publishing. Revoking the project, or the project going offline, does this by itself |
| **Unarchive** | Back to normal (not for a revoked project) |
| **Hand over…** | The repo stops publishing here and the platform stops looking after it. GitHub does not let an App move a repo, so you then transfer it to the student on GitHub (Settings, Danger zone, Transfer); the button opens that page |
| **Delete repo…** | Deletes it on GitHub, after you type the project's name. The project and its site stay, and the student can make a new playground |

## The student

1. **Connect GitHub** on the project card (once; a GitHub account is free). The platform keeps only the GitHub login and its number.
2. **Make my playground.** A few seconds later the card offers **Accept the invitation** (GitHub asks once), then **Open in Claude Code**, **Open in Codespaces**, **Open on github.dev** and **Repository**.
3. Build with the AI editor. The repo's `PLAYGROUND.md` says where to start; the kit's `AGENTS.md` and `INTERVIEW.md` guide the AI as usual.
4. Merge into `main`: the **Actions** tab shows the deploy, and the site updates.

Where the student sees it:

- **"Your projects"** (signed in with Google): the Playground row on each project card. Everything happens here: connect GitHub, make the repo, accept the invitation, open an editor. Under it, "GitHub: connected as …" with **Use another account** (forgets the account and takes it off the project's repos). When the Playground is off for a project, the card says so in one line, but only once the GitHub App is stored.
- **The project page** (a token sign-in, or **Open** on a project card): a **Playground** card with the repo, the editor buttons and **Deploy runs** when it is ready; otherwise it says what to do and that it is done on "Your projects". A token session cannot connect GitHub, because only the Google sign-in says who the person is.
- A project made with a token only (nobody on it signed in with Google) cannot use the Playground: the teacher drawer shows a yellow note, and the student's card says to ask for their Google address to be added under People.

How to test all of it: [learning/testing/PLAYGROUND_TESTING.md](learning/testing/PLAYGROUND_TESTING.md).

Editors: Claude Code on the web needs a paid Claude plan (Pro, Max, Team or an Enterprise seat). Codespaces is free within GitHub's personal allowance (120 core-hours a month on a free account) and has Copilot; github.dev is free with no AI agent. The repo also works in any editor on a computer.

Everyone on the project who has connected GitHub gets **write** access (never admin: they cannot change settings, make the repo public or delete it). Taking a person off the project, or erasing their account, takes them off the repo.

## How it works

- **The repo.** Private, in your org, named after the site (`robot-club`); if that name is taken by a repo that is not this project's, `robot-club-2` up to `-9`. One commit on top of GitHub's first commit: your current kit (the same `starter-kit.zip` students download) **without** the kit's `deploy.yml`, plus `.github/workflows/playground-deploy.yml`, `.devcontainer/devcontainer.json` and `PLAYGROUND.md` (with the note the student wrote in their request). The kit's own sync leaves the missing `deploy.yml` missing.
- **The binding.** The platform remembers the repo's numeric id for the project (`ghrepo#<id>`). The id survives a rename; a repo deleted and made again under the same name gets a new id and is not bound.
- **The deploy.** The workflow asks GitHub for its OIDC token (audience: your portal address) and sends it to `POST /api/student/github-deploy`. The platform checks GitHub's signature, the audience, the time, that the owner is your org, that the repo is bound to an active project with the Playground on, and that the branch is `main`. It answers with a deploy token `mdg_…` that works for 30 minutes (setting `playground.deployTokenMinutes`); only its hash is stored. The workflow masks it and runs the kit's unchanged `portal-deploy.mjs` with it. Every request of that session checks the binding again, so switching off, archiving or handing over stops it at once. The session is an ordinary student session of that one project (anyone who can push to `main` can already publish it), never of another project.
- **Making it is safe to repeat.** Each step (repo, files, people) is stored on the project; a failure is shown on the card with **Try again**, which resumes without a second repo. One creation at a time per project.
- **Limits.** At most 20 new repos an hour for the whole class (`playground.reposPerHour`); GitHub's own limit for content-creating calls is 80 a minute and 500 an hour. Actions minutes come from your org (private repos on GitHub Free: $12 of compute a month, about 2,000 Linux minutes; a deploy takes 2 to 3).
- **Signing.** The App's own JWT is signed RS256 by the portal function with the standard library (blinded, checked before use), and installation tokens (one hour) are cached in memory. Nothing secret is ever logged.

## AWS

One new template parameter, `GitHubParameterName` (default `/student-deploy/github-app`, a SecureString you write with `github-setup`), its environment variable `GITHUB_PARAM` on the portal function, and that parameter added to the portal function's existing `ssm:GetParameter` statement. No new function, table, bucket or key. The parameter costs nothing (standard tier).

## Debugging

The portal function logs one line per event, starting `{"playground": `:

| Line | Meaning |
|---|---|
| `github_connected` / `github_disconnected` | A student connected or forgot their GitHub account |
| `repo_made`, `files_committed`, `person_invited` | The steps of making a playground |
| `create_failed` | A step failed: `step` and GitHub's `status`. The card shows the reason |
| `deploy_signed_in` | A workflow run got its deploy token (`repo`, `run`) |
| `deploy_refused` | `reason`: `token` (signature, audience or time), `not_bound`, `branch`, `switched_off` |
| `repo_archived`, `repo_unarchived`, `repo_released`, `repo_deleted`, `person_removed` | The teacher's buttons and the hooks |
| `github_config_unreadable` | The parameter could not be read (`type` says why) |

A red **Sign in to the class platform with GitHub** step in a student's run prints the platform's reason (for example "Only the main branch publishes").

## Tests

`tests/test_playground.py` (part of `node tests/run.mjs`): a fake GitHub, RS256 against openssl, OIDC tokens signed in the test, every refusal, and the teacher's buttons.
