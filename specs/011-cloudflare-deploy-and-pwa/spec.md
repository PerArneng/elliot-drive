---
id: 011
name: cloudflare-deploy-and-pwa
description: Deploy elliot-drive.com on Cloudflare Workers via GitHub Actions and add PWA installability
---

# 011 cloudflare-deploy-and-pwa

**Depends on:** 005.

## Goal
Deploy Elliot Drive automatically to Cloudflare Workers (Static Assets, Free plan) on `https://www.elliot-drive.com` via GitHub Actions on pushes to `main` (with bare `elliot-drive.com` redirecting 301 to `www`), compile the real Rust `wasm32-unknown-unknown` binary in CI, and make the app installable as a fullscreen/standalone Progressive Web App (PWA) on desktop and mobile browsers.

## Background
`elliot-drive.com` is registered on Namecheap and will follow the same proven hosting and PWA pattern used in `../focusine` (`specs/046-cloudflare-workers-deploy` and `specs/051-pwa-install`):
- **DNS & Hosting**: Namecheap nameservers pointed to Cloudflare DNS; Cloudflare Workers Static Assets serves `web/dist` on custom domain `www.elliot-drive.com`, with bare `elliot-drive.com` (`AAAA 100::`, proxied) redirected 301 to `https://www.elliot-drive.com` via a Cloudflare Redirect Rule.
- **HTTPS + WebHID**: Serving over HTTPS on `www.elliot-drive.com` satisfies Chromium's secure-context requirement for WebHID (Thrustmaster T80 steering wheel).
- **Wasm in CI**: Local macOS dev machines using Homebrew Rust may lack the `wasm32-unknown-unknown` target, whereas GitHub Actions (`dtolnay/rust-toolchain@stable` with `targets: wasm32-unknown-unknown`) builds `web/public/elliot_wasm.wasm` cleanly before `vite build` so production runs the compiled Rust/Wasm engine.
- **PWA**: Installing Elliot Drive as a standalone/fullscreen desktop PWA removes browser tabs/address bars so kids get a clean fullscreen driving window with one click from the dock/home screen.

## Approach
1. **Cloudflare Workers config (`web/wrangler.jsonc` & `web/package.json`)**:
   - Add `wrangler` as a `devDependency` in `web/package.json` (plus a `deploy` script) and update `web/package-lock.json`.
   - Add `web/wrangler.jsonc` for static-assets-only hosting:
     - `name: "elliot-drive"`
     - `compatibility_date`: current date
     - `assets: { directory: "./dist", not_found_handling: "single-page-application" }`
     - `routes: [{ pattern: "www.elliot-drive.com", custom_domain: true }]`
     - `workers_dev: false`, `preview_urls: false`, `observability: { enabled: true }`.
2. **GitHub Actions CI/CD (`.github/workflows/deploy.yml`)**:
   - Triggers on `push` to `main`, `pull_request`, and `workflow_dispatch`, with `concurrency: { group: deploy-${{ github.ref }}, cancel-in-progress: true }`.
   - Installs Rust (`dtolnay/rust-toolchain@stable`, `targets: wasm32-unknown-unknown`) + `Swatinem/rust-cache@v2`.
   - Installs Node.js 24 (`actions/setup-node@v5`, `cache: npm`, `cache-dependency-path: web/package-lock.json`).
   - Runs Rust checks: `cargo test --workspace` and `cargo clippy --workspace -- -D warnings`.
   - Runs web build & checks in `web/`: `npm ci`, `npm run build:wasm`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.
   - On `pull_request`: runs `npx wrangler deploy --dry-run` in `web/` to validate `wrangler.jsonc` and the `./dist` asset bundle.
   - On `main` push (when `CLOUDFLARE_API_TOKEN` secret is set): deploys via `cloudflare/wrangler-action@v4` (`apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}`, `accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`, `workingDirectory: web`, `command: deploy`).
