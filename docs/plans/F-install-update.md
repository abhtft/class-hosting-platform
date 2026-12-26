# Update button for teacher and student installs: status and plan

> **Checked 25 Dec 2026 (weekly docs run):** the update cards were built in #116 (version, Home card, Version tab, kit badges), released in 3.0.0 and live on prod since 20 Dec. The in-cloud updater and the kit pin (V4, V5) are still not built.

Exported from the plan doc on 17 Dec 2026 for night runs. Its 12 decisions in section 6 are still open, so a night run stops at CP0 and asks.

## 1. The short answer

There is **no update button in the portals today**. What is built is the part before the button: both sides are already **told** when a newer version exists, and each side has a **one-command update** with a preview of the change and a way back.

- **Teacher:** a notice in the `status` command and in the editor’s teacher tools, then `npx class-platform-teacher@<new> upgrade` on a laptop. Nothing shows in the teacher portal.
- **Student:** a once-a-day notice in `npm run check`, `npm run deploy` and the editor (MCP `status`), `npm run kit update`, the editor’s `update_kit` tool (asks first), and a weekly **Update kit** pull request in GitHub repos. Nothing shows in the student portal.
- **Installed apps on a phone (PWA):** a “A new version is ready. Refresh” bar is built for student apps and the classic portal pages. The new React portal merged on 17 Dec does **not** have it yet.

**My verdict:** a true one-press teacher update (the portal changes your AWS stack by itself) is not worth building before the colleague beta. It needs a role with near-admin rights inside the teacher’s account, and today you are the only teacher and you already run plan and apply twice a week. The read-only half is worth doing, and it is small: show the update in both portals with the change notes and a Copy command button, mark students who are behind, and add the refresh bar to the React portal. That is about 1 to 2 days of pull requests with no AWS change. The real one-press teacher update can come after beta, behind an off-by-default switch.

## 2. What exists today (checked on develop, 17 Dec, version 2.23.0-dev)

| Piece | Teacher side | Student side | Where |
| --- | --- | --- | --- |
| Knows a new version exists | Yes. `status` asks GitHub’s newest release (2 second limit), only if you said yes at install (“Tell you when a new version is released?”) | Yes. Asks the portal’s `kits/index.json` at most once a day, released kits only | `installer/engine.mjs` latestRelease, `starter/template/tools/update-notice.mjs` |
| Where the notice shows | Terminal (`status`, `upgrade`), the editor’s teacher tools | Terminal (`check`, `deploy`), the editor’s MCP `status` | same |
| How to update | `npx class-platform-teacher@<new> upgrade`: makes a change set, shows it, asks, applies, republishes portal pages, kit and editor package (kit signed with your KMS key) | `npm run kit update`, MCP `update_kit` (after a yes), weekly **Update kit** PR on Mondays | `teacher-package/bin.mjs`, `kit-update.yml`, `starter/mcp/server.mjs` |
| Preview before change | Yes. Change set summary; an update that would replace or remove a table, bucket, secret or distribution is refused | Yes. The PR shows the release notes and the diff; with the preview plan the merge deploys to the preview address and the student presses Make live | `engine.mjs` plan, `docs/PREVIEW.md` |
| Way back | Publish the previous release again (the `apply` message prints the command); a failed stack update rolls back by itself | `npm run kit update -- --to <old version>` (every released kit stays under `kits/<version>/`) | `docs/TEACHER_SETUP.md` section 8 |
| Shows in a portal | **No** | **No**. Only the teacher drawer shows the kit version a project last deployed with | `web/teacher.js` kitLabel |
| Button | **No** | **No** |  |
| Automatic | Never, on purpose (decision in `TEACHER_ARCHITECTURE.md` section 12) | Never; a deploy no longer changes the kit |  |

**Planned but not built:** the class kit pin (V4, the teacher chooses which kit line students are offered) and the major-version guard (V5). The service worker and Play Store parts of the update plan (U3, U4) wait for the Play work.

**Never discussed until now:** an update notice or button inside either portal, and any way for the portal to change the teacher’s AWS stack.

**One gap found:** the new React portal (`portal/`, built into `web/app/`) does not load `app-update.js`, so a teacher or student who keeps it open as an installed app is not told about a new portal version. The classic pages are.

## 3. Three different things called an update

1. **The platform** (teacher side): the AWS stack, the Lambda code, the portal pages. Today only the teacher’s laptop can change it.
2. **The student kit** (student side): the rules, `tools/` and helpers inside each student’s project. Only the student’s repo or laptop holds those files.
3. **The open app on a phone:** the page itself. This already updates on reload; the refresh bar covers an app left open.

