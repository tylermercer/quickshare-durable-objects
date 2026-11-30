// Draws Quickshare's icon SVGs.
//
//   pnpm icons
//
// The SVGs are built from a shared anchor motif below and written to public/.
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

// Anchor drawn on a 512 grid, centred horizontally, spanning y≈86–434.
const anchor = `
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="256" cy="116" r="30" stroke="${BRASS}" stroke-width="24"/>
    <path d="M256 150 V418" stroke="${SAIL}" stroke-width="30"/>
    <path d="M184 198 H328" stroke="${SAIL}" stroke-width="28"/>
    <path d="M128 296 A128 128 0 0 0 384 296" stroke="${SAIL}" stroke-width="28"/>
  </g>
  <g fill="${SAIL}">
    <path d="M128 228 L90 306 L166 306 Z"/>
    <path d="M384 228 L346 306 L422 306 Z"/>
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
  ${anchor}`);

// Full-bleed square with the artwork scaled to 80%: the source for the PNG
// icons that platforms show as is or round off themselves.
const fullBleed = (scale) =>
  svg(`
  <rect width="512" height="512" fill="url(#sea)"/>
  ${waves}
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    ${rope}
    ${anchor}
  </g>`);
const squareSvg = fullBleed(0.8);

// Maskable icon: Android launchers show only the middle two thirds of it (72
// of its 108dp) before masking it, so the artwork is scaled to about 60% of
// that visible area.
const maskableSvg = fullBleed(0.45);

// Favicon: simplified (no rope / waves) so it stays legible at 16px.
const faviconSvg = svg(`
  <rect width="512" height="512" rx="112" fill="url(#sea)"/>
  <g transform="translate(256 256) scale(1.08) translate(-256 -260)">
    ${anchor}
  </g>`);

await mkdir(iconsDir, { recursive: true });
await writeFile(`${iconsDir}icon.svg`, iconSvg);
await writeFile(`${iconsDir}icon-square.svg`, squareSvg);
await writeFile(`${iconsDir}icon-maskable.svg`, maskableSvg);
await writeFile(`${publicDir}favicon.svg`, faviconSvg);

console.log("Icon SVGs written to public/ and public/icons/");
