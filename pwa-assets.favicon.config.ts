import {
  defineConfig,
  minimal2023Preset as preset,
} from "@vite-pwa/assets-generator/config";

/**
 * Generates only favicon.ico, from public/icons/icon-small.svg: the simplified
 * favicon art (no rope, waves or note), which stays legible at 48px and below
 * (see scripts/generate-icons.mjs). Run by `pnpm generate-pwa-assets` after
 * pwa-assets.config.ts generates the full-size icons.
 */
export default defineConfig({
  preset: {
    ...preset,
    transparent: {
      ...preset.transparent,
      sizes: [],
      padding: 0,
    },
    maskable: {
      ...preset.maskable,
      sizes: [],
    },
    apple: {
      ...preset.apple,
      sizes: [],
    },
  },
  images: ["public/icons/icon-small.svg"],
});
