# Agent Instructions

## tsconfig.json Import Aliases

The `tsconfig.json` file defines import aliases for cleaner and more maintainable import paths. When working with imports, prefer using these aliases:

- `@styles/*`: maps to `src/styles/*`
- `@components/*`: maps to `src/components/*`
- `@assets/*`: maps to `src/assets/*`
- `@layouts/*`: maps to `src/layouts/*`
- `@utils/*`: maps to `src/utils/*`

## Astro Configuration (astro.config.mjs)

The `astro.config.mjs` file contains the Astro project configuration. Key things to note:

- **Output Mode**: The site is configured for static output (`output: "static"`), but the project may have SSR routes, which will be designated by `export const prerender = false;` in the route Astro file.
- **Adapter**: It uses the `@astrojs/cloudflare` adapter for deployment.
- **Markdown**: A custom `remark-emdash` plugin is used to turn triple-hyphens into emdashes.
- **Vite Configuration**: Includes settings for raw font loading (used for OG images), and SSR external dependencies (to allow OG image generation at build time)

## Icons (`pnpm icons`)

`scripts/generate-icons.mjs` draws the icon SVGs (`public/favicon.svg`, `public/icons/icon.svg`, `public/icons/icon-square.svg`, `public/icons/icon-maskable.svg`). `pnpm icons` runs it and then `pnpm generate-pwa-assets`, which uses `@vite-pwa/assets-generator` to generate `favicon.ico`, the manifest PNGs and the Apple touch icon from `icon-square.svg` (`pwa-assets.config.ts`) and the maskable icon from `icon-maskable.svg` (`pwa-assets.maskable.config.ts`) into `public/icons/`. Commit the results.

## PR Deploys

Pull requests are deployed as Worker Previews by `.github/workflows/main.yml`, which builds them with `IS_PR_DEPLOY=true`. Client code checks `isPrDeploy` from `@utils/env` (backed by the `IS_PR_DEPLOY` `astro:env` field in `astro.config.mjs`) for behavior that should only happen on PR deploys. To try it locally, run `IS_PR_DEPLOY=true pnpm build` and then `npx wrangler dev`.

Currently, PR deploys list the device itself as a peer ("… (this device)"), so sending can be tested with one device: the transfer goes over a WebRTC connection looped back inside the tab.

## Type Checking (`pnpm typecheck`)

`pnpm typecheck` (also run in CI) checks three TypeScript programs, because the browser's DOM types, the Workers runtime types and the service worker's WebWorker types declare conflicting globals:

- `tsconfig.json`, checked by `astro check`: the site and its browser scripts.
- `tsconfig.worker.json`, checked by `tsc`: `src/worker-entry.ts` and `src/lib/` (the Durable Object), using the runtime types and `Env` that `wrangler types` generates into `worker-configuration.d.ts`. That file is gitignored; the script regenerates it first, taking secrets from `.dev.vars.example` (so add new secrets there) rather than your own `.dev.vars`.
- `tsconfig.sw.json`, checked by `tsc`: `src/service-worker.ts`, with the `WebWorker` lib and no DOM.

Put new Worker-side modules in `src/lib/`, or add them to `tsconfig.worker.json`'s `include`.

## Service Worker

`src/service-worker.ts` is the service worker (offline support for the app shell). It's TypeScript, typed against `ServiceWorkerGlobalScope`. The `src/integrations/service-worker.ts` integration bundles it with esbuild into `dist/sw.js` after the build, defining `__PRECACHE_ASSETS__` (the built static assets) and `__CACHE_VERSION__` (a hash of the build output) for it. `src/scripts/main.ts` registers it in production builds only; in dev it unregisters any left over. Never let it intercept `/api/*` (the signaling WebSockets), cross-origin or non-GET requests. To try it locally, run `pnpm build` and then `npx wrangler dev`.

## Utility Functions (src/utils)

The `src/utils` directory contains various helper and utility functions, with each function typically residing in its own TypeScript file.

For example, `src/utils/getBaseUrl.ts` provides a function to get the base URL of the site, differentiating between production and development environments.

When looking for or creating reusable utility logic, check this directory first.

## Pages and Routing (src/pages)

The `src/pages` directory is where Astro's file-based routing happens. Each `.astro`, `.md`, or `.mdx` file in this directory (or its subdirectories) becomes a page on the site.

- **Static Routes**: Files like `src/pages/index.astro` create routes corresponding to their path (e.g., `/`).
- **Dynamic Routes**: The project uses dynamic routes for content collections. For example, `src/pages/posts/[slug].astro` generates pages for individual blog posts. The `getStaticPaths` function in these files is responsible for determining which paths are generated at build time.
- **API Routes**: Files in `src/pages/api/` are used to create API endpoints. For example, `src/pages/api/submit-form.ts`.
