// Draws Quickshare's icon SVGs.
//
//   pnpm icons
//
// The SVGs are built from a shared message-in-a-bottle motif below and written to public/.
// `pnpm icons` then runs `pnpm generate-pwa-assets`, which rasterizes
// public/icons/icon-square.svg into the PNG icons and the Apple touch icon
// (see pwa-assets.config.ts), public/icons/icon-maskable.svg into the maskable
// icon (see pwa-assets.maskable.config.ts) and public/icons/icon-small.svg into
// favicon.ico (see pwa-assets.favicon.config.ts). The generated files are committed, so this only needs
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

// Bottle drawn upright on a 512 grid (y≈86–420), then tilted about the centre
// so it reads as floating. `contents` is drawn inside it, in the same upright
// coordinates.
const BOTTLE_PATH =
  "M228 120 H284 V164 C284 192 336 200 336 244 V388 Q336 420 304 420 H208 Q176 420 176 388 V244 C176 200 228 192 228 164 Z";
const bottleWith = (contents, { stroke = 20, glass = 0.16 } = {}) => `
  <g transform="rotate(-28 256 256)" stroke-linejoin="round">
    <path d="${BOTTLE_PATH}" fill="${SAIL}" fill-opacity="${glass}" stroke="${SAIL}" stroke-width="${stroke}"/>${contents}
    <rect x="230" y="86" width="52" height="46" rx="10" fill="${BRASS}"/>
  </g>`;

// The message: a rolled-up note tied with brass twine, leaning inside the
// bottle and clear of the glass, so it doesn't read as a label.
const scroll = `
    <g transform="rotate(10 256 322)">
      <rect x="230" y="258" width="52" height="128" fill="${SAIL}"/>
      <ellipse cx="256" cy="386" rx="26" ry="9" fill="${SAIL}"/>
      <ellipse cx="256" cy="258" rx="26" ry="9" fill="#ded3b8"/>
      <path d="M256 258 m-12 0 a12 5 0 1 0 24 0 a7 3 0 1 0 -14 0" fill="none" stroke="${NAVY_BOTTOM}" stroke-opacity="0.35" stroke-width="3"/>
      <rect x="230" y="314" width="52" height="10" fill="${BRASS}"/>
      <path d="M262 324 q10 18 4 34 M262 324 q22 10 26 26" fill="none" stroke="${BRASS}" stroke-width="7" stroke-linecap="round"/>
    </g>`;

const bottle = bottleWith(scroll);

// For the favicons: just the bottle, with a heavier outline, since the note is
// lost at 16–48px.
const plainBottle = bottleWith("", { stroke: 30, glass: 0.22 });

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

// Favicon: simplified (no rope, waves or note) so it stays legible at 16px.
// Written twice: public/favicon.svg for browsers that take SVG, and
// public/icons/icon-small.svg, which pwa-assets.favicon.config.ts rasterizes
// into favicon.ico.
const faviconSvg = svg(`
  <rect width="512" height="512" rx="112" fill="url(#sea)"/>
  <g transform="translate(256 256) scale(1.08) translate(-256 -256)">
    ${plainBottle}
  </g>`);

await mkdir(iconsDir, { recursive: true });
await writeFile(`${iconsDir}icon.svg`, iconSvg);
await writeFile(`${iconsDir}icon-square.svg`, squareSvg);
await writeFile(`${iconsDir}icon-maskable.svg`, maskableSvg);
await writeFile(`${iconsDir}icon-small.svg`, faviconSvg);
await writeFile(`${publicDir}favicon.svg`, faviconSvg);

console.log("Icon SVGs written to public/ and public/icons/");
