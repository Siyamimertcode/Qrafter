# Qrafter

Qrafter is a local-first QR studio for Windows. Static QR codes work offline and are saved in a local library. The desktop app also supports dynamic links through the Qrafter Redirect Worker in `apps/redirect-worker`.

## Features

- Create static URL, text, Wi-Fi, vCard, email, phone, SMS and WhatsApp QR codes.
- Change density and customize module, finder-corner and color styles.
- Preview and export SVG or high-resolution PNG.
- Keep a local library, favorites, edit history and recycle bin without an account.
- Dynamic QR payloads use an HTTP 302 service endpoint. The destination can change after printing, and the service records redirect request counts.
- Dynamic edit credentials are scoped to one link and stored using Windows Credential Manager.

The public Qrafter build uses the branded redirect service at `https://qrafter.atak-studios.com`. New dynamic links include a readable title slug, for example `https://qrafter.atak-studios.com/pati-<unique-id>`. Previously printed `workers.dev` links remain active and editable. Ordinary users do not need GitHub, a provider token, or a hosting account.

## Download

Download the [Qrafter 0.6.0 Windows installer](apps/desktop/releases/Qrafter_0.6.0_x64-setup.exe). This build supports static and dynamic QR creation, link updates and scan counts without any account setup. Dynamic QR appearance and its final payload are previewed before saving; the preview URL becomes active only after creation. The installer is unsigned; Windows may show a publisher warning. The app needs WebView2.

## Dynamic service

The Worker uses Cloudflare Workers and D1. Its `/:code` endpoint responds with an HTTP 302 to the current destination and updates a total request counter in the background. Previously printed `/r/:code` links are also supported. The destination appears in the browser address bar after opening the QR, without a landing page. A QR camera preview can show the branded Qrafter URL before opening it. Counts are redirect requests, not verified unique people: camera previews, link-preview bots, and other automated requests may also count.

The desktop app creates an unguessable edit token for each new link. The server stores only its HMAC digest; the token stays in Windows Credential Manager. Anonymous creation is limited to ten links per IP address per day. To enforce the limit without retaining raw IP addresses, the Worker stores a daily HMAC digest using a deployment secret.

Deployment instructions and the required operator configuration are in [apps/redirect-worker/README.md](apps/redirect-worker/README.md). Cloudflare's current Workers Free quota is 100,000 requests per day. Free plan limits can stop requests when exceeded, and Cloudflare recommends custom domains for business-critical services rather than `workers.dev`; therefore, Qrafter cannot promise that any provider's free hosting will remain unlimited or available forever. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing FAQ](https://developers.cloudflare.com/d1/reference/faq/).

## Development

Requirements: Node.js 24+, Rust stable, Microsoft C++ Build Tools with Desktop development with C++, and WebView2.

```powershell
cd apps/desktop
npm ci
npm run build
npm run tauri dev
```

To build with dynamic support, set `QRAFTER_REDIRECT_URL` to the deployed Worker origin in the build environment before running `npm run tauri build`. See the Worker guide for setup and secret handling. Never commit API secrets or local Cloudflare credentials.

The desktop uses Tauri 2, React, TypeScript, Rust and SQLite. Profile and QR library data remain local. The Worker stores dynamic redirect targets and aggregate request counts.

## Developer

Siyami Mert ATAK — [siyamimerta@gmail.com](mailto:siyamimerta@gmail.com)
