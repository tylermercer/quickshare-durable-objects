import type { AstroIntegration } from "astro";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Bundles the TypeScript service worker at `options.src` with esbuild into
 * `sw.js` at the root of the client build output. It defines a precache
 * manifest of the built static assets and a cache version derived from their
 * contents (plus the server bundle, which renders the HTML shell, and the
 * service worker source), so each deploy that changes anything gets a fresh
 * cache.
 */
export default function serviceWorker(options: { src: string }): AstroIntegration {
  let root: URL;

  return {
    name: "quickshare-service-worker",
    hooks: {
      "astro:config:setup": ({ config }) => {
        root = config.root;
      },
      "astro:build:done": async ({ dir, logger }) => {
        const srcPath = fileURLToPath(new URL(options.src, root));
        const outDir = fileURLToPath(dir);
        const outPath = join(outDir, "sw.js");

        const files = (await walk(outDir)).sort();
        const toUrl = (file: string) => "/" + relative(outDir, file).split(sep).join("/");

        const excluded = (url: string) =>
          url === "/sw.js" ||
          url.startsWith("/_worker.js/") ||
          url.startsWith("/.") ||
          url.endsWith(".map") ||
          ["/_routes.json", "/_headers", "/_redirects"].includes(url);

        const assets = files.map(toUrl).filter((url) => !excluded(url));

        const hash = createHash("sha256");
        hash.update(await readFile(srcPath));
        for (const file of files) {
          const url = toUrl(file);
          if (url === "/sw.js") continue;
          hash.update(url);
          hash.update(await readFile(file));
        }
        const version = hash.digest("hex").slice(0, 12);

        await build({
          entryPoints: [srcPath],
          outfile: outPath,
          bundle: true,
          minify: true,
          format: "esm",
          platform: "browser",
          target: "es2020",
          logLevel: "error",
          define: {
            __CACHE_VERSION__: JSON.stringify(version),
            __PRECACHE_ASSETS__: JSON.stringify(assets),
          },
        });
        logger.info(`sw.js built (version ${version}, ${assets.length} precached assets)`);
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
