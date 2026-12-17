# Playground, second mode: save the project in AWS instead of GitHub

**Status:** Planned · decide whether to build phase A. *(Checked 2026-12-18; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: plan only, nothing built.** Written 2026-12-12 after the owner asked whether the Playground could keep a project's files in AWS (the project sync built in version 2.3.2) instead of a GitHub repo, as a per-project choice in the teacher portal, **without removing the GitHub mode**. Builds on [PLAYGROUND_PLAN.md](../archive/plans/PLAYGROUND_PLAN.md), [../PLAYGROUND.md](../PLAYGROUND.md) and [../PROJECT_SYNC.md](../PROJECT_SYNC.md).

## 1. The short answer

**Storage in AWS: yes, it already exists.** Project sync (`lambda/projects.py`) stores every project's source files in the platform bucket (`projects/`), with a manifest, revisions, conflict checks, 180 days of history, and a teacher Projects tab that can read, restore and freeze. No GitHub, no extra AWS resource.

**The hard part is not storage. It is the three things GitHub gives the Playground for free:**

| GitHub gives | Used for | AWS-mode replacement |
|---|---|---|
| Codespaces, github.dev, Claude Code on the web | An editor in the browser, nothing to install | Nothing exists today. Cloud9 closed to new customers (July 2024) and CodeCatalyst (Nov 2025). Would have to be built (section 3, phase B) |
| GitHub Actions | Runs `npm install` + `npm run build` (the kit is React + Vite) and then `portal-deploy.mjs` | Today the build runs on the student's computer. In a browser-only mode it needs a build runner: AWS CodeBuild |
| Claude Code / Copilot agents on the repo | The AI that writes the app | The student's own AI editor on their computer (works today), or a new AI panel in the browser editor using the class AI |

So the answer depends on **where the student types**:

- **On their own computer (any AI editor, including Claude Code in a terminal):** AWS mode is almost free to build, because the kit already has `npm run pull`, `npm run push` and `npm run deploy`. This is phase A.
- **In the browser only (the real Playground promise, nothing to install):** it is a new product inside the platform (editor + build runner + AI panel). Feasible, but weeks of work, and the AI will be weaker than Claude Code or Copilot. This is phases B and C.

**Recommendation: phased.** Build phase A now (small, no AWS change). Keep GitHub as the zero-install browser path. Decide on phase B after the beta, once we see how many students have no computer and no GitHub.

## 2. What exists today (checked in the code, 2026-12-12)

| Piece | What it does | Where |
|---|---|---|
| Project files | Content-addressed blobs `projects/<p\|t>/<name>/blobs/<sha256>` in the platform bucket; manifest + revision in the tokens table; history 180 days | `lambda/projects.py`, [PROJECT_SYNC.md](../PROJECT_SYNC.md) |
| Student routes | `GET /api/student/projects[/{id}]`, `POST .../download`, `.../prepare`, `.../commit` (conditional write, 409 on conflict) | same |
| Kit commands | `npm run pull`, `push`, `project`; auto-save after every deploy; editor (MCP) tools `push_project`, `pull_project` | kit `tools/`, `portal-deploy.mjs` |
| Teacher | Projects tab: files, who changed what, restore an old version, freeze, clean up, delete, team projects | `web/teacher.js` |
| Publishing | Built files go up from the computer (`portal-deploy.mjs`) or the browser upload page (a build folder or zip) | `student/portal-deploy.mjs`, `web/student.js` |
| Limits | 500 files, 5 MB a file, 50 MB a project, 150 MB of versions | `lambda/projects.py` |

What is **not** there: no editor in the browser, no build on the server, no way to open a synced project from the Google project card.

## 3. The phases

### Phase A: "Save in AWS" mode, students work on their computer (recommended now, about 2 days)

- **Teacher:** the project drawer's Playground section gets a choice **Where to save: GitHub / AWS**. Default: GitHub when a GitHub App is stored, otherwise AWS. Stored on the project (`playground.mode`). Switching never deletes anything (section 5).
- **Student card (AWS mode):** instead of "Connect GitHub / Make my playground", three steps: **Download the kit**, **`npm run login`** (with the person's own project token, already on the card), **`npm run pull`**. Then any AI editor, including Claude Code, Cursor, VS Code + Copilot, Antigravity. `npm run deploy` publishes and auto-saves to AWS.
- **First pull:** a new project has no files in AWS yet. The kit already has the starter, so the first `npm run deploy` (or `push`) seeds it. No server change.
- **Teacher sees the code** in the Projects tab (already built).
- **Work:** card and drawer UI (`web/playground.js`, `web/playground_admin.js`), one field on the project, routes accept the mode, tests, docs. No kit change, no AWS change.

Honest limits: this is not zero-install (the student needs a computer with Node), and the student still pastes their own project token once into `npm run login` on that computer. No GitHub account or GitHub token is needed, but a fully token-free experience only comes with the browser editor in phase B, where the Google sign-in is enough.

### Phase B: browser editor + server build (only if needed after beta, about 2 to 3 weeks)

- **Editor page** in the portal (`web/editor.html`): file tree + CodeMirror 6 (MIT licence, small). Opens from the project card with the Google sign-in; reads and writes through the existing project-sync routes, so conflicts, history and teacher restore come for free. Small glue: the Google session gets the same project rights as the person's token.
- **Publish button:** starts an **AWS CodeBuild** run that downloads the project's files from `projects/`, runs `npm ci` + `npm run build` with the kit's checks, and publishes through the existing publish path with a 30-minute deploy token (the same idea as the GitHub `mdg_` token). The page shows the build log.
- **Preview:** a build to a private preview address, not the live site.
- **Why not in-browser Node (WebContainers):** StackBlitz requires a paid commercial licence for production use. Building on CodeBuild avoids that.
- **Why not a hosted VS Code per student (code-server on EC2/Fargate):** a machine per student is costly, slow to start and a large security surface.

### Phase C: AI in the browser editor (after B, about 2 weeks)

A chat panel that reads the project files and proposes edits as diffs the student accepts, using the class AI (`ai_proxy`, the student's existing AI budget). It follows `AGENTS.md` and `INTERVIEW.md` like the kit. Expect it to be clearly weaker than Claude Code or Copilot in an editor: one prompt at a time, no terminal, no tests run by the AI.

## 4. AWS changes and cost

| Phase | AWS change | Cost |
|---|---|---|
| A | None | None beyond today's project-sync storage (cents) |
| B | One CodeBuild project, its role (read `projects/<name>/*`, write logs, nothing else), a small "start build" route on the portal function with `codebuild:StartBuild` on that project, a preview prefix | CodeBuild Lambda compute (arm, 1 GB) about $0.0006 a minute, EC2 `general1.small` $0.005 a minute; free tier 6,000 Lambda-seconds or 100 small minutes a month. A 2 to 3 minute build costs well under 2 cents. A class of 30 publishing 10 times a day for a month: a few dollars at most. A monthly cap setting like the Worker's |
| C | None new (class AI already exists) | Bedrock tokens, inside each student's existing AI budget |

Sources: [CodeBuild pricing](https://aws.amazon.com/codebuild/pricing), [Cloud9 history](https://docs.aws.amazon.com/cloud9/latest/user-guide/history.html), [CodeCatalyst migration](https://docs.aws.amazon.com/codecatalyst/latest/userguide/migration.html), [WebContainers licence](https://webcontainers.io/enterprise).

## 5. Risks: what GitHub gives that AWS mode does not

| Topic | GitHub mode | AWS mode |
|---|---|---|
| Version history | Full Git: every commit, diff, blame, branches, revert | Whole-file history per push (180 days), teacher can restore one file. No branches, no line diff |
| Collaboration | Branches, pull requests, review, line-level merge | Whole-file conflicts: push stops, student picks a copy (`.theirs`). Fine for 1 to 3 people, painful for bigger teams |
| Editors | Codespaces, github.dev, Claude Code on the web, any desktop editor | Phase A: desktop editors only. Phase B/C: our own simple editor |
| Ownership | The student can take the repo with them (hand-over) | The files stay on the platform; export is a zip download (add it in A if wanted) |
| Learning value | Students learn Git and GitHub, a real-world skill | Simpler, but no Git |
| Security | Untrusted `npm install` runs on GitHub's machines | Phase B runs student code in our AWS account: the CodeBuild role must have no rights beyond its own project folder and logs, no VPC, a short time limit, and npm packages are still a supply-chain risk |
| Privacy | Teacher sees the repo as org owner | Teacher reads files in the Projects tab (already true; students are told) |
| Lock-in | None | Files leave only through `pull` or an export |

**Switching mode on a project:** nothing is moved or deleted. GitHub to AWS: the repo stays (the teacher can archive it); the student runs `npm run push` once from a clone to seed AWS. AWS to GitHub: "Make my playground" makes the repo from the kit as today; copying the AWS files into it is a later option.

## 6. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| D1 | Build phase A now (AWS mode = project sync + desktop editor, no browser editor)? | **Yes** |
| D2 | Default mode for a new project | GitHub when a GitHub App is stored, otherwise AWS |
| D3 | Phase B (browser editor + CodeBuild) | **Decide after beta**, based on how many students have no computer or no GitHub |
| D4 | When switching mode, copy files across automatically? | No for now; manual `push` or a new playground |
| D5 | Add a "Download project as zip" button for students in AWS mode | Yes, small, part of A |
