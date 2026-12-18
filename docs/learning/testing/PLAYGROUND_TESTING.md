# Testing the Playground, step by step

Plain steps for the owner, after the Playground release is applied. What the Playground is and how it works: [../PLAYGROUND.md](../../PLAYGROUND.md). The laptop steps are also in the archived HANDOFF section 7 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`).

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

## 5. Student: the main flow (case A)

Use a test student signed in **with Google** (a private browser window), and a test GitHub account.

| Step | What to do | What you should see |
|---|---|---|
| 1 | Open the student page, sign in with Google | "Your projects", with the test project's card. Under the token row: "Playground: a ready GitHub repo for this project…" and **Connect GitHub** |
| 2 | Press **Connect GitHub** | GitHub asks to authorise "Class Playground". Approve |
| 3 | You come back | "Connecting your GitHub account", then back on "Your projects" with a message "GitHub connected…". The card shows **Make my playground** and "GitHub: connected as <login>" |
| 4 | Press **Make my playground** | A few seconds. The card shows "GitHub sent you an invitation" with **Accept the invitation** |
| 5 | Press **Accept the invitation**, accept on GitHub, come back, press **I accepted it** | The card shows **Open in Claude Code**, **Open in Codespaces**, **Open on github.dev**, **Repository** |
| 6 | Press **Repository** | A **private** repo in your org named after the site. It has `PLAYGROUND.md`, `.github/workflows/playground-deploy.yml`, `.devcontainer/`, and **no** `deploy.yml`. Settings, Secrets: **no** secrets |
| 7 | Open the **Actions** tab | A run "Deploy to class hosting (Playground)" from the first commit. Green after 2 to 3 minutes; the step "Sign in to the class platform with GitHub" says "Signed in for <site>". The site shows the starter app |
| 8 | Press **Open in Codespaces** (or Claude Code). Make a small visible change on a branch, open a pull request, merge it into `main` | A new Actions run, green; the live site shows the change |
| 9 | Press **Open** on the project card (the project page) | A **Playground** card with the repo, the editor buttons and **Deploy runs** |

## 6. Every other case

Tick each one. "Teacher" means the teacher page; "student" means the Google "Your projects" page unless it says otherwise.

### 6.1 States before the repo exists

| # | Case | How | Expected |
|---|---|---|---|
| B1 | Switch off, App **not** stored | Use a project with the switch off before step 3 of section 3 | The student's card shows nothing about the Playground |
| B2 | Switch off, App stored | A project with the switch off | One grey line: "Playground … is off. Ask your teacher if you would like it." |
| B3 | Switch **on**, App **not** stored | Before section 3, switch it on | Student card: "…the class GitHub App is not connected to the platform yet…ask your teacher"; the project page (**Open**) shows the same kind of note |
| B4 | Token-only project | A project the teacher made with **New token** (no Google person), switch on | Drawer: yellow "Nobody on this project has signed in with Google yet". A token sign-in shows a Playground card saying to connect GitHub on "Your projects" |
| B5 | Student asks for it | Request a new project with **Playground** ticked; teacher accepts | The drawer switch is already on |
| B6 | Request without the tick | Request without it; teacher accepts | Switch is off (unless `playground.autoOn` is `true`, see 6.8) |

### 6.2 Connecting GitHub

| # | Case | How | Expected |
|---|---|---|---|
| C1 | Cancel on GitHub | Press **Connect GitHub**, then **Cancel** on GitHub | The return page says the sign-in was cancelled and links back; nothing is stored |
| C2 | Open the return page by hand | Visit `<portal>/github.html` with no code | "This page is only used while connecting GitHub" |
| C3 | Reuse a link | Press Back on the GitHub return and reload it | A refusal ("Start again"); the one-time code never works twice |
| C4 | Another student's GitHub account | Connect the same GitHub account on a second student | "This GitHub account is already connected to another student" |
| C5 | Switch account | **Use another account** | Card goes back to **Connect GitHub**; the old login leaves the repo (drawer People) |
| C6 | Not a member | A signed-in account the teacher has not let in | "Your teacher has not given this account access yet" |

### 6.3 Making the repo

| # | Case | How | Expected |
|---|---|---|---|
| D1 | Press twice | Double-click **Make my playground** | One repo only |
| D2 | Name already taken | Create an empty repo in the org named like the site first | The platform makes `<name>-2` and never touches yours |
| D3 | A step fails | Temporarily remove the App's **Contents** permission, press the button | A red reason and **Try again**; restore the permission, press **Try again**: it resumes with no second repo |
| D4 | Hourly cap | Make more than 20 in an hour (or lower `playground.reposPerHour`) | "…hour…" message; works again the next hour |
| D5 | App removed from the org | Uninstall the App, press the button | A clear failure, not a hang; reinstall and retry works |
| D6 | Inactive project | Revoke the project, then look at the card | No button; the revoked notice. A ready repo is archived |

### 6.4 Invitations and people

| # | Case | How | Expected |
|---|---|---|---|
| E1 | Not accepted yet | Make the repo, do not accept | Card: **Accept the invitation**; drawer People: "invited" |
| E2 | Accepted | Accept, press **I accepted it** | Card shows the editors; drawer People: "has access" |
| E3 | Second person | Add another Google student to the project; they connect GitHub and press **Get access to the repo** | They are invited with write access; they can push to a branch but cannot change settings |
| E4 | Person leaves | Teacher removes them from the project | They lose access on GitHub; the others keep deploying |
| E5 | Erase account | Teacher erases that student (Google tab) | Their GitHub login is forgotten and removed from the repos |

### 6.5 Deploying

| # | Case | How | Expected |
|---|---|---|---|
| F1 | Merge to `main` | Section 5 step 8 | Green run; site updates |
| F2 | Other branch | Actions, **Run workflow**, choose another branch | Fails at the sign-in step: "Only the main branch publishes" |
| F3 | Switched off | Drawer: switch off, re-run on `main` | Fails: "The Playground is switched off for this project"; switch on and it works |
| F4 | Archived | Drawer: **Archive** | Repo read-only on GitHub; card says archived; runs refused. **Unarchive** restores it |
| F5 | Offline project | Let a test project's token expire past the grace days (or revoke) | Repo archived; deploys refused |
| F6 | Student's own code breaks | Add a typo to the app and merge | Run fails at "Platform check" or "Deploy", not at the sign-in step; the site keeps its last good version |
| F7 | Old token path unchanged | On any non-Playground project, deploy with `PORTAL_TOKEN` as before | Still works |

### 6.6 Teacher buttons

| # | Case | How | Expected |
|---|---|---|---|
| G1 | Hand over | Drawer: **Hand over…** on a throwaway project | The repo's settings page opens; drawer says handed over; runs refused; the student card says it was handed over. Transfer on GitHub by hand if you want |
| G2 | Delete | Drawer: **Delete repo…** on a throwaway project, type the wrong name, then the right one | Wrong name refused; right name deletes the repo on GitHub; the student card offers **Make my playground** again |

### 6.7 Student pages

| # | Case | Expected |
|---|---|---|
| H1 | Project page after the repo is ready | **Playground** card: repo, editor buttons, **Repository**, **Deploy runs** |
| H2 | Project page opened by a token sign-in | Same card, plus a line that connecting and making happen on "Your projects" |
| H3 | Project page while the repo is failed / being made | A note with the reason or "Reload in a few seconds" |
| H4 | Phone-size screen | Buttons wrap; nothing overflows |

### 6.8 Class-wide settings (needs a release to change, see PLAYGROUND.md)

These are covered by automated tests; test them live only if you plan to use them. Change the default in `config/settings.json`, run `python tools/gen_settings.py`, then `node setup.mjs upgrade`.

| # | Setting | Try | Expected |
|---|---|---|---|
| S1 | `playground.repoPrefix` = `2027-` | Make a playground on a new project | Repo is `2027-<name>`; older repos keep their name |
| S2 | `playground.autoOn` = `true` | Accept a request that did not tick Playground | Switch is on in the drawer |
| S3 | `playground.editors` = `codespaces,githubdev` | Open a ready card | No **Open in Claude Code** button |

## 7. If something fails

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
| A normal Claude chat (claude.ai, not claude.ai/code) says "could not read Username" or 404 for `<org>/<repo>` | The repo is private and a plain chat has no GitHub sign-in, so this is expected | Use **Open in Claude Code** (claude.ai/code), signed in to GitHub as the connected account, with the Claude GitHub App on the org (step 2.4) |
| github.com or github.dev says Not Found for the repo | The browser is signed in to GitHub as another account, the invitation is not accepted, or the repo was renamed or deleted | Press **Check my access** on the card: it follows a renamed repo, re-invites a lost account, and says when the repo is gone (logs `access_checked` with `result`) |

Where the logs are: the portal function's CloudWatch logs. Every Playground line starts `{"playground": `. The full list is in [../PLAYGROUND.md](../../PLAYGROUND.md), "Debugging". Also look for `AccessDenied`.

## 8. Done when (the minimum)

- [ ] A Google-signed-in test student went from **Connect GitHub** to a merged change on the live site without touching a token.
- [ ] The repo is private, has no secret and no `deploy.yml`.
- [ ] A non-`main` run and a switched-off run are refused with a clear reason.
- [ ] Archive and unarchive work.
- [ ] The logs have `playground` lines and no `AccessDenied` or `github_config_unreadable`.
