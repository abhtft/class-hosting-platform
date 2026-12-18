# Beta onboarding for colleagues

How a colleague gets from "can I try it?" to a published site, with one press from the teacher. Plan: the Claude Doc "Beta onboarding for colleagues: today's flow and the simplest path" (all picks taken 16 Dec, D7 changed 17 Dec).

## The path

1. The colleague opens the portal, signs in with Google and asks for a project (Request a new project).
2. The teacher presses **Accept** (or **Accept with changes** for the beta settings) in the Inbox. That one press makes the site, applies the features and lets the account in. No repo, no token to send.
3. The colleague's project card now shows **You're approved. Start building.** and asks **Where will you build?**
   - **Phone (Claude app):** add the portal's connector address (`<portal>/mcp`) in Claude, press Connect, paste the token copied from the card on the portal page that opens, then say in a chat what to build. Claude saves the pages and publishes them to the preview. Needs the Claude connector switched on (`node setup.mjs plan --enable connector`); while it is off, the phone door says so and points to a computer.
   - **Computer:** download the starter kit, open it in Claude Code, Antigravity, Cursor or VS Code, run `npm run login` and paste the token from the card, then `npm run deploy` (or tell the AI "publish my site").
4. With the preview on (`PreviewEnabled=true` and kit 2.23.0), the work lands on the preview address. The colleague checks it and presses **Make live** on the card. Only a person makes a site live.
5. After the first publish the panel folds to one line, "How to build and publish". **Other ways** holds the one-command editor setup and a pointer to GitHub auto-deploy (Open, then Start here).

GitHub is not needed in any of these. The choice of phone or computer is remembered in that browser.

## What changed on the pages

| Page | Change |
|---|---|
| Student home, project card (`web/google.js`, `web/start_panel.js`) | The start-here panel with the two doors, shown until the first publish (a live deploy, a preview publish or a Make live), then folded |
| Request a new project | The Playground box shows only once the class GitHub App is stored (`node admin.mjs github-setup`) |
| Start here, after Open (`web/github.js`) | One recommended path (the starter kit, open); the editor command and GitHub auto-deploy, with the older downloads, folded under **Other ways** |

The phone door checks whether the connector is on by reading its public discovery address (`/.well-known/oauth-authorization-server`), which answers 404 while the switch is off.

## The Playground as an extra

The Playground stays for colleagues who already pay for Claude and want the full kit and GitHub history (decision D14). Keep `playground.autoOn` false and switch it on per project. It gets its own dev test with a `zz-pg1` project before anyone uses it (the plan's boundary step 6).

## Rollout (decision D9)

1. Dev test with a `zz-beta1` project (the plan's dev test run, 12 lines).
2. Release 2.23.0 and switch the preview on for the live platform (`docs/PREVIEW.md`), then the connector.
3. Set Google sign-in to request mode. Try it yourself with a second Google account.
4. One or two colleagues, then the rest.

## Not in this change

- A one-press beta preset in Accept with changes (D6). Today the teacher sets the days and caps in that dialog by hand.
- Pairing with `npm run login -- --google`: the student page no longer takes a pairing code (`docs/DECISIONS.md`), so the computer door uses `npm run login` with the token from the card.
