import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { getFileSystemBufferCache } from 'lib/cache/BufferCache';
import OgImageRenderer from 'lib/og-image/OgImageRenderer';
import { OG_IMAGE_DIMENSIONS } from '@utils/ogImagePath';
import { SITE_NAME } from '../../../site';
import OgImage from './OgImage.astro';
// The template's source goes into each image's cache key, so editing it renders the images again.
import templateSource from './OgImage.astro?raw';

// The site uses the system UI font, which Satori can't load, so the images use Inter, a close
// match, from Fontsource's static .woff files (Satori can't read .woff2), read from node_modules
// when the images are rendered at build time.
const require = createRequire(import.meta.url);
const font = (file: string) => readFileSync(require.resolve(`@fontsource/inter/files/${file}`));

/**
 * The app icon (a message in a bottle on a navy tile), as a data URL for an `<img>`. Its source
 * is part of each image's cache key, so `pnpm icons` renders the images again.
 */
const ICON_URL = `data:image/svg+xml;base64,${readFileSync('public/icons/icon.svg').toString('base64')}`;

/**
 * The site's light theme colors, by the custom properties in src/layouts/Base.astro they stand
 * for. Images can't follow the reader's theme, so they're light.
 */
export const OG_IMAGE_COLORS = {
  bg: '#f4f7fa',
  text: '#0b2340',
  textMuted: '#4a5f75',
  primary: '#14507f',
  wave: '#14507f',
};

/**
 * Renders the Open Graph images with OgImage.astro, caching each in assets-cache/og-images (which CI
 * keeps between builds and prunes) until its text, the template, the icon, the site's name or its
 * colors change.
 */
const renderer = new OgImageRenderer(getFileSystemBufferCache('og-images', './assets-cache/'), {
  component: OgImage,
  keySlug: 'og',
  dimensions: OG_IMAGE_DIMENSIONS,
  fonts: [
    { name: 'Inter', data: font('inter-latin-400-normal.woff'), weight: 400, style: 'normal' },
    { name: 'Inter', data: font('inter-latin-700-normal.woff'), weight: 700, style: 'normal' },
  ],
  images: {},
});

/** The PNG response for one page's image. */
export function renderOgImage({ title, description }: { title: string; description: string }) {
  return renderer.renderOgImage({
    options: {
      props: {
        title,
        description,
        siteName: SITE_NAME,
        colors: OG_IMAGE_COLORS,
        iconUrl: ICON_URL,
        templateSource,
      },
    },
  });
}
