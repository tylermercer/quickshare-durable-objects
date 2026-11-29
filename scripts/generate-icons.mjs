// Generates Quickshare's app icons, favicons and PWA icon set.
//
//   pnpm icons
//
// The SVG sources are built from a shared anchor motif below and written to
// public/, then rasterized to PNG (and a multi-size favicon.ico) with sharp.
// The generated files are committed, so this only needs re-running when the
// design changes.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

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

// Maskable icon: full-bleed square, artwork scaled into the 80% safe zone.
const maskableSvg = svg(`
  <rect width="512" height="512" fill="url(#sea)"/>
  ${waves}
  <g transform="translate(256 256) scale(0.8) translate(-256 -256)">
    ${rope}
    ${anchor}
  </g>`);

// Favicon: simplified (no rope / waves) so it stays legible at 16px.
const faviconSvg = svg(`
  <rect width="512" height="512" rx="112" fill="url(#sea)"/>
  <g transform="translate(256 256) scale(1.08) translate(-256 -260)">
    ${anchor}
  </g>`);

async function png(source, size, out) {
  await sharp(Buffer.from(source), { density: 144 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(out);
}

// Minimal ICO writer embedding PNG images (supported by all modern browsers).
async function ico(source, sizes, out) {
  const images = await Promise.all(
    sizes.map((size) =>
      sharp(Buffer.from(source), { density: 144 }).resize(size, size).png().toBuffer(),
    ),
  );
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((img, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], e);
    header.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(img.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  await writeFile(out, Buffer.concat([header, ...images]));
}

await mkdir(iconsDir, { recursive: true });
await writeFile(`${iconsDir}icon.svg`, iconSvg);
await writeFile(`${iconsDir}icon-maskable.svg`, maskableSvg);
await writeFile(`${publicDir}favicon.svg`, faviconSvg);

await png(iconSvg, 192, `${iconsDir}icon-192.png`);
await png(iconSvg, 512, `${iconsDir}icon-512.png`);
await png(maskableSvg, 192, `${iconsDir}icon-maskable-192.png`);
await png(maskableSvg, 512, `${iconsDir}icon-maskable-512.png`);
// Apple applies its own corner mask, so use the full-bleed artwork.
await png(maskableSvg, 180, `${publicDir}apple-touch-icon.png`);
await png(faviconSvg, 32, `${publicDir}favicon-32.png`);
await ico(faviconSvg, [16, 32, 48], `${publicDir}favicon.ico`);

console.log("Icons written to public/ and public/icons/");
