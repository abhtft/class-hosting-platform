# The workflow engine on your laptop

n8n, its PostgreSQL database and a small bridge to the platform's job queue, in Docker. Full design and the testing guide: `docs/WORKFLOW_ENGINE.md`.
Nothing here is open to the internet: the bridge only makes outbound calls, PostgreSQL and the bridge publish no port, and n8n's editor listens on this machine only.

## Once (E0)

1. Install Docker Desktop (WSL 2 backend on Windows) and set it to start when you sign in.
2. Power settings: never sleep while plugged in. The jobs wait safely in the queue while the laptop sleeps, but they only run while it is awake.
3. Turn on BitLocker (decision D13): flow data and the `.env` keys are on this disk.
4. Install Tailscale on the laptop and your phone, signed in to the same account (decision D10). Then, on the laptop:
   ```bash
   tailscale serve --bg 5678
   ```
   opens the n8n editor at `https://<laptop name>.<tailnet>.ts.net` on your own devices only. Never use `tailscale funnel`, which would make it public.

## Start (E2)

1. Platform side first (dev `zz-` stack): `docs/WORKFLOW_ENGINE.md`, Setup, steps 1 to 4.
2. Copy `.env.example` to `.env` in this folder and fill it in. Pick a current n8n release for `N8N_VERSION` and keep it pinned; update it monthly.
3. Start:
   ```bash
   docker compose --env-file .env up -d --build
   docker compose logs -f bridge     # "started", then a heartbeat every minute
   ```
4. Open the editor (http://localhost:5678 on the laptop, or the Tailscale address), create the owner account, then Workflows → Import from file →
   `/flows/hello.json` (the folder is mounted read-only into n8n), and switch the workflow to **Active**.
5. Run CP2 from the testing guide.

## Day to day

| Task | Command |
|---|---|
| See the bridge | `docker compose logs -f bridge` |
| Stop / start | `docker compose stop` / `docker compose start` |
| Update n8n | change `N8N_VERSION` in `.env`, then `docker compose pull n8n && docker compose up -d` |
| New engine secret | `node tools/engine_ctl.mjs secret --stack <stack> --rotate`, put it in `.env`, `docker compose up -d bridge` |
| Lost queue key | `node tools/engine_ctl.mjs bridge-user --stack <stack> --new-key`, put it in `.env`, delete the old key in IAM |

## Writing a flow

- The webhook path is the job type (`/webhook/hello` for type `hello`). Its first step checks the bridge's signature: copy the Code node from `flows/hello.json`.
- Report back by POSTing to `http://bridge:8080/events/<job id>` (`docs/WORKFLOW_ENGINE.md`, "Event"). Give each event its own `event_id` and each action an
  `action_id` that starts with the job id.
- Never send anything to a customer from a flow. Ask the platform with an action; today only `owner_note` exists.
- Keep keys in `.env` and read them with `$env`. Only Gemini and OpenRouter keys belong here (D11, D12): never WhatsApp or Chatwoot keys.
- Run history is kept 14 days (D13).
