# One-repo student site: cloud session, portal token and a Claude plugin (plan)

Status: superseded 2026-12-14 by the site template plan (project files `plans/SITE_TEMPLATE_PLAN.md`, built in [STUDENT_KIT.md](../STUDENT_KIT.md) section 1b): the student repo is now a token-free template and each site is a copy with its own `PORTAL_TOKEN`; the `/new-site` command and the Claude plugin (P2, P3) are dropped. Earlier: P1 in progress (2026-12-08). Decisions: S3 team marketplace; S4 yes, `test_claude`. **S1 and S2 changed by the owner:** students live in a separate repo, not in the platform repo. The platform repo keeps no student code. The first site is a kit project at the root of a new local repo (`D:\Github_Codes\class-student-sites`, one commit `332024e`); the GitHub repo `class-student-sites` could not be created from here (connector has no repo-create permission, and the built-in browser is not signed in to GitHub). The owner creates it; then it is pushed. Consequence: the gitleaks question about `kit-manifest.json` no longer blocks the platform repo.

## 1. The goal in one line

A student (or the owner) gets one GitHub repo. In it, a folder holds one website. The portal token is stored as a secret, never in a file. The site is designed from a Claude cloud session or a desktop Claude Code session, and every push publishes it to the teacher's platform (AWS) through the portal.

## 2. What already exists (verified in the repo, 2026-12-08)

| Need | Already built | Where |
|---|---|---|
| Project layout, rules for the AI | Student kit: `AGENTS.md`, `CLAUDE.md`, frontend + backend, checker | `starter/template/`, `starter/rules/`, `docs/STUDENT_KIT.md` |
| Publish without a laptop | GitHub Action on push to `main`, uses repo secret `PORTAL_TOKEN` | `docs/STUDENT_KIT.md` section 1 |
| Publish from a laptop | `npm run login` stores the token in git-ignored `.env.local`, then `npm run deploy` | `docs/STUDENT_KIT.md` section 1 |
| Check before deploy | `npm run check` (blocks secrets, bad layout, non-stdlib imports) | `starter/template/tools/check.mjs` |
| AI tools (init, check, deploy, status, logs) | `class-platform-mcp` package, pinned version | `starter/mcp/`, `docs/STUDENT_KIT.md` section 4a |
| Platform limits and features per student | `status` tool reads them live from the portal | `docs/STUDENT_KIT.md` section 1a |
| Source sync without GitHub | Project sync (`push`, `pull`) | `docs/PROJECT_SYNC.md` |

Checked by reading: the GitHub connector is signed in as `AniveshPanjiyar`. `origin` is `abhtft/class-hosting-platform`, and the connector can read that repo. So the cloud session can reach the code. Writing to it still needs the connector's write access, to be confirmed in P1.

No Claude Code plugin manifest (`.claude-plugin/`) exists in the repo yet. The `plugin-authoring` skill is for desktop "mods", not for Claude Code plugins, so the plugin in section 4 is new work.

## 3. Answer: is it doable?

Yes, and most of the pieces are built. What is missing is:

