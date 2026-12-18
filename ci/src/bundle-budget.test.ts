import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkRoutes, scriptsInHtml } from "./bundle-budget";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A fake .next folder: static/chunks/<name> files and server/app/index.html.
function fakeBuild(chunks: Record<string, Buffer>, html: string): string {
  const dir = mkdtempSync(join(tmpdir(), "budget-"));
  dirs.push(dir);
  mkdirSync(join(dir, "static", "chunks"), { recursive: true });
  mkdirSync(join(dir, "server", "app"), { recursive: true });
  for (const [name, data] of Object.entries(chunks)) writeFileSync(join(dir, "static", "chunks", name), data);
  writeFileSync(join(dir, "server", "app", "index.html"), html);
  return dir;
}

describe("scriptsInHtml", () => {
  it("collects script src and script preload links, once each, skipping noModule polyfills", () => {
    const html = `<html><head>
      <link rel="preload" as="script" href="/_next/static/chunks/a.js"/>
      <link rel="stylesheet" href="/_next/static/chunks/s.css"/>
      <script src="/_next/static/chunks/a.js" async=""></script>
      <script src="/_next/static/chunks/b.js" async=""></script>
      <script src="/_next/static/chunks/poly.js" noModule=""></script>
      <script src="https://cdn.example.com/x.js"></script>
      <script>self.__next_f.push([1])</script>
    </head></html>`;
    expect(scriptsInHtml(html)).toEqual(["/_next/static/chunks/a.js", "/_next/static/chunks/b.js"]);
  });
});

describe("checkRoutes", () => {
  const html = `<script src="/_next/static/chunks/main.js" async=""></script>`;

  it("passes a route under budget and reports its gzipped size", () => {
    const dir = fakeBuild({ "main.js": Buffer.from("x".repeat(50_000)) }, html);
    const [r] = checkRoutes(dir, ["/"], 170_000);
    expect(r?.ok).toBe(true);
    expect(r?.gzipBytes).toBeGreaterThan(0);
    expect(r?.gzipBytes).toBeLessThan(1_000);
  });

  it("fails a route whose gzipped JS is over budget", () => {
    const dir = fakeBuild({ "main.js": randomBytes(200_000) }, html);
    const [r] = checkRoutes(dir, ["/"], 170_000);
    expect(r?.ok).toBe(false);
    expect(r?.gzipBytes).toBeGreaterThan(170_000);
  });

  it("measures compressed size, not raw size", () => {
    const dir = fakeBuild({ "main.js": Buffer.from("a".repeat(400_000)) }, html);
    expect(checkRoutes(dir, ["/"], 170_000)[0]?.ok).toBe(true);
  });

  it("fails when the route html or a referenced chunk is missing", () => {
    const dir = fakeBuild({}, html);
    expect(() => checkRoutes(dir, ["/"], 170_000)).toThrow(/main\.js/);
    expect(() => checkRoutes(dir, ["/nope"], 170_000)).toThrow(/nope/);
  });

  it("fails when a route loads no scripts, so a wrong path cannot pass", () => {
    const dir = fakeBuild({}, "<html><body>hello</body></html>");
    expect(checkRoutes(dir, ["/"], 170_000)[0]?.ok).toBe(false);
  });
});
