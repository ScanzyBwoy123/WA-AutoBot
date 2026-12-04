# Bot-Hosting deployment guide

This repository is prepared for Bot-Hosting's Node.js application runtime. The guide does not assume that a deployment has already been created.

## 1. Create or select the deployment

Use an **Application** deployment connected to:

- Repository: `ScanzyBwoy123/WA-AutoBot`
- Branch: `main`
- Runtime: **Node.js 22**
- Entry file: **`backend/server.js`**
- Start command: leave the runtime's **Default** command in place initially.

The repository root `package.json` postinstall installs backend dependencies, installs frontend dependencies, and builds the React dashboard into `frontend/dist`. The Node.js runtime installs the root package before starting the entry file. The backend serves that built dashboard from the same origin, so the dashboard's default `/api` URL points to this backend.

Do not select a Docker runtime or assume the repository's `Dockerfile` is used by a standard Node.js Application deployment. The Dockerfile installs system Chromium with apt; that installation only applies when a platform actually builds the Dockerfile.

## 2. Add environment variables

Add these in the deployment's Environment tab. Mark secret values as **Secret**.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `ADMIN_API_TOKEN` | A new, private random value (at least 32 characters) |
| `SESSION_SECRET` | A different new, private random value (at least 32 characters) |
| `WA_DATA_DIR` | `/home/container/data` |
| `PUPPETEER_CACHE_DIR` | `/home/container/backend/.puppeteer` |
| `RESTORE_WHATSAPP_ON_START` | `false` for the first boot |
| `ADMIN_ALLOWED_ORIGINS` | Exact frontend origin(s), comma-separated; leave empty if the dashboard is served from this same deployment |
| `OWNER_NUMBER` | Optional owner number in international digits-only format |

Do not put real secrets in GitHub, source files, screenshots, or chat messages. Do not reuse the same value for the admin token and session secret.

Bot-Hosting supplies `SERVER_PORT` as a system variable. Do not create or override it. The server already listens on `SERVER_PORT` and binds to `0.0.0.0`.

## 3. Persistent data

With `WA_DATA_DIR=/home/container/data`, the application stores account records, settings, admin warnings, and WhatsApp Web.js session profiles beneath the deployment's writable data directory. Keep this directory when updating code. Do not delete or replace `.wwebjs_multi_accounts` after pairing: it contains WhatsApp authentication state.

Bot-Hosting documents that deployment files live under `/home/container`, are backed up automatically, and remain separate from the system filesystem. Keep a separate backup of important session and account data as well.

## 4. First boot checks

1. Start the deployment with `RESTORE_WHATSAPP_ON_START=false`.
2. Wait for dependency installation to finish.
3. Confirm the console reports the HTTP server online.
4. Open `/health` on the deployment's HTTPS address and confirm it returns a healthy response.
5. Confirm the admin login works and that protected API routes reject unauthenticated requests.
6. Check the console for Puppeteer/Chromium launch prerequisites before enabling WhatsApp.

The public HTTPS domain is needed for the browser dashboard/API. A WhatsApp bot's outbound connection itself does not require a public domain. The GitHub Pages workflow is a separate frontend deployment; if using that copy instead, add a GitHub Actions repository variable named `WA_AUTOBOT_API_URL` with the full Bot-Hosting API origin, for example `https://your-deployment.apps.bot-hosting.cloud/api`. The Pages workflow passes it to Vite as `VITE_API_URL`.

## 5. Chromium compatibility is a required gate

WA-AutoBot currently uses `whatsapp-web.js` and Puppeteer, so it needs a working Chrome/Chromium executable and its Linux shared libraries. The repository's Dockerfile installs Chromium and related packages with apt, but a standard Bot-Hosting Node.js runtime is not a Docker build. Bot-Hosting documents a read-only system filesystem, so do not assume apt installation is available inside that runtime.

The backend installs Puppeteer's downloaded Chrome during dependency installation. Set `PUPPETEER_CACHE_DIR` to the absolute path shown above: Bot-Hosting starts the configured entry file from `/home/container`, while the backend install script stores its browser under `backend/.puppeteer`. This keeps the runtime lookup pointed at the same cache. However, the Bot-Hosting documentation does not guarantee that every shared library required by Chromium is present. A successful HTTP health check does **not** prove that Chromium can launch. Run `npm run check:browser` in the deployment Shell and resolve any missing executable/shared-library error before attempting WhatsApp pairing.

If the runtime lacks required system libraries and does not provide a compatible browser, the options are to use a host/runtime that supports the Dockerfile's Chromium dependencies or migrate the WhatsApp transport to a non-browser library after a separate compatibility and feature audit. Do not remove or reset existing WhatsApp sessions during that investigation.

## 6. WhatsApp activation

Keep `RESTORE_WHATSAPP_ON_START=false` until the browser launch check passes, storage is confirmed persistent, and the admin dashboard is secured. Only then change it to `true` if automatic restoration is wanted. Pairing a WhatsApp account is a separate live-account action and should be performed deliberately.

## 7. Free-plan operational note

Bot-Hosting's current documentation says Free deployments must be renewed every four days. Check the plan and renewal status in the dashboard so the bot is not unexpectedly suspended.