A VS Code style button means something different for each, so the plan treats them separately.

## 4. Options for a one-press update

### 4.1 Teacher: how the portal learns there is a new version

| Option | How | AWS change | Notes |
| --- | --- | --- | --- |
| A. Browser asks GitHub | The teacher page fetches GitHub’s newest release and compares it with the published `kit-version.json` version | None | GitHub allows 60 unauthenticated calls an hour per address; check once a day and remember the answer in the browser |
| B. Portal function asks daily | The Lambda checks once a day and keeps the answer in the table | Lambda code only | One place to log it; works when GitHub is blocked on the teacher’s network |
| C. A feed file you publish | The release workflow writes a small JSON to a fixed address | None | Lets you mark a release as a security fix; one more thing to keep in step |

### 4.2 Teacher: what the button does

| Option | What pressing it does | Rights needed in the teacher’s account | Risk |
| --- | --- | --- | --- |
| A. Copy command (now) | Shows what changed and copies `npx class-platform-teacher@<new> upgrade` for the laptop | None | None. Same safety as today |
| B. In-cloud updater (later) | Starts one AWS CodeBuild project that downloads the pinned release file, checks its checksum and signature, runs `plan`, shows the change set in the portal; a second press runs `apply` with that plan id | The build role must create and change everything in the stack, including IAM roles, so it is close to admin. Also `kms:Sign` on the kit key, which today no platform function may use | A wrong press or a stolen teacher session can change the whole account. Needs a re-login, a separate switch, and a dev-stack test first |
| C. GitHub Actions in a teacher’s own repo | The portal opens or triggers a workflow that deploys with a short-lived AWS role (OIDC) | A deploy role trusted by one GitHub repo | Every teacher needs a GitHub repo and must set up OIDC. Too much for most teachers |
| D. Ask the editor’s AI | Already built: “A new version is out: plan an update”, then “apply it” | Teacher’s own laptop credentials | Needs the editor set up. Good enough for you |

Cost of B: CodeBuild bills by the minute (well under 10 cents per update for a few minutes on a small machine). A build log in CloudWatch, nothing else always on.

### 4.3 Student: what the button does

| Option | What pressing it does | Who it works for |
| --- | --- | --- |
| A. Status card plus command (now) | The student portal shows “Your project uses kit 2.21.0, the newest is 2.23.0”, the change notes, a Copy button for `npm run kit update`, and a link to the open Update kit pull request when there is one | Everyone |
| B. Run the Update kit workflow (later) | For a GitHub project, the portal starts the repo’s existing Update kit workflow; it opens the pull request; the student merges it; the merge deploys to the preview; the student presses Make live | GitHub projects only. The platform’s GitHub App needs the Actions write permission on that repo |
| C. Portal commits the kit straight into the repo | Pushes the new kit files without a pull request | Rejected: no review, and GitHub does not let an app token change workflow files anyway |
| D. Change the kit on the server at deploy | The platform swaps kit files during publish | Rejected: you removed this on 14 Dec (decision D1) because the live code then differs from the repo |

A laptop-only project can never be updated from the portal, because the files are on the laptop. For those, the card and the editor’s `update_kit` tool are the button.

### 4.4 Safety for any button

- **Who can press:** the teacher button only for a signed-in teacher, with a fresh re-login for the in-cloud updater. The student button only for the project’s own signed-in student. A portal token (the one the editor’s AI holds) can never press either.
- **Preview first:** the teacher sees the change set (and Blocked when data would be replaced) before anything changes. A student kit update always goes to the preview address first, and only Make live reaches visitors.
- **Data changes:** platform releases follow the existing expand-then-contract rule (add first, remove the old field 7 days later). A release that needs a data move says so in its notes and the button turns into the command, never one press.
- **Way back:** the same card shows “Go back to \<previous version>” as a command. A failed stack update already rolls back by itself.
- **Release channels:** only released versions are offered. Your dev stack keeps taking develop builds the way it does now.
- **Dev first:** any updater is tested on the dev stack (`zz-` names) before prod.

## 5. Recommended approach

**Now, small and read-only (about 1 to 2 days, no AWS change):**

1. Add the refresh bar to the React portal (the gap in section 2).
2. Teacher portal: an **Updates** card on Home when a newer platform release exists, and a **Version** section in Settings that always shows the installed version, the newest release, its change notes, a Copy upgrade command button and the go-back command. It follows your install-time choice on notices.
3. Teacher drawer and Projects list: mark each project as up to date or behind, against the newest released kit.
4. Student portal: the kit status card from 4.3 A.

