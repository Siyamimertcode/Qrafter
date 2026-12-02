# Qrafter Redirect Worker

This Cloudflare Worker provides the shared service used by Qrafter dynamic QR codes. It redirects with an HTTP 302, counts redirect requests in D1, supports target updates, and returns per-link analytics. End users of the desktop app do not need Cloudflare or GitHub accounts.

## One-time operator deployment

The operator needs a free Cloudflare account and must sign in once. Do not put Cloudflare tokens in the desktop app or commit them to this repository.

1. Install Node.js 24 or newer, then run `npm install` in this directory.
2. Run `npx wrangler login` and complete Cloudflare's browser authorization.
3. Create a D1 database: `npx wrangler d1 create qrafter-links`. Copy the returned database ID into `wrangler.jsonc` in `d1_databases[0].database_id`.
4. Apply the schema: `npm run db:remote`.
5. Generate two independent high-entropy values in a secure password manager and add them with `npx wrangler secret put API_SECRET` and `npx wrangler secret put RATE_LIMIT_SECRET`. Enter the values at the Wrangler prompts. These secrets are required; do not use placeholders.
6. Deploy: `npm run deploy`.
7. Open the generated `https://qrafter-redirect.<account-subdomain>.workers.dev/health` URL and confirm it returns `{"status":"ok"}`.
8. Build the Windows application with the Worker origin configured, for example in PowerShell: `$env:QRAFTER_REDIRECT_URL = 'https://qrafter-redirect.<account-subdomain>.workers.dev'; npm run tauri build` from `apps/desktop`.

The public Qrafter service runs at `https://qrafter.atak-studios.com`. The older `https://qrafter-redirect.siyamimerta.workers.dev` endpoint remains active for already printed QR codes. Other operators can replace the custom domain with a domain in their own Cloudflare zone. A custom domain may have a registration cost, and no provider can guarantee free service forever. Avoid announcing the app as an unlimited, perpetual dynamic QR hosting service.

## API

- `POST /api/links` with `{"target":"https://example.com","code":"pati-uniqueid123"}` returns the printed URL, a one-time edit token and initial scan count. The optional code lets the desktop preview the exact QR payload before creation. If omitted, the service generates a random code. New links are limited to 10 per source IP per day.
- `PUT /api/links/:code` with `Authorization: Bearer <editToken>` changes the destination.
- `GET /api/links/:code/analytics` with the same authorization returns aggregate redirect count and creation time.
- `DELETE /api/links/:code` permanently removes the remote link.
- `GET` and `HEAD /:code` return HTTP 302 and update the total request counter in the background. The legacy `/r/:code` path also works. Counter write failures do not block redirects.

The Worker never renders a branded interstitial, so the browser goes straight to the destination after resolving the QR. Scan totals measure HTTP redirect requests; they are not unique-human counts, and preview bots or automated scanners can contribute. Keyed daily rate-limit digests are automatically deleted after seven days.

## Local development

```powershell
npm install
npx wrangler d1 migrations apply qrafter-links --local
npx wrangler secret put API_SECRET --local
npx wrangler secret put RATE_LIMIT_SECRET --local
npm run dev
```

The service exposes no user profile information. D1 stores only the short code, current destination, edit-token digest, aggregate scan counter, creation time and short-lived keyed daily rate-limit digest.
