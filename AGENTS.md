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

- **Output Mode**: The site is server-rendered (`output: "server"`).
- **Adapter**: It uses the `@astrojs/cloudflare` adapter for deployment. The Worker's entry is `src/worker-entry.ts` (`main` in `wrangler.jsonc`): it handles `/api/signaling` itself, exports the `SignalingServer` Durable Object, and passes every other request to Astro through the adapter's `handle`. `astro dev` runs it in workerd too, so the Durable Object works in development.
- **Markdown**: Markdown is processed by [Sätteri](https://github.com/bruits/satteri) (`@astrojs/markdown-satteri`), not remark. Its options and plugins are in `src/markdownOptions.ts`, which `src/markdownOptions.test.ts` renders sample Markdown with. Smart punctuation turns `---` into an em dash and `--` into an en dash. Sätteri plugins are written with `defineMdastPlugin`/`defineHastPlugin` from `satteri`, not as remark or rehype plugins.
- **Vite Configuration**: Includes settings for raw font loading (used for OG images), and SSR external dependencies (to allow OG image generation at build time)

## Icons (`pnpm icons`)

`scripts/generate-icons.mjs` draws the icon SVGs (`public/favicon.svg`, `public/icons/icon.svg`, `public/icons/icon-square.svg`, `public/icons/icon-maskable.svg`). `pnpm icons` runs it and then `pnpm generate-pwa-assets`, which uses `@vite-pwa/assets-generator` to generate `favicon.ico`, the manifest PNGs and the Apple touch icon from `icon-square.svg` (`pwa-assets.config.ts`) and the maskable icon from `icon-maskable.svg` (`pwa-assets.maskable.config.ts`) into `public/icons/`. Commit the results.

## CI and Deploys

`.github/workflows/prod.yml` deploys each push to `main` to production, after `pnpm typecheck` and `pnpm test` pass.

`.github/workflows/pr-deploy.yml` runs the same checks on each pull request, builds it with `IS_PR_DEPLOY=true`, deploys it as a Workers Preview named after the branch (`wrangler preview --name`), and comments the preview URL on the PR. Use `wrangler preview`, not `wrangler versions upload --preview-alias`, which a Worker-scoped API token can't run and which gives no preview URL to a Worker with Durable Objects. Previews get their own Durable Object namespace and rate limiter, under `previews` in `wrangler.jsonc`. Client code checks `isPrDeploy` from `@utils/env` (see [Environments](#environments)) for behavior that should only happen on PR deploys. To try it locally, run `IS_PR_DEPLOY=true pnpm build` and then `npx wrangler dev`.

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

`src/layouts/Base.astro` writes each page's `<title>`, description, canonical link, and Open Graph and Twitter tags for link previews. Pass `title` (the page's own; the site name is added, and the home page leaves it out), `description` (defaults to `SITE_DESCRIPTION` in `src/site.ts`), and for pages with a preview image, `image` and `imageAlt`. Pass `noindex` for pages that shouldn't be in search results, such as the 404 page. Also add their paths to `UNLISTED_PATHS` in `src/utils/isSitemapPage.ts`, so `@astrojs/sitemap` leaves them out of the sitemap. The sitemap only finds prerendered pages: list server-rendered ones under `customPages` in `astro.config.mjs`, as the home page is. Canonical links use `site` in `astro.config.mjs`, the production URL.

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
