# Testing the Playground, step by step

Plain steps for the owner, after the Playground release is applied. What the Playground is and how it works: [../PLAYGROUND.md](../PLAYGROUND.md). The laptop steps are also in `HANDOFF.md` section 7.

**Not tried on real GitHub or AWS yet.** The automated tests use a fake GitHub. This page is the first real run, so note anything that differs and tell the thread.

## 0. Why the student page looks empty today

The student side is built, but it only appears when **all four** of these are true:

| # | Condition | Where you see it |
|---|---|---|
| 1 | The release with the Playground is applied (`plan`, `apply`) | The teacher's project drawer has a **Playground** switch |
| 2 | The GitHub App is stored with `node admin.mjs github-setup …` | The drawer's Playground section says "GitHub organisation …" instead of "Not set up yet" |
| 3 | The project was made through **Google sign-in** (or has a Google-signed-in person under People) | The drawer no longer shows the yellow "Nobody on this project has signed in with Google yet" note |
| 4 | The Playground switch is **on** for that project | The drawer switch |

If only 1 and 4 are true (the situation today), the student's card says the teacher still has to finish the setup. If the student signed in with a **token** instead of Google, the project page now shows a Playground card that says where to go, but connecting GitHub and making the repo always happen on the **Google projects page** ("Your projects"), because only Google sign-in tells the platform who the person is.

## 1. On your laptop: update the platform

1. `git pull` on `main`.
2. `node setup.mjs plan --profile default > plan.txt`, then read `plan.txt`. Expect the portal function's code, its environment (`GITHUB_PARAM`), one more parameter in its `ssm:GetParameter` permission, and the portal pages. **If the plan removes any live feature, stop** and tell the thread.
3. `node setup.mjs apply <plan id> --profile default`.

**Expected:** the apply finishes; `node setup.mjs verify --user <name> --profile default` passes.

## 2. On GitHub (browser, once)

Use an organisation that holds student repos only (the plan uses `margdarshak-sites`).

1. **Organisation settings.** Member privileges: base permission **No permission**; members cannot create repos, change visibility or delete repos. Actions, General: allow GitHub-made actions and verified creators only. Billing: Actions budget **stop at $0**.
2. **Make the GitHub App.** Organisation, Settings, Developer settings, GitHub Apps, **New GitHub App**:
   - Name: for example "Class Playground". Homepage: your portal address.
   - Callback URL: `https://<portal address>/github.html`. Copy it exactly from the teacher drawer's Playground section.
   - Webhook: untick **Active**.
   - Repository permissions: **Administration** Read and write, **Contents** Read and write, **Workflows** Read and write. Metadata: Read (automatic). Nothing else.
   - Where can it be installed: Only on this account. Create it.
   - Note the **App ID** and the **Client ID**. Make a **client secret** (copy it now, GitHub shows it once) and **Generate a private key** (a `.pem` file downloads).
3. **Install the App** on the organisation, **All repositories**.
4. Optional, for Claude Code on the web: install the Claude GitHub App on the organisation, **All repositories**.

## 3. On your laptop: store the App

```bash
node admin.mjs github-setup <org> <app-id> <client-id> path/to/private-key.pem
node admin.mjs github-check
```

`github-setup` asks for the client secret (hidden). **Expected:** `github-check` prints "Stored for the organisation <org> (app <id>). No secret is printed." Then delete the `.pem` file or lock it away.

## 4. Teacher: switch it on

1. Open the teacher page and a **Google-made** test project's drawer (a project a test student asked for after signing in with Google).
2. The **Playground** section should say "GitHub organisation <org>. The App's callback URL must be https://…/github.html". If it still says "Not set up yet", go back to step 3.
3. Turn the **Playground** switch on. Expected toast: "Playground on for <name>".

Or test the request path: as the student, open **＋ Request a new project**, tick **Playground (a ready GitHub repo, no setup)**, send. As the teacher, accept it. The new project's drawer shows the switch already on.

## 5. Student: the main flow

Use a test student signed in **with Google** (a private browser window), and a test GitHub account.