**After beta, only if more teachers join:** the in-cloud updater (4.2 B) behind an `UpdaterEnabled` switch that is off by default, tested on dev first. Then the student Run workflow button (4.3 B) together with the class kit pin (V4).

**Not recommended:** automatic updates of any kind, the portal writing kit files into student repos, and the GitHub Actions route for teachers.

## 6. Decisions for you

Architecture-changing ones first. My pick is in the Proposed answer column.

| # | Decision point | Proposed answer | Your answer | Status |
| --- | --- | --- | --- | --- |
| 1 | Teacher one-press scope: A) notice and Copy command now, in-cloud updater after beta. B) build the in-cloud updater now. C) notice only, never an in-cloud updater | A |  | Open |
| 2 | In-cloud updater runner, when built: A) one CodeBuild project, off-by-default switch. B) GitHub Actions with OIDC in a teacher repo. C) Step Functions with a Lambda that calls CloudFormation | A |  | Open |
| 3 | Signing the kit during an in-cloud update: A) the build role may sign with the kit key (portal functions still may not). B) the updater changes only the stack; you republish the kit from the laptop. C) a second key just for the updater | A |  | Open |
| 4 | How the teacher portal learns the newest version: A) the browser asks GitHub once a day. B) the portal function asks daily and keeps it. C) a feed file from the release workflow | A |  | Open |
| 5 | Student one-press, later: A) the portal runs the repo’s Update kit workflow through the GitHub App, which opens the PR. B) the portal commits the kit straight in. C) never; card and command only | A |  | Open |
| 6 | Where the teacher sees it: A) Home card plus a Version section in Settings. B) Settings only. C) a bar on every page | A |  | Open |
| 7 | Student kit card now: A) status, change notes, Copy command, link to the open Update kit PR. B) status only. C) nothing in the portal | A |  | Open |
| 8 | Teacher drawer and Projects list: A) up to date or behind badge against the newest release. B) keep the plain version | A |  | Open |
| 9 | Refresh bar in the React portal: A) add it now. B) leave it | A |  | Open |
| 10 | Go back: A) the go-back command in the same card. B) a one-press go back with the in-cloud updater later. C) nothing in the portal | A now, B with the updater |  | Open |
| 11 | Notices for the portal: A) the Home card follows your install-time choice; Settings always shows the version. B) always show the card. C) never show the card | A |  | Open |
| 12 | Security releases: A) no special mark. B) a release whose notes start with “Security” shows the card in red and asks once a day | B |  | Open |

## 7. Boundary

**Hard constraints**

- Nothing ever updates by itself. Every update starts with a person’s press or command.
- A portal token can never start an update. Only a signed-in teacher (platform) or the project’s signed-in student (their kit).
- The change-set safety stays: a plan that replaces or removes a data resource is Blocked, with no override in the portal.
- Only released versions are offered. Kit updates go to the preview first; Make live stays a separate press.
- The read-only part adds no AWS resource and no new permission.
- No blue in the new cards; neutral colours from the kit tokens.

**Steps for the read-only part (one PR each, to develop)**

1. React portal loads `app-update.js` (and its version check) like the classic pages.
2. Publish writes the platform version into `version.json` (beside the existing stamp), so the portal does not have to guess it.
3. Teacher Home Updates card and Settings Version section, with change notes, Copy command and go-back command.
4. Up to date or behind badge in the drawer and Projects list.
5. Student kit status card.
6. Tests: version compare, the card hidden when up to date, the card follows the notice choice, screenshots.

**Checkpoints (stop and wait for you)**

- CP0: you pick the decisions above.
- CP1: after step 2, check the version shows on the dev stack.
- CP2: after steps 3 to 5, you check the cards on dev with an old and a new version.
- CP3 (after beta, only on your go): a separate spec for the in-cloud updater, with its exact IAM policy, tested on dev before prod.

## 8. Sources in the repo

`docs/TEACHER_SETUP.md` section 8, `docs/TEACHER_ARCHITECTURE.md` sections 4, 8 and 12, `docs/future/UPDATE_STRATEGY_PLAN.md`, `installer/engine.mjs`, `setup.mjs`, `teacher-package/bin.mjs`, `.github/workflows/release.yml`, `starter/template/tools/update-notice.mjs`, `starter/template/.github/workflows/kit-update.yml`, `starter/mcp/server.mjs`, `web/teacher.js`, `web/app-update.js`, `portal/`, `lambda/portal.py`, `starter/publish-files.mjs`, `admin.mjs`.
