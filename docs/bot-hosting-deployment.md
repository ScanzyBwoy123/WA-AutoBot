# Bot-Hosting deployment preparation

This repository is prepared for a Node.js 22 deployment. It has **not** been deployed or paired with WhatsApp.

## Hosting configuration

- Runtime: Node.js 22
- Build/install: allow the root `package.json` postinstall script to install the backend dependencies and Puppeteer browser.
- Start command: `npm start`
- Persistent data directory: `/home/container/data`
- Set the hosting-assigned `SERVER_PORT`; the server also accepts `PORT` as a fallback.
- Bind address is `0.0.0.0`.

## Required environment variables

Set these in the hosting provider's private environment-variable panel. Do not commit actual values.

- `NODE_ENV=production`
- `OWNER_NUMBER`: the configured owner WhatsApp number in international digits format.
- `ADMIN_API_TOKEN`: a long, unique administrator credential (at least 32 random characters).
- `SESSION_SECRET`: a separate, random secret of at least 32 characters. Do not reuse the admin token.
- `WA_DATA_DIR=/home/container/data`
- `RESTORE_WHATSAPP_ON_START=false` initially.
- `ADMIN_ALLOWED_ORIGINS`: comma-separated exact HTTPS origins for the dashboard if it is hosted separately. The currently configured Netlify origin and local development origins are already allowed.

Never put `ADMIN_API_TOKEN` or `SESSION_SECRET` in frontend build variables, source code, GitHub Pages, or a public repository file.

## Authentication behavior

The dashboard exchanges the admin credential for a signed, four-hour session token. The frontend keeps that session token in memory and sends it in the Authorization header. A page refresh may require signing in again. Login attempts are rate-limited. API routes fail closed until both secrets are configured.

If the dashboard is hosted on a different domain, add its exact origin to `ADMIN_ALLOWED_ORIGINS`. The browser must be able to reach the backend over HTTPS.

## WhatsApp and browser safety

- Keep `RESTORE_WHATSAPP_ON_START=false` until session startup is separately approved.
- New registrations remain paused.
- Do not delete, rename, or recreate existing session directories.
- Set `CHROME_BIN` or `PUPPETEER_EXECUTABLE_PATH` only after verifying the actual Chromium path on the host.
- Test HTTP health, authentication, Node dependency installation, and Chromium launch before enabling WhatsApp restoration.
- The existing Dockerfile is an alternative only if the provider confirms that its Docker deployment mode is available and uses that Dockerfile.

## Persistent files

The backend stores account JSON, LocalAuth profiles, admin-warning records, and settings beneath `WA_DATA_DIR`. Settings are written atomically. Account and WhatsApp session directories retain their existing relative names to avoid an automatic data migration.

## Current limitations

The test suite currently covers the signed-session helpers. A successful Node install, production frontend build, Chromium launch, and live WhatsApp feature test still need to be run in the actual hosting environment. AutoView and AutoLike must not be advertised as verified until those tests pass.
