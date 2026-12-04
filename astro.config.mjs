// @ts-check
import cloudflare from "@astrojs/cloudflare";
import sitemap from '@astrojs/sitemap';
import { defineConfig, envField } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import { generateRadixColorsSassFunctions } from "./lib/plugins/sass/radix-ui-colors/generateRadixColorsSassCustomFunction";
import serviceWorker from './src/integrations/serviceWorker.ts';
import devHostname from './src/integrations/devHostname.ts';
import { markdownOptions } from './src/markdownOptions.ts';
import isSitemapPage from './src/utils/isSitemapPage.ts';

// https://astro.build/config
export default defineConfig({
  // The production URL, for canonical links and link previews.
  site: 'https://quickshare.tylermercer.net',
  output: 'server',
  adapter: cloudflare({
    // Prerender static pages in Node rather than workerd, so build-time code can use Node: the
    // Open Graph images (src/pages/og-images/) render with sharp and read their fonts from disk.
    // Server-rendered routes still run in workerd.
    prerenderEnvironment: 'node',
  }),
  // The site doesn't use Astro sessions. Without this, the Cloudflare adapter adds a SESSION KV
  // binding, which Workers Previews (`wrangler preview`) can't deploy because previews don't
  // inherit production bindings. Remove it if you start using sessions, and give previews their
  // own KV namespace under `previews` in wrangler.jsonc.
  session: false,
  integrations: [
    serviceWorker(),
    // Writes sitemap-index.xml, which robots.txt links to. Pages kept out of search engines are
    // listed in src/utils/isSitemapPage.ts. The sitemap finds only prerendered pages, so the
    // server-rendered home page is listed by hand.
    sitemap({ filter: isSitemapPage, customPages: ['https://quickshare.tylermercer.net/'] }),
    // Prints the dev server's address as quickshare.localhost, so this site's cookies and storage
    // don't mix with other projects'.
    devHostname('quickshare'),
  ],
  env: {
    schema: {
      // The commit being built, logged in the browser console. Set by CI.
      PUBLIC_COMMIT_HASH: envField.string({ context: "client", access: "public", optional: true }),
      // Set by CI when building a pull request's preview deploy (see src/utils/env.ts).
      IS_PR_DEPLOY: envField.boolean({ context: "client", access: "public", default: false }),
      // Set when a coding agent builds the site to check its work.
      CLAUDE_ENV: envField.boolean({ context: "client", access: "public", default: false }),
    },
  },
  markdown: {
    // Sätteri, not remark: GFM and smart punctuation are built in. Options and plugins are in
    // src/markdownOptions.ts.
    processor: satteri(markdownOptions),
  },
  vite: {
    ssr: {
      external: [
        'astro/container',
        'crypto',
        'fs',
        'path',
        'sharp',
        'esbuild',
      ].flatMap(id => [id, `node:${id}`]),
    },
    css: {
      preprocessorOptions: {
        scss: {
          functions: {
            ...generateRadixColorsSassFunctions
          }
        }
      }
    },
  },
});