| Step | What to do | What you should see |
|---|---|---|
| 1 | Open the student page, sign in with Google | "Your projects", with the test project's card. Under the token row: "Playground: a ready GitHub repo for this project…" and **Connect GitHub** |
| 2 | Press **Connect GitHub** | GitHub asks to authorise "Class Playground". Approve |
| 3 | You come back | "Connecting your GitHub account", then back on "Your projects" with a toast "GitHub connected…". The card shows **Make my playground** and "GitHub: connected as <login>" |
| 4 | Press **Make my playground** | A few seconds. The card shows "GitHub sent you an invitation" with **Accept the invitation** |
| 5 | Press **Accept the invitation**, accept on GitHub, come back, press **I accepted it** | The card shows **Open in Claude Code**, **Open in Codespaces**, **Open on github.dev**, **Repository** |
| 6 | Press **Repository** | A **private** repo in your org named after the site. It has `PLAYGROUND.md`, `.github/workflows/playground-deploy.yml`, `.devcontainer/`, and **no** `deploy.yml`. Settings, Secrets: **no** secrets |
| 7 | Open the **Actions** tab | A run "Deploy to class hosting (Playground)" from the first commit. Green after 2 to 3 minutes; the step "Sign in to the class platform with GitHub" says "Signed in for <site>". The site shows the starter app |
| 8 | Press **Open in Codespaces** (or Claude Code). Make a small visible change on a branch, open a pull request, merge it into `main` | A new Actions run, green; the live site shows the change |
| 9 | Press **Open** on the project card (the project page) | A **Playground** card with the repo, the editor buttons and **Deploy runs** |

## 6. A second person on the project (optional)

Add a second Google test account to the project (drawer, People), sign in as them, **Connect GitHub** with a second GitHub account, then **Get access to the repo**. Expected: an invitation, then the editor buttons. The teacher drawer lists both logins ("has access" or "invited").

## 7. Teacher buttons and refusals

| Test | Expected |
|---|---|
| Run the workflow on another branch (Actions, the workflow, **Run workflow**, choose a branch other than `main`) | The run fails at "Sign in to the class platform with GitHub" with "Only the main branch publishes" |
| Drawer: **Archive** | Repo read-only on GitHub; the student card says it is archived; a new run (if you can start one) is refused |
| Drawer: **Unarchive** | Back to normal; a merge publishes again |
| Switch the Playground **off**, re-run the workflow on `main` | Refused with "The Playground is switched off for this project"; switch it on again and it works |
| **Use another account** on the student card | The card goes back to **Connect GitHub**; the login is taken off the repo |
| Drawer: **Hand over…** (use a throwaway project) | The repo's settings page opens; the drawer says "handed over"; runs are refused. Transfer it on GitHub by hand if you want |
| Drawer: **Delete repo…** (throwaway project), type the project name | The repo is gone on GitHub; the student card offers **Make my playground** again |

## 8. If something fails

| What you see | Most likely reason | What to check |
|---|---|---|
| No Playground switch in the teacher drawer | The release is not applied | Step 1; the stack output `GitHubParameterName` exists |
| Drawer says "Not set up yet: store the GitHub App…" | Nothing stored, or a field missing | `node admin.mjs github-check`; run `github-setup` again |
| Drawer says "turn Google sign-in on first" | The portal does not know its own address | Turn Google sign-in on (Google tab), then reload |
| Student card: "the class GitHub App is not connected to the platform yet" | As above, from the student side | `github-check`; function logs for `github_config_unreadable` |
| Nothing about the Playground on a student's card | The project's switch is off and the App is not stored, or the student is on a token-only project | Section 0 |
| Yellow "Nobody on this project has signed in with Google yet" in the drawer | A token-made project | Add the student's Google address under People, or use a Google-made project |
| GitHub says "redirect_uri is not associated with this application" | The App's callback URL differs | Copy the callback URL from the drawer into the App's settings exactly |
| "This GitHub account is already connected to another student" | One GitHub account can belong to one student here | Use another GitHub account, or **Use another account** on the other student |
| **Make my playground** shows a red reason and **Try again** | A GitHub step failed (the reason says which) | Press **Try again** (it resumes, never makes a second repo); logs `create_failed` with `step` and `status`. A 403 usually means a missing App permission or the App is not installed on **All repositories** |
| "The names … are all taken" | Ten repos with that name already exist in the org | Rename or delete old test repos |
| The run fails at "Sign in to the class platform with GitHub" | The platform refused the repo; the red line says why | `deploy_refused` in the logs: `token` (audience or time; check the portal address), `not_bound`, `branch`, `switched_off` |
| The run fails at "Platform check" or "Deploy" | The student's code, not the Playground | Read the red message, as with any kit deploy |
| A Claude Code session cannot see the repo | The Claude GitHub App is not on **All repositories** | Step 2.4 |

Where the logs are: the portal function's CloudWatch logs. Every Playground line starts `{"playground": `. The full list is in [../PLAYGROUND.md](../PLAYGROUND.md), "Debugging". Also look for `AccessDenied`.

## 9. Done when

- [ ] A Google-signed-in test student went from **Connect GitHub** to a merged change on the live site without touching a token.
- [ ] The repo is private, has no secret and no `deploy.yml`.
- [ ] A non-`main` run and a switched-off run are refused with a clear reason.
- [ ] Archive and unarchive work.
- [ ] The logs have `playground` lines and no `AccessDenied` or `github_config_unreadable`.
