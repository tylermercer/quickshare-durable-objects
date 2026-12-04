# Agent Instructions

## Codebase Overview & Directories

- **`src/`**: the Astro site and its Worker:
  - `pages/`: the home page (`index.astro`, the whole app's UI) and the 404 page.
  - `layouts/Base.astro`: the `<head>` and base styles every page uses.
  - `scripts/`: the browser code: `main.ts` (signaling, WebRTC transfers and the UI), `qrScanner.ts` and `bottles.ts` (the message-in-a-bottle animations).
  - `worker-entry.ts`: the Worker's entry, which handles `/api/signaling`; `lib/SignalingServer.ts`: the Durable Object behind it.
  - `utils/`: helpers, one per file, with tests beside them.
  - `integrations/`: Astro integrations used by `astro.config.mjs` (the service worker build, the dev hostname); `service-worker/`: the service worker's template.
  - `site.ts`: the site's name and description. `featureFlagLevels.ts` and `featureFlags.ts`: feature flags.
- **`lib/`**: **git submodule** of utilities shared with other sites (Vite and Sass plugins, small helpers). It follows `main`; update it with `git submodule update --remote lib`.
- **`scripts/`**: development and CI scripts, such as `worktree.sh`, `set-pr-demo-path.sh` and `generate-icons.mjs`.
- **`tests/`**: the mocks Vitest uses for `astro:*` modules. Unit tests sit next to the code they test, as `*.test.ts`.
- **`public/`**: static files, including the generated icons, the web app manifest and the vendored QR code component.
- **`DESIGN.md`**: the site's visual design: its look, colors, type and components. Read it before changing how the site looks, and update it when the design changes.

## TypeScript and Code Conventions

These apply to new and changed code; older code still has some `null` and `any`.

- **Use `undefined` instead of `null`** for optional or missing values, in types, interfaces, schemas and helper functions. (Where a browser API returns `null`, convert it at the boundary.)
- **No `any`**: explicit `any` and `as any` are disallowed. Use specific types, type-safe parsing, or `unknown` with narrowing.

## Git

- **Never create merge commits.** To bring a branch up to date with `main`, rebase it onto `main` (`git rebase origin/main`) and push with `git push --force-with-lease`. Don't use `git merge`, or `git pull` without `--rebase` or `--ff-only`.

## Styles

- The color tokens and base styles are in `src/layouts/Base.astro`; components style themselves in scoped `<style>` blocks. See `DESIGN.md`.
- **Avoid `!important`**: override a rule with one that comes later in the source order and has at least the same specificity. (The reduced-motion rule in `Base.astro` is the exception.)

## tsconfig.json Import Aliases

The `tsconfig.json` file defines import aliases for cleaner and more maintainable import paths. When working with imports, prefer using these aliases:

- `@styles/*`: maps to `src/styles/*`
- `@components/*`: maps to `src/components/*`
- `@assets/*`: maps to `src/assets/*`
- `@layouts/*`: maps to `src/layouts/*`
- `@utils/*`: maps to `src/utils/*`

## Astro Configuration (astro.config.mjs)

The `astro.config.mjs` file contains the Astro project configuration. Key things to note:

- **Output Mode**: The site is server-rendered (`output: "server"`).
- **Adapter**: It uses the `@astrojs/cloudflare` adapter for deployment. The Worker's entry is `src/worker-entry.ts` (`main` in `wrangler.jsonc`): it handles `/api/signaling` itself, exports the `SignalingServer` Durable Object, and passes every other request to Astro through the adapter's `handle`. `astro dev` runs it in workerd too, so the Durable Object works in development.
- **Markdown**: Markdown is processed by [Sätteri](https://github.com/bruits/satteri) (`@astrojs/markdown-satteri`), not remark. Its options and plugins are in `src/markdownOptions.ts`, which `src/markdownOptions.test.ts` renders sample Markdown with. Smart punctuation turns `---` into an em dash and `--` into an en dash. Sätteri plugins are written with `defineMdastPlugin`/`defineHastPlugin` from `satteri`, not as remark or rehype plugins.
- **Vite Configuration**: Includes SSR external dependencies (to allow OG image generation at build time)

## Icons (`pnpm icons`)

`scripts/generate-icons.mjs` draws the icon SVGs (`public/favicon.svg`, `public/icons/icon.svg`, `public/icons/icon-square.svg`, `public/icons/icon-maskable.svg`). `pnpm icons` runs it and then `pnpm generate-pwa-assets`, which uses `@vite-pwa/assets-generator` to generate `favicon.ico`, the manifest PNGs and the Apple touch icon from `icon-square.svg` (`pwa-assets.config.ts`) and the maskable icon from `icon-maskable.svg` (`pwa-assets.maskable.config.ts`) into `public/icons/`. Commit the results.

## CI and Deploys

`.github/workflows/prod.yml` deploys each push to `main` to production, after `pnpm typecheck` and `pnpm test` pass.

`.github/workflows/pr-deploy.yml` runs the same checks on each pull request, builds it with `IS_PR_DEPLOY=true`, deploys it as a Workers Preview named after the branch (`wrangler preview --name`), and comments the preview URL on the PR. Use `wrangler preview`, not `wrangler versions upload --preview-alias`, which a Worker-scoped API token can't run and which gives no preview URL to a Worker with Durable Objects. Previews get their own Durable Object namespace and rate limiter, under `previews` in `wrangler.jsonc`. Client code checks `isPrDeploy` from `@utils/env` (see [Environments](#environments)) for behavior that should only happen on PR deploys. To try it locally, run `IS_PR_DEPLOY=true pnpm build` and then `npx wrangler dev`.

Build caches (such as rendered OG images) go in `assets-cache/`, which CI saves between runs. The caches in `lib/cache` mark an entry as used whenever a build reads it, and after each build CI runs `pnpm prune-assets-cache`, which deletes entries no build has used in 30 days. Locally, run it only right after a full `pnpm build`.

Currently, PR deploys list the device itself as a peer ("… (this device)"), so sending can be tested with one device: the transfer goes over a WebRTC connection looped back inside the tab.

## PR Deploy Demo Path

Before opening a pull request, run `pnpm set-pr-demo-path <path>` and commit the file it writes, so the PR's deploy comment links to the page that best shows the change. `<path>` must be a real page on the site that starts with `/`, such as `/`. The file is named after the branch, so parallel PRs don't conflict over it.

## Type Checking (`pnpm typecheck`)

`pnpm typecheck` (also run in CI) checks two TypeScript programs, because the browser's DOM types and the Workers runtime types declare conflicting globals:

- `tsconfig.json`, checked by `astro check`: the site and its browser scripts.
- `tsconfig.worker.json`, checked by `tsc`: `src/worker-entry.ts` and `src/lib/` (the Durable Object), using the runtime types and `Env` that `wrangler types` generates into `worker-configuration.d.ts`. That file is gitignored; the script regenerates it first, taking secrets from `example.dev.vars` (so add new secrets there) rather than your own `.dev.vars`.

Put new Worker-side modules in `src/lib/`, or add them to `tsconfig.worker.json`'s `include`.

## Utility Functions (src/utils)

The `src/utils` directory contains various helper and utility functions, with each function typically residing in its own TypeScript file.

For example, `src/utils/getBaseUrl.ts` provides a function to get the base URL of the site, differentiating between production and development environments.

When looking for or creating reusable utility logic, check this directory first.

## Pages and Routing (src/pages)

The `src/pages` directory is where Astro's file-based routing happens. Each `.astro`, `.md`, or `.mdx` file in this directory (or its subdirectories) becomes a page on the site.

- **Static Routes**: Files like `src/pages/index.astro` create routes corresponding to their path (e.g., `/`).
- **Dynamic Routes**: The project uses dynamic routes for content collections. For example, `src/pages/posts/[slug].astro` generates pages for individual blog posts. The `getStaticPaths` function in these files is responsible for determining which paths are generated at build time.
- **API Routes**: Files in `src/pages/api/` are used to create API endpoints. For example, `src/pages/api/submit-form.ts`.

## Page Metadata

`src/layouts/Base.astro` writes each page's `<title>`, description, canonical link, and Open Graph and Twitter tags for link previews. Pass `title` (the page's own; the site name is added, and the home page leaves it out), `description` (defaults to `SITE_DESCRIPTION` in `src/site.ts`), and `image` and `imageAlt` for a page with its own preview image (otherwise it gets a generated one: see below). Pass `noindex` for pages that shouldn't be in search results, such as the 404 page. Also add their paths to `UNLISTED_PATHS` in `src/utils/isSitemapPage.ts`, so `@astrojs/sitemap` leaves them out of the sitemap. The sitemap only finds prerendered pages: list server-rendered ones under `customPages` in `astro.config.mjs`, as the home page is. Canonical links use `site` in `astro.config.mjs`, the production URL.

## Open Graph Images

Every page that isn't `noindex` gets a generated 1200×630 link preview image, unless it passes its own `image`. `src/pages/og-images/[...page].png.ts` renders one at build time for each page in `ogImagePages()` (`src/pages/og-images/_og-utils/pages.ts`), at `ogImagePath()` from `src/utils/ogImagePath.ts` (`/og-images/home.png`), and other pages use the home page's. To give a page its own, add it to `ogImagePages()` with its path, title and description. The route sets `prerender = true`, since the site is server-rendered by default.

- **Design:** `_og-utils/OgImage.astro`, rendered to PNG by Satori with `lib/og-image/OgImageRenderer.ts`. Satori supports only some CSS (every element is a flexbox, no custom properties), so `_og-utils/renderer.ts` passes in the light theme's colors (copied from `Base.astro`: keep them in step), the app icon and the site's name. It reads Inter, the site's font, from Fontsource's static `.woff` files (`@fontsource/inter`), since Satori can't read the `.woff2` of the variable package the site loads. Open `/og-images/home.png` in `astro dev` to see a change.
- **Cache:** images are cached in `assets-cache/og-images`, keyed on their text, the template's source, the icon, the site's name and its colors, so changing any of them renders them again.
- **Node at build time:** rendering needs `sharp` and `fs`, so `astro.config.mjs` sets the Cloudflare adapter's `prerenderEnvironment: 'node'`. Prerendered routes can use Node; server-rendered routes still run in workerd.
- **Service worker:** `src/integrations/serviceWorker.ts` leaves `/og-images/` out of the precache, since the app never shows them.

## Structured Data (schema.org)

`src/utils/schema.ts` builds schema.org JSON-LD, typed with `schema-dts`. Pass a page's schemas to `Base.astro` through its `schemas` prop; it renders them in one `<script type="application/ld+json">` and adds the `WebSite` schema on the home page. The helpers take the site's URL (`Astro.site`) and make every URL absolute; serialize with `toJsonLd`, which escapes `<`.

## Environments

`src/utils/env.ts` says where the code is running: `appMode` is `local` (`astro dev`), `claude` (a build with `CLAUDE_ENV=true`), `pr` (a pull request's preview deploy, built with `IS_PR_DEPLOY=true`) or `production`, and `isLocalDev`, `isClaudeEnv`, `isPrDeploy` and `isProduction` are shorthands. Use them rather than reading env vars directly. In `astro.config.mjs`, use `src/utils/buildEnv.ts` instead: the `astro:env` modules that `env.ts` reads don't exist while the config loads. Environment variables are declared in `env.schema` in `astro.config.mjs`.

## Feature Flags

Gate unfinished features with flags. Set each flag's level in `src/featureFlagLevels.ts` (`off`, `staging`: on everywhere except production, or `production`), and check it with `isFeatureEnabled('flag-name')` from `src/featureFlags.ts`. Levels are read at build time, so this works in client scripts as well as on pages. For a page that shouldn't exist in production yet, return a 404 from it when its flag is off (or, for a prerendered route, return `[]` from `getStaticPaths()`). When a flag has been at `production` for a while, remove it and its checks.

## Tests (`pnpm test`)

Vitest, with tests beside the code they test (`<name>.test.ts`). `vitest.config.ts` maps the import aliases, and stands in for Astro's `astro:env/client` with `tests/mocks/astro-env-client.ts`. It also runs the `lib` submodule's tests.

## Working in Git Worktrees

A fresh worktree can't build without setup: it lacks the untracked `.env*` and `.dev.vars` files, the `lib` submodule and `node_modules`.

- **New worktree:** `pnpm worktree new <path> <branch> [<base>]` adds the worktree, creating `<branch>` from `<base>` (default `origin/main`) unless it exists, and then sets it up.
- **Worktree made another way** (for example by an agent tool): run `pnpm worktree setup` inside it.

Setup symlinks the main checkout's untracked `.env*` and `.dev.vars*` files, checks out `lib`, and runs `pnpm install --frozen-lockfile`.

## Known Gotchas

- **Don't read env files**: `.env*` and `.dev.vars` hold secrets, and `.claude/settings.json` denies reading them. To find out which variables exist, read the code that uses them, not the files. `example.dev.vars` (placeholder values, readable) lists the Worker's secrets.
- **No `not_found_handling` in `wrangler.jsonc`**: with it set, browser navigations that match no static file skip the Worker, so the server-rendered `/` would get the 404 page. Astro's handler serves `src/pages/404.astro` (prerendered) for missing pages instead.
- **Astro sessions are off** (`session: false` in `astro.config.mjs`), because the Cloudflare adapter's `SESSION` KV binding stops Workers Previews from deploying. To use sessions, turn them back on and give previews their own KV namespace under `previews` in `wrangler.jsonc`.
- **Sätteri tests need the `node` environment**: Sätteri's buffers don't work across jsdom's realm, so put `// @vitest-environment node` at the top of tests that call Sätteri.
- **Cloning Sätteri nodes**: Sätteri nodes hold references `structuredClone` can't copy; deep-clone them with `JSON.parse(JSON.stringify(node))`.
- **`pnpm dev` runs in the background** (Astro 7): it returns once the server is up, and running it again reports the server that's already running. Use `pnpm astro dev logs`, `pnpm astro dev status` and `pnpm astro dev stop`.

## Astroflare

This site was made from the [Astroflare](https://github.com/tylermercer/astro-cloudflare-starter) template. `astroflare.json` records which of the template's upgrade recipes the site has.

- **To bring in features added to Astroflare since:** follow `upgrades/README.md` in the template repo.
- **To remove a feature that came from Astroflare:** follow "Removing a feature" in that same file, and mark the feature's recipe `declined` in `astroflare.json` so a later upgrade doesn't add it back.
