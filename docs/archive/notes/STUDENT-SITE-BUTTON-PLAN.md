# "New student site" button (plan)

> **Archived 2026-12-13.** Dropped: replaced by the Playground (10 Dec), nothing built from this note. What is true today: [PLAYGROUND.md](../../PLAYGROUND.md). Kept as the record of what was decided and why; git keeps the history.

Status: replaced by [../future/PLAYGROUND_PLAN.md](../plans/PLAYGROUND_PLAN.md) (2026-12-10), where the portal creates the repo itself. Nothing built. For student self-service the owner chose a Claude connector instead (`CLAUDE-CONNECTOR-PLAN.md`). This button stays an option for GitHub users.

## 1. Goal

For a new student, from a phone or any browser: type the portal site name, paste the token, start building in a cloud session. No laptop.

## 2. What the owner does per student

| Step | Where | Action |
|---|---|---|
| 1 | Teacher portal | Create the student. Note the site name (prefix) and the token |
| 2 | GitHub, repo `new-site` > Actions | Run **New student site**, type the site name |
| 3 | Link shown by the run | Save the token as the **repository** secret `PORTAL_TOKEN` |
| 4 | claude.ai/code | Open a session on the new repo and say what to build |
| 5 | Pull request | Merge. The site publishes itself |

After the first deploy, check the log line `Signed in as <name>`. The token decides which site is published, not the repo name.

## 3. Already proven (2026-12-08, repo `margdarshak-sites/claude1`)

- A push to `main` publishes the site using `PORTAL_TOKEN`.
- A cloud session made a change, opened a pull request, and the merged change reached the live site.
- An **environment** secret does not work. It must be a repository secret.

## 4. What gets built

| Piece | Content |
|---|---|
| Template repo | `margdarshak-sites/class-student-sites`, refreshed to the portal's current kit and marked as a GitHub template. No secrets in it |
| Button repo | `margdarshak-sites/new-site` (private): one manually run workflow and a short README |
| Workflow | Check the site name, refuse an existing repo, create a private repo from the template, show the secret link and the next steps. Log each step |
| Creator credential | Secret `SITE_CREATOR_TOKEN` in `new-site` only. The owner creates and saves it |

Site name rule, the same as the portal's (`lambda/portal.py`, `SLUG_RE`): 1 to 30 lowercase letters, digits or `-`, not starting with `-`.

The student's token never passes through the button. Workflow inputs are visible in GitHub, so a token must never be one.

No new AWS resource and no platform code change.

## 5. One-time setup by the owner

1. Create a fine-grained access token (resource owner `margdarshak-sites`, all repositories). Use the narrowest permissions that can create from a template: "Repository creation: write" with "Contents: read" if GitHub offers it, otherwise "Administration: write" with "Contents: read".
2. Save it as `SITE_CREATOR_TOKEN` in `new-site`.
3. Confirm that Claude's GitHub app on the org covers **all repositories**.

## 6. Decisions needed

| Id | Question | Recommendation |
|---|---|---|
| D1 | Credential: fine-grained token or GitHub App? | Token. Simpler to set up. It expires (choose up to one year) and must be renewed |
| D2 | Template: reuse `class-student-sites` or a new repo? | Reuse it |
| D3 | Block a deploy when the token's account differs from the repo name? | Later. It changes the kit's deploy files, which is a platform release |
| D4 | Who may run the button? | The two org owners only. Never add a student to `new-site` |

## 7. Phases

| Phase | Work | Done when |
|---|---|---|
| P1 | Refresh the template with the portal's current kit, mark it as a template | A repo made from it passes `npm run check` and the first deploy reports no outdated kit files |
| P2 | Create `new-site` and the workflow; owner adds the credential | A test name creates a private repo; a bad name and an existing name are refused |
| P3 | One full run from a phone with a test student: button, token, cloud session, merge | The change is live on the test student's site |
| P4 | Docs: `STUDENT_KIT.md`, `RUNBOOK.md`, `DECISIONS.md`, `CHANGELOG.md` | A new person can add a student from the docs alone |

## 8. Risks and open points

- The creator credential can manage repos across the org. Keep this org for student sites only.
- Not checked: whether a newly created repo appears in claude.ai/code without any extra step. P3 checks it.
- The template ages as the kit changes. A deploy updates kit files only inside the build run, not in the repo. Refresh the template with each kit release.
- A wrong token publishes over another student's site until D3 is built.
- Private repos use the org's monthly GitHub Actions minutes. Check the billing page before adding many students.

## 9. Not in this plan

- The teacher portal creating the repo and saving the token by itself (the next step after this proves useful).
- Giving students their own GitHub access to their repo.