3. **App Icons & Web App Manifest (`web/public/` & `web/index.html`)**:
   - Create a crisp Elliot Drive vector mark (`web/public/icon.svg`) and render `web/public/icon-192.png` (192×192), `web/public/icon-512.png` (512×512), and `web/public/apple-touch-icon.png` (180×180) on the `#111317` dark theme background.
   - Add `web/public/manifest.webmanifest`:
     - `name: "Elliot Drive"`, `short_name: "Elliot Drive"`
     - `description: "Fullscreen Swedish driving simulator with steering wheel support."`
     - `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `orientation: "landscape"`
     - `background_color: "#111317"`, `theme_color: "#111317"`
     - 192×192 and 512×512 PNG icons (`purpose: "any maskable"`).
   - Update `web/index.html` to link `/manifest.webmanifest`, `/apple-touch-icon.png`, `/icon.svg`, `theme-color`, and `apple-mobile-web-app-capable` / `apple-mobile-web-app-status-bar-style` / `apple-mobile-web-app-title`.
4. **Network-First Service Worker (`web/public/sw.js` & `web/src/main.tsx`)**:
   - Add `web/public/sw.js` matching `../focusine/focusine-web/public/sw.js`:
     - `CACHE_NAME = "elliot-drive-shell-v1"`
     - `install` calls `self.skipWaiting()`; `activate` prunes older cache versions and calls `self.clients.claim()`.
     - `fetch` intercepts same-origin `GET` requests with a **network-first** strategy (caches successful responses, falls back to cache offline) so deploys propagate immediately without trapping stale JS/Wasm/GLB bundles.
   - Register `/sw.js` in `web/src/main.tsx` (the single composition root, keeping ESLint IO rules clean) only in production (`import.meta.env.PROD && "serviceWorker" in navigator`) so Vite HMR in development is untouched.
5. **External DNS & Secrets checklist (manual out-of-band setup)**:
   - Add `elliot-drive.com` zone in Cloudflare and point Namecheap custom nameservers to Cloudflare's assigned nameservers.
   - Add Cloudflare proxied `AAAA @ 100::` record + `Bare domain to www` 301 Redirect Rule (`elliot-drive.com/*` -> `https://www.elliot-drive.com/$1`).
   - Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to GitHub Actions repository secrets for `PerArneng/elliot-drive`.

## Verification
- `cargo test --workspace` and `cargo clippy --workspace -- -D warnings` pass.
- In `web/`: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass.
- `npx wrangler deploy --dry-run` in `web/` validates `wrangler.jsonc` and bundles `web/dist` (including `manifest.webmanifest`, `sw.js`, PNG icons, and `models/volvo_v70.glb`).
- Built preview check (`vite preview`): `/manifest.webmanifest` returns HTTP 200 with valid JSON (`display: "standalone"`, `start_url: "/"`), all referenced icons return HTTP 200, and `/sw.js` registers cleanly with zero console/page errors.
- `uv run .agents/skills/gh-spec-driven/scripts/gh-spec-manager.py check` passes.
- After pushing to `main` (with Cloudflare DNS Active and secrets configured), GitHub Actions `Deploy` succeeds and `https://www.elliot-drive.com` serves the installable PWA (with `https://elliot-drive.com` redirecting 301 to `www`).

## Out of scope
- Custom in-app PWA install prompt banner (native browser install button suffices to keep the UI minimal for kids).
- Background sync, push notifications, or precaching optional future packs.
- Automating Namecheap nameserver edits or Cloudflare zone WAF/redirect rules via Terraform.

## Result
Implemented Cloudflare Workers static-assets deployment via GitHub Actions and standalone PWA support for `www.elliot-drive.com`:

- Added `wrangler` (`4.176.2`) + `deploy` script to `web/package.json` and configured `web/wrangler.jsonc` for static-assets hosting of `./dist` on custom domain `www.elliot-drive.com` (`workers_dev: false`, `preview_urls: false`, SPA fallback, observability enabled).
- Added `.github/workflows/deploy.yml` running Rust (`wasm32-unknown-unknown` + `clippy`) and Node 24 (`npm ci`, `build:wasm`, `typecheck`, `lint`, `test`, `build`), `npx wrangler deploy --dry-run` on PRs, and `cloudflare/wrangler-action@v4` deployment on pushes to `main` when `CLOUDFLARE_API_TOKEN` is set.
- Added Elliot Drive vector mark (`web/public/icon.svg`), rendered `icon-192.png` (`192x192`), `icon-512.png` (`512x512`), and `apple-touch-icon.png` (`180x180`), added `web/public/manifest.webmanifest` (`display: "standalone"`, `orientation: "landscape"`, `#111317` theme), and linked PWA/Apple meta tags in `web/index.html`.
- Added network-first Service Worker `web/public/sw.js` (`elliot-drive-shell-v1`) and registered it in production builds only in `web/src/main.tsx` (with `web/src/vite-env.d.ts`).

Verification:
- `cargo test --workspace` (34/34 passed) and `cargo clippy --workspace -- -D warnings` (0 warnings).
- `web/`: `npm run typecheck`, `npm run lint`, `npm test` (14 files, 95/95 passed), and `npm run build` passed.
- `web/`: `npx wrangler deploy --dry-run` passed (`Read 12 files from the assets directory .../web/dist`).

Follow-ups (out-of-band):
- Point Namecheap nameservers for `elliot-drive.com` to Cloudflare, add proxied `AAAA @ 100::` + `Bare domain to www` 301 Redirect Rule in Cloudflare.
- Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to GitHub Actions repository secrets, then push to `main` to trigger the first live deploy.
