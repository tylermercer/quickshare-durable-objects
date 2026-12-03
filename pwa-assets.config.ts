import {
  defineConfig,
  minimal2023Preset as preset,
} from "@vite-pwa/assets-generator/config";

// The bottom of the icon's sea gradient (NAVY_BOTTOM in scripts/generate-icons.mjs).
const backgroundColor = "#0b2340";

/**
 * Generates the web app manifest PNG icons and the Apple touch icon from
 * public/icons/icon-square.svg, next to it in public/icons/. The maskable icon
 * and favicon.ico come from their own sources (see
 * pwa-assets.maskable.config.ts and pwa-assets.favicon.config.ts). Run by `pnpm icons` after it redraws the
 * SVGs; commit the results. The file names are referenced in
 * public/manifest.webmanifest and src/pages/index.astro.
 */
export default defineConfig({
  headLinkOptions: {
    preset: "2023",
    basePath: "/icons/",
  },
  preset: {
    ...preset,
    // The SVG is full-bleed, so none of the icons need padding.
    transparent: {
      ...preset.transparent,
      padding: 0,
      favicons: [],
    },
    maskable: {
      ...preset.maskable,
      sizes: [],
    },
    apple: {
      ...preset.apple,
      padding: 0,
      resizeOptions: {
        ...preset.apple.resizeOptions,
        background: backgroundColor,
      },
    },
  },
  images: ["public/icons/icon-square.svg"],
});
