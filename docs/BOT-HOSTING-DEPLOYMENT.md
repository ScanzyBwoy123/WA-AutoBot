# Bot-Hosting deployment guide

WA-AutoBot uses the Baileys WebSocket transport. The Bot-Hosting deployment does not need Chrome, Chromium, Puppeteer, or a Docker runtime.

## 1. Create or select the deployment

Use an **Application** deployment connected to:

- Repository: `ScanzyBwoy123/WA-AutoBot`
- Branch: `migration/baileys-bot-hosting` while testing this migration; use `main` only after the migration is reviewed and merged
- Runtime: **Node.js 22**
- Entry file: **`backend/server.js`**
- Start command: the default Node.js command is suitable

The root install script installs only the backend production dependencies. The React dashboard is built by GitHub Actions and deployed separately to GitHub Pages.

## 2. Environment variables

Keep the existing private values for `ADMIN_API_TOKEN` and `SESSION_SECRET`. Never paste them into chat, screenshots, GitHub source, or frontend build variables.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `ADMIN_API_TOKEN` | Existing private random secret, at least 32 characters |
| `SESSION_SECRET` | Existing different private random secret, at least 32 characters |
| `WA_DATA_DIR` | `/home/container/data` |
| `WA_BAILEYS_DATA_DIR` | `/home/container/data/.baileys_multi_accounts` |
| `RESTORE_WHATSAPP_ON_START` | `false` for initial deployment |
| `ADMIN_ALLOWED_ORIGINS` | `https://scanzybwoy123.github.io` when using GitHub Pages |
| `OWNER_NUMBER` | Optional owner number in international digits-only format |

Bot-Hosting supplies `SERVER_PORT`. Do not create or override it.

The old `PUPPETEER_CACHE_DIR`, `CHROME_BIN`, and `PUPPETEER_EXECUTABLE_PATH` variables are no longer used by the Baileys transport. They can be removed from the Bot-Hosting environment after the new code is deployed.

## 3. Configure the GitHub Pages dashboard

After Bot-Hosting assigns the deployment an HTTPS domain:

1. Open GitHub repository **Settings → Secrets and variables → Actions → Variables**.
2. Add a repository variable named `WA_AUTOBOT_API_URL`.
3. Set it to the full API URL, including `/api`, for example `https://your-deployment-domain.example/api`.
4. Keep `ADMIN_ALLOWED_ORIGINS` set to `https://scanzybwoy123.github.io`.

The Pages workflow passes this value to Vite as `VITE_API_URL`.

## 4. WhatsApp authentication and existing session data

Baileys stores authentication beneath:

```text
/home/container/data/.baileys_multi_accounts/customer-<phone>/
```

The previous `whatsapp-web.js` session directory, `.wwebjs_multi_accounts`, is not read, migrated, overwritten, or deleted. Baileys authentication is a different format and cannot reuse a whatsapp-web.js LocalAuth profile. A WhatsApp account must be linked again through Baileys when the migration is ready for live pairing.

Keep backups of account data and both session directories. Do not delete either directory during deployment or troubleshooting.

## 5. Safe first boot

1. Keep `RESTORE_WHATSAPP_ON_START=false`.
2. Deploy the migration branch to a separate Bot-Hosting application or test deployment if possible. Do not point a test deployment at the same writable session directory as another live deployment.
3. Allow the Node.js dependency installation to finish.
4. In Shell, run `cd /home/container/backend && npm run check:transport`.
5. Start the app only after the transport check passes.
6. Confirm the console reports the HTTP server online and that `/health` returns a healthy response.
7. Sign in to the dashboard and verify its API connection.
8. Only then deliberately start one test account and request a new Baileys pairing code.

The transport check imports Baileys and verifies required exports. It does not connect to WhatsApp, request a pairing code, or touch session folders.

## 6. Feature and migration notes

- Multi-account records, subscription checks, admin API authentication, command routing, and the existing account data format remain in place.
- Baileys uses a separate authentication folder per account.
- Incoming and self-authored messages are normalized for the existing command handlers.
- Status view receipts and status reactions are implemented through Baileys events and APIs, but require a live test before being considered verified.
- Anti-delete recovery can cache ordinary media messages. View-once media is deliberately not exposed through the new message adapter.
- WhatsApp Web.js-specific browser internals and Chromium profile-lock cleanup are no longer part of the active transport.
- Baileys is an unofficial WhatsApp Web protocol library and is not affiliated with WhatsApp. Use it responsibly and follow WhatsApp's terms.

## 7. Pairing and automatic restoration

Keep `RESTORE_WHATSAPP_ON_START=false) until the new backend, persistent storage, admin login, and one deliberate Baileys pairing have been tested. Do not enable automatic restoration just because the HTTP health endpoint is healthy.

Disconnecting a Baileys socket does not delete its saved authentication directory. A logout is different from a disconnect and may revoke the linked device. Never remove the old LocalAuth session directory as part of this migration.

## 8. Free-plan renewal

Check Bot-Hosting's dashboard for the current Free deployment renewal interval and expiry status. Avoid assuming the deployment remains active indefinitely without renewal.
