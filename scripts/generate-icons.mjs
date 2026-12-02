// Draws Quickshare's icon SVGs.
//
//   pnpm icons
//
// The SVGs are built from a shared message-in-a-bottle motif below and written to public/.
// `pnpm icons` then runs `pnpm generate-pwa-assets`, which rasterizes
// public/icons/icon-square.svg into the PNG icons, the Apple touch icon and
// favicon.ico (see pwa-assets.config.ts), and public/icons/icon-maskable.svg
// into the maskable icon (see pwa-assets.maskable.config.ts). The generated files are committed, so this only needs
// re-running when the design changes.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const iconsDir = fileURLToPath(new URL("../public/icons/", import.meta.url));

const NAVY_TOP = "#14507f";
const NAVY_BOTTOM = "#0b2340";
const SAIL = "#f7f3e8";
const BRASS = "#d9a441";
const WAVE = "#2a6ea6";

const defs = `
  <defs>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${NAVY_TOP}"/>
      <stop offset="1" stop-color="${NAVY_BOTTOM}"/>
    </linearGradient>
  </defs>`;

// Message in a bottle drawn upright on a 512 grid (y≈86–420), then tilted
// about the centre so it reads as floating.
const bottle = `
  <g transform="rotate(-28 256 256)" stroke-linejoin="round">
    <path d="M228 120 H284 V164 C284 192 336 200 336 244 V388 Q336 420 304 420 H208 Q176 420 176 388 V244 C176 200 228 192 228 164 Z"
      fill="${SAIL}" fill-opacity="0.16" stroke="${SAIL}" stroke-width="20"/>
    <rect x="216" y="262" width="80" height="124" rx="14" fill="${SAIL}"/>
    <rect x="216" y="314" width="80" height="20" fill="${BRASS}"/>
    <rect x="230" y="86" width="52" height="46" rx="10" fill="${BRASS}"/>
  </g>`;

// Subtle swell along the bottom edge.
const waves = `
  <path d="M0 448 C 64 420, 128 476, 192 448 S 320 420, 384 448 S 480 476, 512 452 V512 H0 Z" fill="${WAVE}" opacity="0.45"/>
  <path d="M0 476 C 64 452, 128 500, 192 476 S 320 452, 384 476 S 480 500, 512 480 V512 H0 Z" fill="${WAVE}" opacity="0.6"/>`;

// Rope ring: a dashed brass circle reads as twisted rope at icon sizes.
const rope = `
  <circle cx="256" cy="256" r="226" fill="none" stroke="${BRASS}" stroke-width="10" stroke-dasharray="16 8" opacity="0.9"/>`;

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${defs}${body}\n</svg>\n`;

// Standard ("any") icon: rounded tile with rope ring and waves.
const iconSvg = svg(`
  <clipPath id="tile"><rect width="512" height="512" rx="112"/></clipPath>
  <g clip-path="url(#tile)">
    <rect width="512" height="512" fill="url(#sea)"/>
    ${waves}
  </g>
  ${rope}
  ${bottle}`);

// Full-bleed square with the artwork scaled to 80%: the source for the PNG
// icons that platforms show as is or round off themselves.
const fullBleed = (scale) =>
  svg(`
  <rect width="512" height="512" fill="url(#sea)"/>
  ${waves}
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    ${rope}
    ${bottle}
  </g>`);
const squareSvg = fullBleed(0.8);

// Maskable icon: Android launchers show only the middle two thirds of it (72
// of its 108dp) before masking it, so the artwork is scaled to about 60% of
// that visible area.
const maskableSvg = fullBleed(0.45);

// Favicon: simplified (no rope / waves) so it stays legible at 16px.
const faviconSvg = svg(`
  <rect width="512" height="512" rx="112" fill="url(#sea)"/>
  <g transform="translate(256 256) scale(1.08) translate(-256 -256)">
    ${bottle}
  </g>`);

await mkdir(iconsDir, { recursive: true });
await writeFile(`${iconsDir}icon.svg`, iconSvg);
await writeFile(`${iconsDir}icon-square.svg`, squareSvg);
await writeFile(`${iconsDir}icon-maskable.svg`, maskableSvg);
await writeFile(`${publicDir}favicon.svg`, faviconSvg);

console.log("Icon SVGs written to public/ and public/icons/");
