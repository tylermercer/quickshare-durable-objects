import {
  defineConfig,
  minimal2023Preset as preset,
} from "@vite-pwa/assets-generator/config";

/**
 * Generates only the maskable icon, from public/icons/icon-maskable.svg, whose
 * artwork is padded further than the other icons' (see
 * scripts/generate-icons.mjs). Run by `pnpm generate-pwa-assets` after
 * pwa-assets.config.ts generates the rest.
 */
export default defineConfig({
  preset: {
    ...preset,
    transparent: {
      ...preset.transparent,
      sizes: [],
      favicons: [],
    },
    maskable: {
      ...preset.maskable,
      padding: 0,
    },
    apple: {
      ...preset.apple,
      sizes: [],
    },
  },
  images: ["public/icons/icon-maskable.svg"],
});
