# Claude connector for students: build and publish from a chat (plan)

Status: approved 2026-12-08 with the recommendations for C1 to C4. P1 deployed 2026-12-08 and proven 2026-12-09: added in claude.ai, signed in with a test student's token, the chat showed the site status. P2 built 18 Dec 2026 (`lambda/connector_site.py`, label `F-beta-onboarding`): publish goes to the preview only, and Make live stays in the portal. P3 and P4 not started. One change from section 3: no new Lambda function; the connector is served by the portal function (`DECISIONS.md`).
Decided by the owner: option A. A student needs only Claude and their portal token. No GitHub, no laptop.

## 1. What the student does

1. Once: in Claude, Customize > Connectors > Add custom connector, paste `https://<portal address>/mcp`.
2. Click **Connect**. A portal page opens; the student enters their token there. The token never appears in the chat.
3. Say "build me a site about ...". Claude writes the pages, saves them, and publishes when the student says yes.
4. Later, in any new chat: "change the heading on my site". Claude reads the saved files first.

## 2. What the connector offers Claude

| Tool | What it does |
|---|---|
| Site rules and status | The platform's limits, which features the teacher switched on, the site address, token expiry |
| Read files | List and read the saved source of the site |
| Save files | Add, change or delete files in the saved draft. Nothing goes live |
| Publish | Puts the draft live. Always asks the student first |
| Undo | Brings back the previously published version |
| Logs | Backend errors (phase P3) |

## 3. How it fits the platform

| Part | Plan |
|---|---|
| Address | `/mcp` and the sign-in paths on the existing teacher portal domain |
| Server | One new small Lambda function, stateless, using the MCP Streamable HTTP transport |
| Sign-in | OAuth with PKCE. The sign-in page checks the token the same way `student_login` does (`lambda/portal.py`) |
| Saved files | Reuse project sync storage (`lambda/projects.py`) |
| Publishing | Reuse the existing publish and backend publish code (`lambda/app.py`, `lambda/backends.py`), not a second copy |
| Network | New routes on the existing portal CloudFront distribution (`template.yaml`) |

## 4. Limits of the first version

- Plain HTML, CSS and JavaScript. No React and no build step, so this is not the full student kit.
- Text files only. Photos stay on the portal's upload or an outside link.
- Starting limits: 50 files, 200 KB each.
- Optional backend: one Python file with the kit's helpers, standard library only, and only if the teacher switched backends on.

## 5. Safety rules

- The connection stops working when the token is revoked or expires. Checked on every call.
- A student can reach only their own site. The sign-in decides the site; no tool takes a site name.
- Only Claude's published sign-in return address is accepted.
- Wrong tokens on the sign-in page are rate limited. Tokens and codes are never logged.
- Publishing replaces the whole site. If the live site was published by the kit or by drag and drop, say so clearly and ask again before replacing it.
- The teacher has a switch for the connector, off by default.

## 6. Decisions needed

| Id | Question | Recommendation |
|---|---|---|
| C1 | How does the student sign in? | Portal token. Google sign-in can come later |
| C2 | First version: plain pages only? | Yes |
| C3 | Backend in the first release? | Yes, but only after plain pages work (P3) |
| C4 | Who gets it? | A class-wide teacher switch, off by default |

## 7. Phases

| Phase | Work | Done when |
|---|---|---|
| P1 | Proof: sign-in and one status tool | The connector is added in Claude, a test token is accepted, and the chat shows that student's site address |
| P2 | Save, read, publish and undo for plain pages | From a phone, `test_claude` gets a new page live, changed in a second chat, then undone |
| P3 | Python backend and logs | A form on the page gets an answer from `/api`, and an error shows up in the logs |
| P4 | Teacher switch, student one-page guide, `ARCHITECTURE.md`, `DECISIONS.md`, `RUNBOOK.md`, `CHANGELOG.md` | A new student connects using only the guide |

P1 is the risky part (sign-in) and is tested at once. Full live test once after P4.
Build on `feat/claude-connector` in a worktree. Run Checkov before each deploy.

## 8. Cost and risks

- Cost: a Lambda function and a few records in existing storage, paid per use. Expected to be very small for one class; not measured. **Every deploy needs the owner's yes.**
- Not checked: how much file text Claude can send in one tool call. P2 measures it.
- Students need a Claude plan that allows a custom connector. Free allows one. On Team plans an owner adds it for everyone.
- A student who leaves a chat open can be asked to publish by mistake; the confirmation and undo cover this.

## 9. Not in this plan

- React and the full kit from a chat, GitHub history, custom domains.
- The `new-site` GitHub button (`STUDENT-SITE-BUTTON-PLAN.md`), which stays as an option for GitHub users.
