import type { AstroIntegration } from "astro";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Emits `sw.js` at the root of the client build output, with a precache
 * manifest of the built static assets and a cache version derived from their
 * contents (plus the server bundle, which renders the HTML shell), so each
 * deploy that changes anything gets a fresh cache.
 */
export default function serviceWorker(): AstroIntegration {
  return {
    name: "quickshare-service-worker",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const outDir = fileURLToPath(dir);
        const template = await readFile(
          fileURLToPath(new URL("../service-worker/sw.js", import.meta.url)),
          "utf8",
        );

        const files = await walk(outDir);
        const toUrl = (file: string) => "/" + relative(outDir, file).split(sep).join("/");

        const excluded = (url: string) =>
          url === "/sw.js" ||
          url.startsWith("/_worker.js/") ||
          url.startsWith("/.") ||
          url.endsWith(".map") ||
          // Link preview images, for other sites to fetch: the app never shows them.
          url.startsWith("/og-images/") ||
          ["/_routes.json", "/_headers", "/_redirects"].includes(url);

        const assets = files.map(toUrl).filter((url) => !excluded(url)).sort();

        const hash = createHash("sha256");
        hash.update(template);
        for (const file of files.sort()) {
          const url = toUrl(file);
          if (url === "/sw.js") continue;
          hash.update(url);
          hash.update(await readFile(file));
        }
        const version = hash.digest("hex").slice(0, 12);

        const output = template
          .replace('"__CACHE_VERSION__"', JSON.stringify(version))
          .replace('"__PRECACHE_ASSETS__"', JSON.stringify(assets, null, 2));

        await writeFile(join(outDir, "sw.js"), output);
        logger.info(`sw.js written (version ${version}, ${assets.length} precached assets)`);
      },
    },
  };
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? walk(path) : Promise.resolve([path]);
    }),
  );
  return nested.flat();
}
