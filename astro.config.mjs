// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { defineConfig, envField } from 'astro/config';
import { generateRadixColorsSassFunctions } from "./lib/plugins/sass/radix-ui-colors/generateRadixColorsSassCustomFunction";
import remarkEmdash from './lib/plugins/remark/emdash.js';
import rawFonts from './lib/plugins/vite/rawFonts.js';
import serviceWorker from './src/integrations/service-worker.ts';

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: cloudflare({
    workerEntryPoint: {
      path: 'src/worker-entry.ts',
      namedExports: ['SignalingServer']
    },
    platformProxy: {
      enabled: true,
    }
  }),
  integrations: [
    serviceWorker({
      src: './src/service-worker.ts',
    }),
  ],
  env: {
    schema: {
      // Set by the deploy workflow for pull request builds (see src/utils/env.ts)
      IS_PR_DEPLOY: envField.boolean({ context: "client", access: "public", default: false }),
    },
  },
  markdown: {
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