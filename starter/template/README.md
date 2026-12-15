# My class project

A website (`frontend/`) and one backend function (`backend/`), hosted on your class platform. Deploy it with one command, or push to GitHub and it deploys by itself.

## Start in 6 steps

1. **Get your token** from your teacher and sign in to the portal (it shows your site address).
2. **Open this folder in your AI editor** (Antigravity, Cursor, VS Code, Claude Code, ...). It already contains the platform's rules (`AGENTS.md`).
   If your assistant seems unaware of them, tell it: *"Read AGENTS.md and follow it."*
3. **Tell the AI what to build.** Ideas to copy are in `PROMPTS.md`.
4. **Try it on your computer:** `npm run dev` (open http://localhost:3000). The AI answers are an offline mock here, so nothing is spent.
5. **Put it online, no GitHub needed:**
   ```
   npm run login      (once per project: paste your token, it is hidden and saved in this project's .env.local only)
   npm run check
   npm run deploy
   ```
   Your site is live at the address the portal shows. Run `npm run deploy` again after each change.
   Prefer to just ask your AI editor? In VS Code open the Chat in Agent mode and start the `class-platform` tool server (this folder has it ready); in Antigravity run `npm run mcp-config` and paste what it prints. Then say "publish my site" (it still asks you first).
6. **Optional: automatic deploy from GitHub.** Create a GitHub repository for this folder, then repository > *Settings* > *Secrets and variables* > *Actions* > *New repository secret*, name `PORTAL_TOKEN`, value = your token. Then push again.
   Push to `main`; the **Actions** tab turns green when your site is live. Never write your token into a file yourself: `npm run login` stores it safely.

## Good to know

- **Your teacher decides which features you have.** The backend, the class AI, class storage and your own domain are each switched on by your teacher, per student. Run `node portal-deploy.mjs status` (or ask your AI editor "which features do I have?") to see what is on. If the backend is off, `npm run deploy` still publishes your website and skips `backend/`.
- **Every app has a Help page and Feedback button:** `frontend/src/HelpPage.tsx` tells visitors what your app does, how to use it, what is stored, and who to ask; `frontend/src/FeedbackButton.tsx` opens the platform's Feedback form (type, part of the site, summary, details, page details; English or Hindi). The platform keeps the messages, with or without a backend, and you read them in the portal; your teacher can switch the form off. Keep both and fill in `HelpPage.tsx` for your app (`npm run check` requires them).
- **The backend is small on purpose:** one function, Python's standard library or Node's built-ins only (no package installs), 27 seconds per request, no SQL database. Your AI editor knows these limits from `AGENTS.md`; if it suggests Express, Flask or a package, remind it.
- **Your token belongs to this project.** Run `npm run login` once in each project. A lost token cannot be shown again: ask your teacher for a new one.
- **The kit changes only when you choose.** A deploy never changes it. `npm run kit` shows your kit and the newest released one; `npm run kit update` takes it (every replaced file is first saved in `.kit-backup/`; `--to <version>` picks another released version, `--pin 2.21` stays on one line). Your own code in `frontend/` and `backend/` is never touched. Do not edit the kit's files.
- **No install at all?** Build your site anywhere and drag the build folder (or a zip) onto the portal's student page.

## What is where

| Path | What it is |
|---|---|
| `frontend/` | your website (React + Vite). Calls the backend with `fetch('/api/...')` |
| `backend/` | your function (Python). `app.py` has the routes; `class_ai.py` is the class AI helper (do not edit) |
| `variants/node-backend/` | the same backend in Node, if you prefer JavaScript (see `AGENTS.md`) |
| `tools/` | `npm run dev`, `npm run check`, `npm run doctor` (and `npm run login`, `npm run deploy` at the project root) |
| `.github/workflows/deploy.yml` | the automatic deploy |
| `AGENTS.md` | the rules your AI assistant follows |

## Need help?

- `npm run doctor` checks your computer (Node 22, Python 3.12, git).
- `npm run check` tells you exactly what to fix before pushing; paste its output to your AI assistant.
- `npm run check:visit` opens your app in a real browser like a visitor (phone and computer, light and dark) and gives a visitor score with the three fixes that would help most. The first run downloads its browser tools (once).
- The portal's **Backend** card has the logs and your AI allowance.
