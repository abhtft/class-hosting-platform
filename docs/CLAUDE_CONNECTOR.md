# Claude connector

A student adds the portal to Claude as a custom connector and signs in with their class token. This first version (a proof) has one
tool, `site_status`. It cannot read, change or publish files. Plan and later phases: `docs/notes/CLAUDE-CONNECTOR-PLAN.md`.

It is **off by default**.

## Switch it on

```
node setup.mjs plan --enable connector
node setup.mjs apply <plan id>
```

No new AWS function or table is created. The portal function gets three routes, and the portal's CloudFront distribution sends
`/mcp`, `/oauth/*` and `/.well-known/oauth-*` to it.

Switch it off again with `node setup.mjs plan --disable connector`, then `apply`. Every connector address then answers "Not found".

## What the student does

1. In Claude: Customize > Connectors > Add custom connector. Address: `https://<your portal address>/mcp`.
2. Press **Connect**. The portal's page opens. Type the class token there (never in a chat).
3. In a chat, switch the connector on and ask: "What is the status of my class site?"

Claude's Free plan allows one custom connector. On a Team plan only an owner can add it.

## How it works

| Step | Address | Note |
|---|---|---|
| Discovery | `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | The first call to `/mcp` answers 401 and names the first one |
| Registration | `POST /oauth/register` | Only Claude's return addresses. Nothing is stored |
| Sign-in | `/oauth/authorize` | The page that takes the token. PKCE (S256) is required |
| Tokens | `POST /oauth/token` | Access token (60 minutes) and a one-use refresh token (30 days) |
| Tools | `POST /mcp` | MCP over Streamable HTTP, stateless, JSON replies |

The lengths are settings (`docs/SETTINGS.md`, group "Claude connector").

## Safety

- The sign-in decides the site. No tool takes a site name.
- The live token record is checked on every call. Revoking or expiring a token ends the connection at once.
- The connector's access token cannot open the student page, and a student page session cannot use the connector.
- A network that types many wrong tokens is paused for a while.
- The connector works only through the portal's CloudFront address.
- Tokens, codes and typed values are never logged.

## Debugging

Look at the portal function's log for lines starting `{"portal": "connector_`.

| Line | Meaning |
|---|---|
| `connector_register_refused` | Claude asked for a return address the platform does not allow. The line shows it |
| `connector_authorize_refused` | The sign-in link was wrong (`reason`) |
| `connector_sign_in_failed` | A wrong token was typed |
| `connector_access_refused` | An access token was expired, revoked or not a connector token |
| `connector_oauth_error` | The token step failed (`error`) |
| `connector_crash` | A bug: `type` and `at` say where |

If Claude cannot add the connector at all, open `https://<portal>/.well-known/oauth-authorization-server` in a browser. It must show JSON.
"Not found" means the switch is off.

## Tests

`tests/test_connector.py` (part of `node tests/run.mjs`).
