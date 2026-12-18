import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

// Applicant routes may ship at most 170 KB of gzipped JavaScript (blueprint section 5).
// KB here is 1,000 bytes, the stricter reading.
export const BUDGET_BYTES = 170_000;

export type RouteResult = {
  route: string;
  files: { file: string; gzipBytes: number }[];
  gzipBytes: number;
  ok: boolean;
  message: string;
};

// The external scripts a browser loads for the page: <script src> and script preloads under
// /_next/static, once each. noModule polyfills are skipped (modern Android Chrome ignores them).
// Inline scripts are not counted.
export function scriptsInHtml(html: string): string[] {
  const found: string[] = [];
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const isScript = /^<script/i.test(tag);
    if (isScript && /\snomodule\b/i.test(tag)) continue;
    if (!isScript && !(/\brel=["']preload["']/i.test(tag) && /\bas=["']script["']/i.test(tag))) continue;
    const url = new RegExp(`\\b${isScript ? "src" : "href"}=["']([^"']+)["']`, "i").exec(tag)?.[1];
    if (url?.startsWith("/_next/static/") && !found.includes(url)) found.push(url);
  }
  return found;
}

// buildDir is the Next .next folder. A static route's HTML is at server/app/<route>.html
// (server/app/index.html for "/"). Missing files throw, so a wrong path never passes.
export function checkRoutes(buildDir: string, routes: string[], budgetBytes = BUDGET_BYTES): RouteResult[] {
  return routes.map((route) => {
    const htmlPath = join(buildDir, "server", "app", route === "/" ? "index.html" : `${route.slice(1)}.html`);
    if (!existsSync(htmlPath)) throw new Error(`no prerendered HTML for route ${route} at ${htmlPath}`);
    const urls = scriptsInHtml(readFileSync(htmlPath, "utf8"));
    const files = urls.map((url) => {
      const path = join(buildDir, url.replace("/_next/", ""));
      if (!existsSync(path)) throw new Error(`route ${route} references ${url} but ${path} does not exist`);
      return { file: url, gzipBytes: gzipSync(readFileSync(path)).length };
    });
    const gzipBytes = files.reduce((sum, f) => sum + f.gzipBytes, 0);
    if (files.length === 0) {
      return { route, files, gzipBytes, ok: false, message: `route ${route} loads no scripts; the path or parser is wrong` };
    }
    const ok = gzipBytes <= budgetBytes;
    return { route, files, gzipBytes, ok, message: `${route}: ${gzipBytes} bytes gzipped JS in ${files.length} files, budget ${budgetBytes}` };
  });
}

function main(argv: string[]): number {
  const [buildDir, ...routes] = argv;
  if (!buildDir || routes.length === 0) {
    console.error("usage: bundle-budget <next-build-dir> <route>...");
    return 2;
  }
  let failed = false;
  try {
    for (const r of checkRoutes(buildDir, routes)) {
      console.log(`${r.ok ? "OK" : "FAIL"}: ${r.message}`);
      if (!r.ok) failed = true;
    }
  } catch (e) {
    console.error(`FAIL: ${(e as Error).message}`);
    return 1;
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