1. **A safe token path for cloud sessions.** Cloud sessions have no `.env.local` that survives, so the token must come from a secret (GitHub repo secret `PORTAL_TOKEN`, or the cloud environment's secret store). It must never be written into a folder in the repo.
2. **One scaffold command** that creates the site folder in the repo from the kit, with no token in it.
3. **A Claude Code plugin** that bundles the rules, the scaffold command and the MCP server, so the same setup works in desktop and cloud.
4. **Proof in a cloud session** that a push deploys. Not verified yet.

Open risks, not verified in this repo: whether Claude Code cloud sessions load plugins and environment secrets the way desktop does; whether `class-platform-mcp` runs unchanged there (it is a Node stdio server). These are P1 checks.

## 4. Design

### 4.1 The repo layout

```
<repo>/
  sites/<site-name>/          one website: frontend/, backend/, platform.json, AGENTS.md, .github/workflows/deploy.yml
  README.md                   how to start a new site (no token here)
  .gitignore                  .env, .env.local, .class-storage/, .class-knowledge/, node_modules
```

Rule: the token is **never** in any file of the repo. `portal-deploy.mjs` already reads `PORTAL_TOKEN` from the environment. The checker already refuses `mds_...` in files.

### 4.2 Where the token lives

| Place | Used by | How it is set |
|---|---|---|
| GitHub repo secret `PORTAL_TOKEN` | the deploy Action on push | GitHub > Settings > Secrets. The owner pastes it there, not in chat |
| Cloud environment secret | a cloud session's own `deploy` command | Claude cloud environment settings (to verify) |
| `.env.local` (git-ignored) | desktop `npm run deploy` | `npm run login`, the student types it hidden |

If a token is ever pasted into chat, it must be treated as exposed and rotated in the portal.

### 4.3 The scaffold command (`/new-site <name>`)

1. Validates the name (lowercase, digits, dashes).
2. Creates `sites/<name>/` from the kit template (the same files `init_project` writes today).
3. Adds the deploy workflow that uses `PORTAL_TOKEN`.
4. Prints the one thing the owner must do: add the secret `PORTAL_TOKEN` to the repo. It does not ask for the token itself.
5. Runs `npm run check`.

It reuses `init_project` logic. It writes no token and calls no AWS API.

### 4.4 The Claude Code plugin

Name: `class-platform-site` (working name).

```
class-platform-site/
  .claude-plugin/plugin.json   name, version, description
  skills/class-platform-rules/SKILL.md     the AGENTS.md rules and the design rules, read when building a site
  commands/new-site.md         the /new-site command (4.3)
  commands/publish.md          check, then push, then read the deploy result
  .mcp.json                    class-platform-mcp, pinned version (no token inside)
```

Why a plugin and not just the kit: the plugin is installed once and works in desktop Code and in cloud sessions, and its rules are updated by a version bump. The kit keeps its own copy of the rules, which the existing test keeps identical.

### 4.5 Design rules for the website

The skill tells the AI what the teacher platform allows (from `AGENTS.md`): static frontend plus one backend function, standard library only, relative `/api` calls, 27 s and 3008 MB limits, 50 MB zip, no database, AI only through the backend, secrets only in portal variables. It also says to check the features first (`status`) and build without any feature that is off.

## 5. Decisions needed from the owner

- **S1. Repo layout:** one repo with many sites in `sites/<name>/` (4.1), or one repo per site?
- **S2. Repo owner:** create the new repo under `AniveshPanjiyar`, or use `abhtft/class-hosting-platform`? (The connector can read `abhtft`; write access is not verified.)
- **S3. Plugin scope:** personal plugin for your Claude only, or a team marketplace for students too?
- **S4. Test site:** may P1 publish a test site to `test_claude` on the live platform? It creates no AWS resource, only a site upload through the portal (the memory note says `test_claude` is the real test bed).

## 6. Phases and "done" criteria

| Phase | Work | Done when |
|---|---|---|
| P0 | Owner decides S1 to S4 | Written answers recorded here |
| P1 | Prove the path by hand: new repo, `PORTAL_TOKEN` secret, one push, site live. Also check: cloud session loads the plugin and environment secret; `class-platform-mcp` runs there | One push deploys a site to `test_claude`; the Action run is green; the live URL answers. Cloud check result written in `docs/RUNBOOK.md` |
| P2 | `/new-site` scaffold command, token-free | Creating a site gives `sites/<name>/` that passes `npm run check`, and `grep` finds no `mds_` in the repo |
| P3 | Claude Code plugin (4.4) | Installs in desktop Code and in a cloud session; the rules skill is used when asked to build a page |
| P4 | Docs: `STUDENT_KIT.md` (cloud path), `RUNBOOK.md` (secret setup), `DECISIONS.md` (S1 to S4), `CHANGELOG.md` | A new person can set up a site from the docs alone |
| P5 | Full live test after all phases, once: build a real page from a cloud session, push, see it live | Owner confirms the page works on the live URL |

Per the global rules: smoke checks at the end of each phase; full live test once at P5. P1 and P5 publish to the portal, and P1 is run only after the owner's yes (S4).

## 7. Security notes

- No token in any file, commit, board, memory or chat reply.
- Plugin files contain no token and no account id.
- The Action uses the repo secret only; forks do not get it (GitHub default).
- Publishing is outward-facing: each publish needs the owner's yes before it runs.

## 8. What this plan does not cover

- Changing the teacher's AWS infrastructure (no new AWS resource is planned).
- Student-to-student sharing of a repo.
- The Studio app (separate repo).
