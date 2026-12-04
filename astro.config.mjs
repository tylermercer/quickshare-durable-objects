// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { defineConfig, envField } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import { generateRadixColorsSassFunctions } from "./lib/plugins/sass/radix-ui-colors/generateRadixColorsSassCustomFunction";
import remarkEmdash from './lib/plugins/remark/emdash.js';
import rawFonts from './lib/plugins/vite/rawFonts.js';
import serviceWorker from './src/integrations/serviceWorker.ts';

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  // The site doesn't use Astro sessions. Without this, the Cloudflare adapter adds a SESSION KV
  // binding, which Workers Previews (`wrangler preview`) can't deploy because previews don't
  // inherit production bindings. Remove it if you start using sessions, and give previews their
  // own KV namespace under `previews` in wrangler.jsonc.
  session: false,
  integrations: [serviceWorker()],
  env: {
    schema: {
      // Set by the deploy workflow for pull request builds (see src/utils/env.ts)
      IS_PR_DEPLOY: envField.boolean({ context: "client", access: "public", default: false }),
    },
  },
  markdown: {
    processor: unified(),
    remarkPlugins: [remarkEmdash],
  },
  vite: {
    plugins: [rawFonts(['.woff'])],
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