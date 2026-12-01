# Qrafter

Qrafter is a local-first QR studio for Windows. Static QR codes work offline and are saved in a local library. The desktop app also supports dynamic links through the Qrafter Redirect Worker in `apps/redirect-worker`.

## Features

- Create static URL, text, Wi-Fi, vCard, email, phone, SMS and WhatsApp QR codes.
- Change density and customize module, finder-corner and color styles.
- Preview and export SVG or high-resolution PNG.
- Keep a local library, favorites, edit history and recycle bin without an account.
- Dynamic QR payloads use an HTTP 302 service endpoint. The destination can change after printing, and the service records redirect request counts.
- Dynamic edit credentials are scoped to one link and stored using Windows Credential Manager.

Dynamic links and scan analytics need the redirect service to be deployed once by the Qrafter operator. Ordinary Qrafter users will not need GitHub, a provider token, or a hosting account. The service has not been deployed from this checkout yet, so dynamic links are not enabled in a newly installed build until `QRAFTER_REDIRECT_URL` is configured at build time.

## Download

Download the [Qrafter 0.4.0 Windows installer](apps/desktop/releases/Qrafter_0.4.0_x64-setup.exe). This build includes the new interface and static QR features. The Qrafter hosted redirect service is not deployed yet, so dynamic QR creation and analytics remain unavailable in this installer. A service-configured installer must be built after one-time operator deployment. The installer is unsigned; Windows may show a publisher warning. The app needs WebView2.

## Dynamic service

The Worker uses Cloudflare Workers and D1. Its `/r/:code` endpoint increments a total request counter and responds with an HTTP 302 to the current destination. That puts the destination in the browser address bar immediately after scanning, without a GitHub or Cloudflare landing page. Counts are redirect requests, not verified unique people: camera previews, link-preview bots, and other automated requests may also count.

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
